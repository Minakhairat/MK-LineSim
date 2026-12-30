import {
  ConveyorRuntimeStatus,
  MachineRuntimeStatus,
  ObjectRuntimeState,
  ProjectData,
  WorkerRuntimeState,
  WorkerRuntimeStatus,
} from '../types/project';

/**
 * Maximum timeline state boundaries supported safely in result assembly without exhausting memory.
 * With argument spreads removed, result assembly handles tens of millions of boundaries cleanly;
 * 30M boundaries comfortably covers a 24h 34,000 u/hr bottling line (~26M boundaries), a 2.5-day
 * 16-stage automotive line, and a 168h week on the 247m x 151m reference mega-factory.
 */
export const MAX_TRACKED_STATE_BOUNDARIES = 30_000_000;
/**
 * Maximum estimated JS heap footprint (1.5 GB) allowed before a run is refused pre-start.
 * Prevents extreme high-speed / long-horizon runs (such as a 24h 34,000 u/hr bottling line
 * whose 816k entities + 16M+ boundaries would exceed browser/Node heap) from exhausting RAM.
 */
export const MAX_ESTIMATED_HEAP_BYTES = 1_500_000_000;

export interface BoundaryBudgetEstimate {
  estimatedBoundaries: number;
  maxBoundaries: number;
  estimatedHeapBytes: number;
  maxHeapBytes: number;
  horizonHours: number;
  activeObjectCount: number;
  stationCount: number;
  exceedsBudget: boolean;
}

/**
 * Estimates the upper-bound state timeline boundary count and JS heap footprint for a simulation run
 * before it starts, based on horizon length, active objects/stations, and arrival/cycle cadence.
 */
export function estimateRunBoundaryBudget(project: ProjectData): BoundaryBudgetEstimate {
  const durationSec = Math.max(0, Number(project.simulationConfig.durationSec) || 0);
  const horizonHours = durationSec / 3600;
  const activeEquip = project.layoutObjects.filter(
    (o) => o.rendering.visible && (o.kind === 'machine' || o.kind === 'workstation' || o.kind === 'conveyor' || o.kind === 'buffer')
  );
  const activeObjectCount = activeEquip.length;
  const stationCount = Math.max(1, project.stages.length || activeObjectCount);
  const arrivalSec = Math.max(0.01, Number(project.simulationConfig.arrivalIntervalSec) || 30);
  const stageCycles = project.stages
    .map((s) => Math.max(0.05, Number(s.processingTimeSec) || 0))
    .filter((c) => c > 0);
  const maxStageCycle = stageCycles.length > 0 ? Math.max(...stageCycles) : arrivalSec;
  const effectiveCadenceSec = Math.max(arrivalSec, maxStageCycle * 0.5);
  const estUnits = durationSec > 0 ? durationSec / effectiveCadenceSec : 0;
  // Each unit triggers ~2-3 state transitions per station along its route
  const estimatedBoundaries = Math.round(estUnits * Math.max(1, stationCount) * 2.5);
  // Conservative memory footprint: ~950 B/entity record + ~64 B/timeline boundary
  const estimatedHeapBytes = Math.round(estUnits * 950 + estimatedBoundaries * 64);
  return {
    estimatedBoundaries,
    maxBoundaries: MAX_TRACKED_STATE_BOUNDARIES,
    estimatedHeapBytes,
    maxHeapBytes: MAX_ESTIMATED_HEAP_BYTES,
    horizonHours,
    activeObjectCount,
    stationCount: project.stages.length,
    exceedsBudget:
      estimatedBoundaries > MAX_TRACKED_STATE_BOUNDARIES ||
      estimatedHeapBytes > MAX_ESTIMATED_HEAP_BYTES,
  };
}

export interface StateIntervalRecord<S extends string = string> {
  resourceId: string;
  state: S;
  startSec: number;
  endSec: number;
}

export interface MachineStateTotals {
  running: number;
  idle: number;
  blocked: number;
  starved: number;
  setup: number;
  down: number;
  maintenance: number;
  unavailable: number;
  total: number;
}

export interface WorkerStateTotals {
  busy: number;
  walking: number;
  idle: number;
  break: number;
  unavailable: number;
  total: number;
}

export interface ConveyorStateTotals {
  moving: number;
  stopped: number;
  blocked: number;
  unavailable: number;
  total: number;
}

/**
 * Tracks exact state transition timestamps and non-overlapping accumulated durations
 * for machines, workers, and conveyors, strictly bounded within [0, horizonSec].
 */
export class ResourceStateTracker {
  private readonly horizonSec: number;
  private readonly recordIntervals: boolean;
  private finalizedHorizon: number | null = null;

  private machineDurations = new Map<string, Omit<MachineStateTotals, 'total'>>();
  private machineCurrent = new Map<string, { state: MachineRuntimeStatus; since: number }>();

  private workerDurations = new Map<string, Omit<WorkerStateTotals, 'total'>>();
  private workerCurrent = new Map<string, { state: WorkerRuntimeStatus; since: number }>();

  private conveyorDurations = new Map<string, Omit<ConveyorStateTotals, 'total'>>();
  private conveyorCurrent = new Map<string, { state: ConveyorRuntimeStatus; since: number }>();

  private machineIntervals: StateIntervalRecord<MachineRuntimeStatus>[] = [];
  private machineIntervalsById = new Map<string, StateIntervalRecord<MachineRuntimeStatus>[]>();
  private workerIntervals: StateIntervalRecord<WorkerRuntimeStatus>[] = [];
  private conveyorIntervals: StateIntervalRecord<ConveyorRuntimeStatus>[] = [];

  constructor(horizonSec: number, recordIntervals = false) {
    this.horizonSec = Math.max(0, horizonSec);
    this.recordIntervals = recordIntervals;
  }

  public initMachine(
    id: string,
    initialState: MachineRuntimeStatus = 'idle',
    startSec = 0
  ): void {
    this.finalizedHorizon = null;
    const t0 = Math.max(0, Math.min(this.horizonSec, startSec));
    this.machineDurations.set(id, {
      running: 0,
      idle: 0,
      blocked: 0,
      starved: 0,
      setup: 0,
      down: 0,
      maintenance: 0,
      unavailable: 0,
    });
    this.machineCurrent.set(id, { state: initialState, since: t0 });
    if (this.recordIntervals) {
      this.machineIntervalsById.set(id, []);
    }
  }

  public initWorker(
    id: string,
    initialState: WorkerRuntimeStatus = 'idle',
    startSec = 0
  ): void {
    this.finalizedHorizon = null;
    const t0 = Math.max(0, Math.min(this.horizonSec, startSec));
    this.workerDurations.set(id, {
      busy: 0,
      walking: 0,
      idle: 0,
      break: 0,
      unavailable: 0,
    });
    this.workerCurrent.set(id, { state: initialState, since: t0 });
  }

  public initConveyor(
    id: string,
    initialState: ConveyorRuntimeStatus = 'stopped',
    startSec = 0
  ): void {
    this.finalizedHorizon = null;
    const t0 = Math.max(0, Math.min(this.horizonSec, startSec));
    this.conveyorDurations.set(id, {
      moving: 0,
      stopped: 0,
      blocked: 0,
      unavailable: 0,
    });
    this.conveyorCurrent.set(id, { state: initialState, since: t0 });
  }

  private clampTimestamp(idTime: number, rawNow: number): number {
    return Math.min(this.horizonSec, Math.max(idTime, rawNow));
  }

  public transitionMachine(
    id: string,
    nextState: MachineRuntimeStatus,
    nowSec: number,
    runtime?: ObjectRuntimeState
  ): void {
    const cur = this.machineCurrent.get(id);
    const acc = this.machineDurations.get(id);
    if (!cur || !acc) return;

    const clampedNow = this.clampTimestamp(cur.since, nowSec);
    const dt = Math.max(0, clampedNow - cur.since);

    if (dt > 0) {
      acc[cur.state] += dt;
      if (this.recordIntervals) {
        const rec: StateIntervalRecord<MachineRuntimeStatus> = {
          resourceId: id,
          state: cur.state,
          startSec: cur.since,
          endSec: clampedNow,
        };
        this.machineIntervals.push(rec);
        let list = this.machineIntervalsById.get(id);
        if (!list) {
          list = [];
          this.machineIntervalsById.set(id, list);
        }
        list.push(rec);
      }
    }

    cur.state = nextState;
    cur.since = clampedNow;

    if (runtime) {
      runtime.status = nextState;
      runtime.runningTimeSec = acc.running;
      runtime.idleTimeSec = acc.idle;
      runtime.blockedTimeSec = acc.blocked;
      runtime.starvedTimeSec = acc.starved;
      runtime.setupTimeSec = acc.setup;
      runtime.downTimeSec = acc.down;
      runtime.maintenanceTimeSec = acc.maintenance;
      runtime.unavailableTimeSec = acc.unavailable;
      runtime.lastStateChangeTime = clampedNow;
    }
  }

  public transitionWorker(
    id: string,
    nextState: WorkerRuntimeStatus,
    nowSec: number,
    runtime?: WorkerRuntimeState
  ): void {
    const cur = this.workerCurrent.get(id);
    const acc = this.workerDurations.get(id);
    if (!cur || !acc) return;

    const clampedNow = this.clampTimestamp(cur.since, nowSec);
    const dt = Math.max(0, clampedNow - cur.since);

    if (dt > 0) {
      acc[cur.state] += dt;
      if (this.recordIntervals) {
        this.workerIntervals.push({
          resourceId: id,
          state: cur.state,
          startSec: cur.since,
          endSec: clampedNow,
        });
      }
    }

    cur.state = nextState;
    cur.since = clampedNow;

    if (runtime) {
      runtime.status = nextState;
      runtime.busyTimeSec = acc.busy;
      runtime.walkingTimeSec = acc.walking;
      runtime.idleTimeSec = acc.idle;
      runtime.breakTimeSec = acc.break;
      runtime.unavailableTimeSec = acc.unavailable;
      runtime.lastStateChangeTime = clampedNow;
    }
  }

  public transitionConveyor(
    id: string,
    nextState: ConveyorRuntimeStatus,
    nowSec: number,
    runtime?: ObjectRuntimeState
  ): void {
    const cur = this.conveyorCurrent.get(id);
    const acc = this.conveyorDurations.get(id);
    if (!cur || !acc) return;

    const clampedNow = this.clampTimestamp(cur.since, nowSec);
    const dt = Math.max(0, clampedNow - cur.since);

    if (dt > 0) {
      acc[cur.state] += dt;
      if (this.recordIntervals) {
        this.conveyorIntervals.push({
          resourceId: id,
          state: cur.state,
          startSec: cur.since,
          endSec: clampedNow,
        });
      }
    }

    cur.state = nextState;
    cur.since = clampedNow;

    if (runtime) {
      runtime.conveyorStatus = nextState;
      runtime.movingTimeSec = acc.moving;
      runtime.stoppedTimeSec = acc.stopped;
      runtime.unavailableTimeSec = acc.unavailable;
    }
  }

  /**
   * Closes all unfinished states cleanly up to endSec (clamped to horizonSec).
   * Strictly idempotent so repeated calls never double-count.
   */
  public finalizeAt(
    endSec: number,
    objectStates?: Map<string, ObjectRuntimeState>,
    workerStates?: Map<string, WorkerRuntimeState>
  ): void {
    const horizon = Math.min(this.horizonSec, Math.max(0, endSec));
    if (this.finalizedHorizon !== null && horizon <= this.finalizedHorizon + 1e-12) {
      return;
    }
    this.finalizedHorizon = horizon;

    for (const [id, cur] of this.machineCurrent.entries()) {
      this.transitionMachine(id, cur.state, horizon, objectStates?.get(id));
    }
    for (const [id, cur] of this.workerCurrent.entries()) {
      this.transitionWorker(id, cur.state, horizon, workerStates?.get(id));
    }
    for (const [id, cur] of this.conveyorCurrent.entries()) {
      this.transitionConveyor(id, cur.state, horizon, objectStates?.get(id));
    }
  }

  public getMachineTotals(id: string, atSec?: number): MachineStateTotals {
    const acc = this.machineDurations.get(id) || {
      running: 0,
      idle: 0,
      blocked: 0,
      starved: 0,
      setup: 0,
      down: 0,
      maintenance: 0,
      unavailable: 0,
    };
    const out: MachineStateTotals = { ...acc, total: 0 };
    const cur = this.machineCurrent.get(id);
    if (cur && atSec !== undefined) {
      const clamped = this.clampTimestamp(cur.since, atSec);
      const dt = Math.max(0, clamped - cur.since);
      out[cur.state] += dt;
    }
    out.total =
      out.running +
      out.idle +
      out.blocked +
      out.starved +
      out.setup +
      out.down +
      out.maintenance +
      out.unavailable;
    return out;
  }

  /**
   * Computes exact machine state durations strictly within [windowStartSec, windowEndSec]
   * by clipping recorded intervals and the active open interval to that window.
   */
  public getMachineTotalsInWindow(
    id: string,
    windowStartSec: number,
    windowEndSec: number
  ): MachineStateTotals {
    const start = Math.max(0, windowStartSec);
    const end = Math.min(this.horizonSec, Math.max(start, windowEndSec));
    const out: MachineStateTotals = {
      running: 0,
      idle: 0,
      blocked: 0,
      starved: 0,
      setup: 0,
      down: 0,
      maintenance: 0,
      unavailable: 0,
      total: 0,
    };
    if (end <= start + 1e-9) return out;

    const intervals = this.machineIntervalsById.get(id) || [];
    for (const iv of intervals) {
      const s = Math.max(start, iv.startSec);
      const e = Math.min(end, iv.endSec);
      if (e > s) {
        out[iv.state] += e - s;
      }
    }
    const cur = this.machineCurrent.get(id);
    if (cur && cur.since < end) {
      const s = Math.max(start, cur.since);
      const e = end;
      if (e > s) {
        out[cur.state] += e - s;
      }
    }
    out.total =
      out.running +
      out.idle +
      out.blocked +
      out.starved +
      out.setup +
      out.down +
      out.maintenance +
      out.unavailable;
    return out;
  }

  public getWorkerTotals(id: string, atSec?: number): WorkerStateTotals {
    const acc = this.workerDurations.get(id) || {
      busy: 0,
      walking: 0,
      idle: 0,
      break: 0,
      unavailable: 0,
    };
    const out: WorkerStateTotals = { ...acc, total: 0 };
    const cur = this.workerCurrent.get(id);
    if (cur && atSec !== undefined) {
      const clamped = this.clampTimestamp(cur.since, atSec);
      const dt = Math.max(0, clamped - cur.since);
      out[cur.state] += dt;
    }
    out.total = out.busy + out.walking + out.idle + out.break + out.unavailable;
    return out;
  }

  public getConveyorTotals(id: string, atSec?: number): ConveyorStateTotals {
    const acc = this.conveyorDurations.get(id) || {
      moving: 0,
      stopped: 0,
      blocked: 0,
      unavailable: 0,
    };
    const out: ConveyorStateTotals = { ...acc, total: 0 };
    const cur = this.conveyorCurrent.get(id);
    if (cur && atSec !== undefined) {
      const clamped = this.clampTimestamp(cur.since, atSec);
      const dt = Math.max(0, clamped - cur.since);
      out[cur.state] += dt;
    }
    out.total = out.moving + out.stopped + out.blocked + out.unavailable;
    return out;
  }

  public getMachineCurrentState(id: string): MachineRuntimeStatus | undefined {
    return this.machineCurrent.get(id)?.state;
  }

  public getWorkerCurrentState(id: string): WorkerRuntimeStatus | undefined {
    return this.workerCurrent.get(id)?.state;
  }

  public getConveyorCurrentState(id: string): ConveyorRuntimeStatus | undefined {
    return this.conveyorCurrent.get(id)?.state;
  }

  public getRecordedMachineIntervals(id?: string): StateIntervalRecord<MachineRuntimeStatus>[] {
    if (id) {
      return (this.machineIntervalsById.get(id) || []).slice();
    }
    return this.machineIntervals.slice();
  }

  public getRecordedWorkerIntervals(id?: string): StateIntervalRecord<WorkerRuntimeStatus>[] {
    return id ? this.workerIntervals.filter((i) => i.resourceId === id) : this.workerIntervals.slice();
  }

  public getRecordedConveyorIntervals(id?: string): StateIntervalRecord<ConveyorRuntimeStatus>[] {
    return id ? this.conveyorIntervals.filter((i) => i.resourceId === id) : this.conveyorIntervals.slice();
  }

  private buildTimelineSegmentsForIds(
    resourceIds: string[],
    horizonSec: number
  ): {
    timelines: Map<string, StateIntervalRecord<MachineRuntimeStatus>[]>;
    boundaries: number[];
  } {
    const H = Math.max(0, Math.min(this.horizonSec, horizonSec));
    const timelines = new Map<string, StateIntervalRecord<MachineRuntimeStatus>[]>();
    const boundarySet = new Set<number>([0, H]);

    for (const id of resourceIds) {
      if (timelines.has(id)) continue;
      const recorded = this.machineIntervalsById.get(id) || [];
      const list: StateIntervalRecord<MachineRuntimeStatus>[] = [];
      for (const iv of recorded) {
        if (iv.endSec <= 0 || iv.startSec >= H) continue;
        const s = Math.max(0, iv.startSec);
        const e = Math.min(H, iv.endSec);
        if (e > s + 1e-12) {
          list.push({ resourceId: id, state: iv.state, startSec: s, endSec: e });
          boundarySet.add(s);
          boundarySet.add(e);
        }
      }
      const cur = this.machineCurrent.get(id);
      if (cur && cur.since < H - 1e-12) {
        const s = Math.max(0, cur.since);
        list.push({ resourceId: id, state: cur.state, startSec: s, endSec: H });
        boundarySet.add(s);
      }
      timelines.set(id, list);
    }

    const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
    return { timelines, boundaries };
  }

  /**
   * Distinguishes breakdown/maintenance stoppages (all servers stopped while >=1 is down/maintenance,
   * or partial capacity loss while >=1 remains operational) from flow stoppages (all servers blocked or starved).
   */
  public analyzeStageAvailabilityIntervals(
    resourceIds: string[],
    horizonSec = this.horizonSec
  ): {
    breakdownAndMaintenanceStoppageSec: number;
    breakdownAndMaintenancePartialLossSec: number;
    flowBlockedOrStarvedStoppageSec: number;
  } {
    const uniqueIds = Array.from(new Set(resourceIds)).filter((id) => this.machineCurrent.has(id));
    if (uniqueIds.length === 0 || horizonSec <= 1e-9) {
      return {
        breakdownAndMaintenanceStoppageSec: 0,
        breakdownAndMaintenancePartialLossSec: 0,
        flowBlockedOrStarvedStoppageSec: 0,
      };
    }
    const { timelines, boundaries } = this.buildTimelineSegmentsForIds(uniqueIds, horizonSec);
    const cursors = new Map<string, number>();
    for (const id of uniqueIds) cursors.set(id, 0);

    let breakdownAndMaintenanceStoppageSec = 0;
    let breakdownAndMaintenancePartialLossSec = 0;
    let flowBlockedOrStarvedStoppageSec = 0;

    for (let i = 0; i < boundaries.length - 1; i++) {
      const a = boundaries[i];
      const b = boundaries[i + 1];
      const dt = b - a;
      if (dt <= 1e-12) continue;
      const mid = 0.5 * (a + b);

      let anyDownOrMaint = false;
      let operationalCount = 0;
      let blockedOrStarvedCount = 0;

      for (const id of uniqueIds) {
        const list = timelines.get(id) || [];
        let idx = cursors.get(id) || 0;
        while (idx < list.length && list[idx].endSec <= mid) {
          idx++;
        }
        cursors.set(id, idx);
        const state: MachineRuntimeStatus =
          idx < list.length && list[idx].startSec <= mid ? list[idx].state : 'idle';
        if (state === 'down' || state === 'maintenance') {
          anyDownOrMaint = true;
        }
        if (state !== 'down' && state !== 'maintenance' && state !== 'unavailable') {
          operationalCount++;
        }
        if (state === 'blocked' || state === 'starved') {
          blockedOrStarvedCount++;
        }
      }

      if (anyDownOrMaint) {
        if (operationalCount === 0) {
          breakdownAndMaintenanceStoppageSec += dt;
        } else {
          breakdownAndMaintenancePartialLossSec += dt;
        }
      } else if (operationalCount > 0 && blockedOrStarvedCount === operationalCount) {
        flowBlockedOrStarvedStoppageSec += dt;
      }
    }

    return {
      breakdownAndMaintenanceStoppageSec,
      breakdownAndMaintenancePartialLossSec,
      flowBlockedOrStarvedStoppageSec,
    };
  }

  /**
   * Computes capacity-weighted propagated unplanned downtime (direct breakdowns +
   * failure-induced starvation + failure-induced blocking + upstream-dead startup blockage)
   * on a stage's processing resources, bounded strictly within each resource's SPT.
   */
  public computePropagatedDowntimeSec(params: {
    targetResources: Array<{ id: string; weight: number }>;
    upstreamServerGroups: string[][];
    downstreamServerGroups: string[][];
    horizonSec?: number;
    scheduledWindowsById?: Map<string, Array<{ startSec: number; endSec: number }>>;
  }): {
    weightedPropagatedDowntimeSec: number;
    perResourceDowntimeSec: Record<string, number>;
  } {
    const horizonSec = params.horizonSec ?? this.horizonSec;
    const validTargets = params.targetResources.filter((r) => this.machineCurrent.has(r.id));
    if (validTargets.length === 0 || horizonSec <= 1e-9) {
      return { weightedPropagatedDowntimeSec: 0, perResourceDowntimeSec: {} };
    }

    const upstreamFlat = Array.from(new Set(params.upstreamServerGroups.flat())).filter((id) =>
      this.machineCurrent.has(id)
    );
    const downstreamFlat = Array.from(new Set(params.downstreamServerGroups.flat())).filter((id) =>
      this.machineCurrent.has(id)
    );
    const allIds = Array.from(
      new Set([...validTargets.map((t) => t.id), ...upstreamFlat, ...downstreamFlat])
    );

    // Exact mathematical fast-path: `isPropagatedDown` can ONLY be true when at least one resource
    // in `allIds` actually entered state `'down'`. When zero breakdowns occurred across the line,
    // propagated unplanned downtime is identically 0 — avoiding O(S^3 * E) timeline merges on large plants.
    const anyIdEverDown = allIds.some((id) => (this.getMachineTotals(id).down ?? 0) > 1e-12);
    if (!anyIdEverDown) {
      const zeroPerResource: Record<string, number> = {};
      for (const t of validTargets) zeroPerResource[t.id] = 0;
      return { weightedPropagatedDowntimeSec: 0, perResourceDowntimeSec: zeroPerResource };
    }

    // Build timelines for allIds, but ONLY add boundary timestamps for:
    //  - target resources (all their states matter for SPT / setup / blocked / starved / down)
    //  - upstream & downstream resources' `'down'` intervals (their non-down transitions never change `anyUpDown`/`anyDownstreamDown`).
    const H = Math.max(0, Math.min(this.horizonSec, horizonSec));
    const targetIdSet = new Set(validTargets.map((t) => t.id));
    const timelines = new Map<string, StateIntervalRecord<MachineRuntimeStatus>[]>();
    const boundarySet = new Set<number>([0, H]);
    for (const id of allIds) {
      if (timelines.has(id)) continue;
      const isTarget = targetIdSet.has(id);
      const recorded = this.machineIntervalsById.get(id) || [];
      const list: StateIntervalRecord<MachineRuntimeStatus>[] = [];
      for (let j = 0; j < recorded.length; j++) {
        const iv = recorded[j];
        if (iv.endSec <= 0 || iv.startSec >= H) continue;
        const s = Math.max(0, iv.startSec);
        const e = Math.min(H, iv.endSec);
        if (e > s + 1e-12) {
          list.push({ resourceId: id, state: iv.state, startSec: s, endSec: e });
          if (isTarget || iv.state === 'down') {
            boundarySet.add(s);
            boundarySet.add(e);
          }
        }
      }
      const cur = this.machineCurrent.get(id);
      if (cur && cur.since < H - 1e-12) {
        const s = Math.max(0, cur.since);
        list.push({ resourceId: id, state: cur.state, startSec: s, endSec: H });
        if (isTarget || cur.state === 'down') {
          boundarySet.add(s);
        }
      }
      timelines.set(id, list);
    }
    if (params.scheduledWindowsById) {
      for (const target of validTargets) {
        const wins = params.scheduledWindowsById.get(target.id);
        if (!wins) continue;
        for (let wi = 0; wi < wins.length; wi++) {
          const w = wins[wi];
          const ws = Math.max(0, Math.min(horizonSec, w.startSec));
          const we = Math.max(0, Math.min(horizonSec, w.endSec));
          if (we > ws + 1e-12) {
            boundarySet.add(ws);
            boundarySet.add(we);
          }
        }
      }
    }
    const boundaries = Array.from(boundarySet).sort((a, b) => a - b);

    const isWithinScheduledWindow = (targetId: string, mid: number): boolean => {
      const wins = params.scheduledWindowsById?.get(targetId);
      if (!wins) return true;
      for (const w of wins) {
        if (mid >= w.startSec && mid <= w.endSec) return true;
      }
      return false;
    };

    const cursors = new Map<string, number>();
    for (const id of allIds) cursors.set(id, 0);

    // Earliest timestamp each target resource first enters active work (excludes initial pipeline fill idle/starved before first unit arrives)
    const firstWorkTimeByTarget = new Map<string, number>();
    for (const t of validTargets) {
      const ivs = timelines.get(t.id) || [];
      let firstWork = Infinity;
      for (const iv of ivs) {
        if (iv.state === 'running' || iv.state === 'setup' || iv.state === 'blocked') {
          firstWork = iv.startSec;
          break;
        }
      }
      firstWorkTimeByTarget.set(t.id, firstWork);
    }

    const downSumByTarget = new Map<string, number>();
    const sptSumByTarget = new Map<string, number>();
    const setupSumByTarget = new Map<string, number>();
    for (const t of validTargets) {
      downSumByTarget.set(t.id, 0);
      sptSumByTarget.set(t.id, 0);
      setupSumByTarget.set(t.id, 0);
    }

    const stateAt = (id: string, mid: number): MachineRuntimeStatus => {
      const list = timelines.get(id) || [];
      let idx = cursors.get(id) || 0;
      while (idx < list.length && list[idx].endSec <= mid) {
        idx++;
      }
      cursors.set(id, idx);
      return idx < list.length && list[idx].startSec <= mid ? list[idx].state : 'idle';
    };

    const upGroupsClean = params.upstreamServerGroups
      .map((grp) => Array.from(new Set(grp)).filter((id) => this.machineCurrent.has(id)))
      .filter((grp) => grp.length > 0);
    const downGroupsClean = params.downstreamServerGroups
      .map((grp) => Array.from(new Set(grp)).filter((id) => this.machineCurrent.has(id)))
      .filter((grp) => grp.length > 0);

    for (let i = 0; i < boundaries.length - 1; i++) {
      const a = boundaries[i];
      const b = boundaries[i + 1];
      const dt = b - a;
      if (dt <= 1e-12) continue;
      const mid = 0.5 * (a + b);

      let anyUpDown = false;
      let anyUpGroupFullyDown = false;
      for (const grp of upGroupsClean) {
        let allDown = true;
        for (const uid of grp) {
          if (stateAt(uid, mid) === 'down') {
            anyUpDown = true;
          } else {
            allDown = false;
          }
        }
        if (allDown) anyUpGroupFullyDown = true;
      }

      let anyDownstreamDown = false;
      for (const grp of downGroupsClean) {
        for (const did of grp) {
          if (stateAt(did, mid) === 'down') {
            anyDownstreamDown = true;
            break;
          }
        }
        if (anyDownstreamDown) break;
      }

      for (const target of validTargets) {
        const s = stateAt(target.id, mid);
        if (s === 'unavailable' || s === 'maintenance' || !isWithinScheduledWindow(target.id, mid)) {
          continue;
        }

        sptSumByTarget.set(target.id, (sptSumByTarget.get(target.id) || 0) + dt);
        if (s === 'setup') {
          setupSumByTarget.set(target.id, (setupSumByTarget.get(target.id) || 0) + dt);
        }

        const firstWork = firstWorkTimeByTarget.get(target.id) ?? Infinity;
        const isPropagatedDown =
          s === 'down' ||
          (s === 'blocked' && anyDownstreamDown) ||
          (mid >= firstWork
            ? s === 'starved' && anyUpDown
            : (s === 'starved' || s === 'idle') && anyUpGroupFullyDown);

        if (isPropagatedDown) {
          downSumByTarget.set(target.id, (downSumByTarget.get(target.id) || 0) + dt);
        }
      }
    }

    const perResourceDowntimeSec: Record<string, number> = {};
    let weightSum = 0;
    let weightedDownSum = 0;

    for (const target of validTargets) {
      const maxDown = Math.max(
        0,
        (sptSumByTarget.get(target.id) || 0) - (setupSumByTarget.get(target.id) || 0)
      );
      const boundedDown = Math.min(maxDown, downSumByTarget.get(target.id) || 0);
      perResourceDowntimeSec[target.id] = boundedDown;
      const w = target.weight > 0 ? target.weight : 1;
      weightSum += w;
      weightedDownSum += w * boundedDown;
    }

    return {
      weightedPropagatedDowntimeSec: weightSum > 0 ? weightedDownSum / weightSum : 0,
      perResourceDowntimeSec,
    };
  }
}
