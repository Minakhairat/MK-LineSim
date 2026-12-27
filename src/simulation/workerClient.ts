import { ProjectData, ScenarioRecord, SimEvent, SimulationResult, SimulationSnapshot } from '../types/project';
import { DiscreteEventSimulationEngine } from './desEngine';
import type { SimWorkerRequest, SimWorkerResponse } from '../workers/simWorker';
import { computeStationSidePlacement } from '../engineering/conveyorWorkerAssignment';
import { buildRunProvenanceMetadata } from '../utils/appVersion';

export interface WorkerSimulationOutput {
  result: SimulationResult;
  snapshot: SimulationSnapshot;
  allEvents: SimEvent[];
}

export interface RunWorkerOptions {
  requestId?: string;
  onProgress?: (progressPct: number) => void;
}

let workerExecutionCount = 0;
export function getSimulationExecutionCount(): number {
  return workerExecutionCount;
}
export function resetSimulationExecutionCount(): void {
  workerExecutionCount = 0;
}

let workerInstance: Worker | null = null;
const pending = new Map<
  string,
  {
    resolve: (res: WorkerSimulationOutput) => void;
    reject: (err: Error) => void;
    onProgress?: (progressPct: number) => void;
  }
>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    try {
      workerInstance = new Worker(new URL('../workers/simWorker.ts', import.meta.url), {
        type: 'module',
      });
      workerInstance.onmessage = (e: MessageEvent<SimWorkerResponse>) => {
        const data = e.data;
        const entry = pending.get(data.requestId);
        if (!entry) return;

        if (data.type === 'progress') {
          entry.onProgress?.(data.progressPct);
          return;
        }

        pending.delete(data.requestId);
        if (data.ok && data.result && data.snapshot) {
          entry.onProgress?.(100);
          entry.resolve({
            result: data.result,
            snapshot: data.snapshot,
            allEvents: data.allEvents || [],
          });
        } else if (data.cancelled) {
          const err = new Error('Simulation cancelled');
          err.name = 'SimulationCancelledError';
          entry.reject(err);
        } else {
          entry.reject(new Error(data.error || 'Simulation failed'));
        }
      };
      workerInstance.onerror = (err) => {
        for (const entry of pending.values()) {
          entry.reject(new Error(err.message || 'Worker runtime error'));
        }
        pending.clear();
        workerInstance = null;
      };
    } catch {
      return null;
    }
  }
  return workerInstance;
}

export function cancelSimulationWorker(requestId: string): void {
  const entry = pending.get(requestId);
  if (workerInstance) {
    const cancelMsg: SimWorkerRequest = { type: 'cancel', requestId };
    workerInstance.postMessage(cancelMsg);
  }
  if (entry) {
    pending.delete(requestId);
    const err = new Error('Simulation cancelled');
    err.name = 'SimulationCancelledError';
    entry.reject(err);
  }
}

export function runFullSimulationInWorker(
  project: ProjectData,
  opts?: RunWorkerOptions
): Promise<WorkerSimulationOutput> {
  workerExecutionCount++;
  const worker = getWorker();
  if (!worker) {
    const engine = new DiscreteEventSimulationEngine(project);
    const result = engine.runToCompletion();
    result.provenanceRecord = buildRunProvenanceMetadata(project, result);
    const snapshot = { ...engine.getSnapshot(), status: 'completed' as const, result };
    const allEvents = engine.getAllEvents();
    opts?.onProgress?.(100);
    return Promise.resolve({ result, snapshot, allEvents });
  }

  return new Promise((resolve, reject) => {
    const requestId =
      opts?.requestId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    pending.set(requestId, { resolve, reject, onProgress: opts?.onProgress });
    const req: SimWorkerRequest = { type: 'run', requestId, project };
    worker.postMessage(req);
  });
}

export async function runSimulationInWorker(project: ProjectData): Promise<SimulationResult> {
  const out = await runFullSimulationInWorker(project);
  return out.result;
}

export function applyScenarioOverrides(
  baseProject: ProjectData,
  overrides: ScenarioRecord['overrides']
): ProjectData {
  const cloned: ProjectData = structuredClone(baseProject);

  const targetDur = Math.max(600, overrides.shiftDurationSec);
  cloned.simulationConfig.durationSec = targetDur;
  cloned.simulationConfig.enableBreakdowns = overrides.enableBreakdowns;
  // 0 means unlimited (SimulationConfig.maxPlannedUnits); keep it instead of forcing 1 unit.
  cloned.simulationConfig.maxPlannedUnits =
    overrides.targetProduction > 0 ? Math.max(1, Math.round(overrides.targetProduction)) : 0;

  if (cloned.simulationConfig.shifts.length === 1) {
    const s0 = cloned.simulationConfig.shifts[0];
    s0.durationSec = targetDur;
    const shiftEnd = s0.startSec + s0.durationSec;
    s0.breaks = (s0.breaks || [])
      .filter((b) => b.startSec < shiftEnd && b.startSec + b.durationSec > s0.startSec)
      .map((b) => {
        const start = Math.max(s0.startSec, b.startSec);
        const end = Math.min(shiftEnd, b.startSec + b.durationSec);
        return { ...b, startSec: start, durationSec: Math.max(1, end - start) };
      });
  } else if (cloned.simulationConfig.shifts.length > 1) {
    // Preserve non-overlapping multi-shift structure: clip shifts & breaks to [0, targetDur]
    const sorted = [...cloned.simulationConfig.shifts].sort((a, b) => a.startSec - b.startSec);
    const adjusted = [];
    for (const sh of sorted) {
      if (sh.startSec >= targetDur) continue;
      const newDur = Math.min(sh.durationSec, targetDur - sh.startSec);
      if (newDur <= 0) continue;
      const shiftEnd = sh.startSec + newDur;
      const validBreaks = (sh.breaks || [])
        .filter((b) => b.startSec < shiftEnd && b.startSec + b.durationSec > sh.startSec)
        .map((b) => {
          const start = Math.max(sh.startSec, b.startSec);
          const end = Math.min(shiftEnd, b.startSec + b.durationSec);
          return { ...b, startSec: start, durationSec: Math.max(1, end - start) };
        });
      adjusted.push({ ...sh, durationSec: newDur, breaks: validBreaks });
    }
    if (adjusted.length > 0) {
      cloned.simulationConfig.shifts = adjusted;
    }
  }

  // Adjust processing time scale & buffer capacities
  const scale = Math.max(0.1, overrides.processingTimeScale);
  for (const st of cloned.stages) {
    st.processingTimeSec =
      st.processingTimeSec === 0 ? 0 : Math.max(0.05, Math.round(st.processingTimeSec * scale * 100) / 100);
    if (overrides.bufferCapacity !== undefined && Number.isFinite(overrides.bufferCapacity)) {
      st.bufferCapacity = Math.max(0, Math.round(overrides.bufferCapacity));
    }
  }
  for (const obj of cloned.layoutObjects) {
    if (obj.kind === 'conveyor') {
      obj.operations.speedMps = Math.max(0.01, overrides.conveyorSpeedMps);
    } else if (obj.kind === 'machine' || obj.kind === 'workstation') {
      obj.operations.processingTimeSec =
        obj.operations.processingTimeSec === 0
          ? 0
          : Math.max(0.05, Math.round(obj.operations.processingTimeSec * scale * 100) / 100);
    }
  }

  // Adjust worker count
  const desiredWorkers = Math.max(1, Math.round(overrides.workerCount));
  if (desiredWorkers < cloned.workers.length) {
    cloned.workers = cloned.workers.slice(0, desiredWorkers);
    // Ensure remaining workers cover any orphaned stages by adding multi-stage assignments round-robin
    const coveredStages = new Set(cloned.workers.flatMap((w) => w.assignedStageIds));
    let idx = 0;
    for (const st of cloned.stages) {
      if (!coveredStages.has(st.id) && cloned.workers.length > 0) {
        const w = cloned.workers[idx % cloned.workers.length];
        if (!w.assignedStageIds.includes(st.id)) {
          w.assignedStageIds.push(st.id);
        }
        idx++;
      }
    }
  } else if (desiredWorkers > cloned.workers.length && cloned.stages.length > 0) {
    // Prioritize adding extra workers to highest processing-time stages
    const sortedStages = [...cloned.stages].sort(
      (a, b) => b.processingTimeSec - a.processingTimeSec
    );
    let extraIdx = 0;
    while (cloned.workers.length < desiredWorkers) {
      const targetStage = sortedStages[extraIdx % sortedStages.length];
      const stObj = cloned.layoutObjects.find((o) => o.id === targetStage.assignedObjectIds[0]);
      const n = cloned.workers.length + 1;
      const placement = stObj
        ? computeStationSidePlacement(stObj, 'south', {
            lengthM: cloned.factory.lengthM,
            widthM: cloned.factory.widthM,
          })
        : undefined;
      cloned.workers.push({
        id: `wrk_scen_${n}`,
        label: `W-${String(n).padStart(2, '0')}`,
        name: `Added Operator ${String(n).padStart(2, '0')}`,
        position: placement ? placement.position : { x: 5, y: 0, z: 10 },
        rotation: placement ? placement.rotationDeg : 0,
        rotationDeg: placement ? placement.rotationDeg : 0,
        placementSide: placement ? 'south' : 'custom',
        assignedStageIds: [targetStage.id],
        assignedTo: stObj?.id,
        assignedStationId: stObj?.id,
        skillCategory: 'Multi-Stage',
        skillLevel: 4,
        efficiencyFactor: 1.0,
        walkingSpeedMps: 1.25,
        shiftId: cloned.simulationConfig.shifts[0]?.id || 'shift_day',
        color: '#1D4ED8',
      });
      extraIdx++;
    }
  }

  return cloned;
}
