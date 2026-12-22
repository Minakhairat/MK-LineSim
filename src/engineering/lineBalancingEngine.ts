import { LayoutObject, ProjectData, SimulationResult } from '../types/project';
import { auditProjectTiming } from '../simulation/timeAuditService';
import { DiscreteEventSimulationEngine } from '../simulation/desEngine';
import { computeStationSidePlacement } from './conveyorWorkerAssignment';

export interface YamazumiStageBar {
  stageId: string;
  stageCode: string;
  stageName: string;
  processingPerUnitSec: number;
  loadUnloadPerUnitSec: number;
  amortizedSetupPerUnitSec: number;
  measuredWaitPenaltySec: number;
  effectiveUnitCycleSec: number;
  taktTimeSec: number;
  taktLoadPct: number;
  overloadSec: number;
  isOverTakt: boolean;
  isBottleneck: boolean;
  parallelServers: number;
  requiredWorkers: number;
  theoreticalCapacityPerHr: number;
  measuredUtilizationPct?: number;
}

export interface SecondaryBottleneckForecast {
  primaryStageId: string;
  primaryStageName: string;
  primaryCycleSec: number;
  primaryCapacityPerHr: number;
  secondaryStageId?: string;
  secondaryStageName?: string;
  secondaryCycleSec: number;
  newCapacityIfPrimaryDoubledPerHr: number;
  theoreticalCapacityGainPct: number;
}

export interface YamazumiBalanceReport {
  taktTimeSec: number;
  totalWorkContentSec: number;
  bottleneckCycleSec: number;
  theoreticalMinStations: number;
  actualStations: number;
  lineBalanceEfficiencyPct: number;
  balanceDelayPct: number;
  smoothnessIndexSec: number;
  overTaktStages: YamazumiStageBar[];
  bars: YamazumiStageBar[];
  tocShiftForecast?: SecondaryBottleneckForecast;
}

export interface OptimizationInterventionResult {
  id: string;
  category: 'capacity' | 'workforce' | 'kaizen' | 'reliability' | 'buffer' | 'combined';
  titleEn: string;
  titleAr: string;
  rationaleEn: string;
  rationaleAr: string;
  targetStageName: string;
  goodUnits: number;
  deltaGoodUnits: number;
  deltaThroughputPct: number;
  hourlyOutput: number;
  avgLeadTimeSec: number;
  deltaLeadTimeSec: number;
  avgWip: number;
  oeePct: number;
  deltaOeePct: number;
  newBottleneckName: string;
}

export interface BufferSensitivityPoint {
  bufferCapacity: number;
  goodUnits: number;
  hourlyOutput: number;
  avgLeadTimeSec: number;
  avgWip: number;
  blockedPctAvg: number;
  oeePct: number;
}

export interface TocOptimizationReport {
  baselineGoodUnits: number;
  baselineHourlyOutput: number;
  baselineLeadTimeSec: number;
  baselineOeePct: number;
  baselineBottleneckName: string;
  interventions: OptimizationInterventionResult[];
  bufferSensitivity: BufferSensitivityPoint[];
  recommendedBufferCapacity: number;
}

/**
 * Computes formal Yamazumi Line Balancing metrics (Takt, LBE, Balance Delay, Smoothness Index,
 * Theoretical Minimum Stations, and TOC Secondary Bottleneck Shift Forecast).
 */
export function computeYamazumiBalance(
  project: ProjectData,
  result?: SimulationResult
): YamazumiBalanceReport {
  const horizonSec = result?.simTimeSec || project.simulationConfig.durationSec || 28800;
  const timing = auditProjectTiming(project, horizonSec);
  const stageMap = new Map(project.stages.map((s) => [s.id, s]));
  const saMap = new Map((result?.stageAnalytics || []).map((sa) => [sa.stageId, sa]));
  const taktTimeSec = timing.lineTaktTimeSec > 0 ? timing.lineTaktTimeSec : 0;

  const bars: YamazumiStageBar[] = [];
  for (const stSummary of timing.stages) {
    if (stSummary.effectiveUnitCycleSec <= 0) continue;
    const rawStage = stageMap.get(stSummary.stageId);
    const sa = saMap.get(stSummary.stageId);
    const divisor = Math.max(1, stSummary.parallelCapacity * stSummary.effectiveBatchDivisor);

    const rawProc = Math.max(0, rawStage?.processingTimeSec ?? stSummary.baseTaskTimeSec);
    const rawLoadUnload = Math.max(
      0,
      (rawStage?.loadingTimeSec ?? 0) + (rawStage?.unloadingTimeSec ?? 0) + stSummary.batchTransferTimeSec
    );
    const rawSum = rawProc + rawLoadUnload;
    const scale = rawSum > 1e-6 ? stSummary.effectiveUnitCycleSec / (rawSum / divisor) : 1;

    const processingPerUnitSec =
      rawSum > 1e-6 ? (rawProc / divisor) * scale : stSummary.effectiveUnitCycleSec;
    const loadUnloadPerUnitSec = rawSum > 1e-6 ? (rawLoadUnload / divisor) * scale : 0;
    const plannedUnits = Math.max(1, result?.kpis.totalPlannedProduction || Math.floor(timing.netShiftSec / Math.max(1, timing.arrivalIntervalSec)));
    const amortizedSetupPerUnitSec =
      stSummary.setupTimeSec > 0 ? stSummary.setupTimeSec / plannedUnits : 0;
    const measuredWaitPenaltySec = sa
      ? Math.max(0, (sa.avgCycleTimeSec || 0) - stSummary.baseTaskTimeSec) / Math.max(1, stSummary.parallelCapacity)
      : 0;

    const taktLoadPct =
      taktTimeSec > 1e-6 ? (stSummary.effectiveUnitCycleSec / taktTimeSec) * 100 : 0;
    const overloadSec =
      taktTimeSec > 1e-6 ? Math.max(0, stSummary.effectiveUnitCycleSec - taktTimeSec) : 0;

    bars.push({
      stageId: stSummary.stageId,
      stageCode: rawStage?.code || stSummary.stageId,
      stageName: stSummary.stageName,
      processingPerUnitSec,
      loadUnloadPerUnitSec,
      amortizedSetupPerUnitSec,
      measuredWaitPenaltySec,
      effectiveUnitCycleSec: stSummary.effectiveUnitCycleSec,
      taktTimeSec,
      taktLoadPct,
      overloadSec,
      isOverTakt: taktTimeSec > 1e-6 && stSummary.effectiveUnitCycleSec > taktTimeSec + 1e-6,
      isBottleneck: stSummary.stageId === timing.bottleneckStageId,
      parallelServers: stSummary.parallelCapacity,
      requiredWorkers: stSummary.requiredWorkers,
      theoreticalCapacityPerHr: stSummary.theoreticalCapacityPerHour,
      measuredUtilizationPct: sa?.utilizationPct,
    });
  }

  const totalWorkContentSec = bars.reduce((s, b) => s + b.effectiveUnitCycleSec, 0);
  const bottleneckCycleSec = bars.reduce((m, b) => Math.max(m, b.effectiveUnitCycleSec), 0);
  const actualStations = bars.length;
  const theoreticalMinStations =
    taktTimeSec > 1e-6 ? Math.ceil(totalWorkContentSec / taktTimeSec) : actualStations;
  const lineBalanceEfficiencyPct =
    actualStations > 0 && bottleneckCycleSec > 1e-6
      ? Math.min(100, (totalWorkContentSec / (actualStations * bottleneckCycleSec)) * 100)
      : 0;
  const balanceDelayPct = Math.max(0, 100 - lineBalanceEfficiencyPct);

  // Smoothness Index SI = sqrt(sum((C_max - t_i)^2))
  const smoothnessIndexSec = Math.sqrt(
    bars.reduce((s, b) => {
      const diff = Math.max(0, bottleneckCycleSec - b.effectiveUnitCycleSec);
      return s + diff * diff;
    }, 0)
  );

  // TOC Secondary Bottleneck Shift Forecast
  let tocShiftForecast: SecondaryBottleneckForecast | undefined;
  if (bars.length > 0 && bottleneckCycleSec > 1e-6) {
    const sorted = [...bars].sort((a, b) => b.effectiveUnitCycleSec - a.effectiveUnitCycleSec);
    const primary = sorted[0];
    const primaryAfterAddServerCycle =
      (primary.effectiveUnitCycleSec * primary.parallelServers) / (primary.parallelServers + 1);
    const runnerUp = sorted[1];
    const newBottleneckCycle = runnerUp
      ? Math.max(primaryAfterAddServerCycle, runnerUp.effectiveUnitCycleSec)
      : primaryAfterAddServerCycle;
    const primaryCapacityPerHr = 3600 / primary.effectiveUnitCycleSec;
    const newCapacityIfPrimaryDoubledPerHr = newBottleneckCycle > 1e-6 ? 3600 / newBottleneckCycle : 0;
    const theoreticalCapacityGainPct =
      primaryCapacityPerHr > 0
        ? ((newCapacityIfPrimaryDoubledPerHr - primaryCapacityPerHr) / primaryCapacityPerHr) * 100
        : 0;
    const secondary =
      runnerUp && runnerUp.effectiveUnitCycleSec >= primaryAfterAddServerCycle ? runnerUp : primary;

    tocShiftForecast = {
      primaryStageId: primary.stageId,
      primaryStageName: primary.stageName,
      primaryCycleSec: primary.effectiveUnitCycleSec,
      primaryCapacityPerHr,
      secondaryStageId: secondary.stageId,
      secondaryStageName: secondary.stageName,
      secondaryCycleSec: secondary.effectiveUnitCycleSec,
      newCapacityIfPrimaryDoubledPerHr,
      theoreticalCapacityGainPct,
    };
  }

  return {
    taktTimeSec,
    totalWorkContentSec,
    bottleneckCycleSec,
    theoreticalMinStations,
    actualStations,
    lineBalanceEfficiencyPct,
    balanceDelayPct,
    smoothnessIndexSec,
    overTaktStages: bars.filter((b) => b.isOverTakt),
    bars,
    tocShiftForecast,
  };
}

function addOperatorToStage(proj: ProjectData, stageId: string, labelSuffix: string): void {
  const st = proj.stages.find((s) => s.id === stageId);
  if (!st) return;
  const stObj = proj.layoutObjects.find((o) => o.id === st.assignedObjectIds[0]);
  const placement = stObj
    ? computeStationSidePlacement(stObj, 'south', {
        lengthM: proj.factory.lengthM,
        widthM: proj.factory.widthM,
      })
    : undefined;
  const n = proj.workers.length + 1;
  proj.workers.push({
    id: `wrk_opt_${labelSuffix}_${n}`,
    label: `W-${String(n).padStart(2, '0')}`,
    name: `Opt Operator ${String(n).padStart(2, '0')}`,
    position: placement ? placement.position : { x: 5, y: 0, z: 10 },
    rotation: placement ? placement.rotationDeg : 0,
    rotationDeg: placement ? placement.rotationDeg : 0,
    placementSide: placement ? 'south' : 'custom',
    assignedStageIds: [st.id],
    assignedTo: stObj?.id,
    assignedStationId: stObj?.id,
    skillCategory: 'Optimization',
    skillLevel: 4,
    efficiencyFactor: 1.0,
    walkingSpeedMps: 1.25,
    shiftId: proj.simulationConfig.shifts[0]?.id || 'shift_day',
    color: '#1D4ED8',
  });
}

function runQuickDes(proj: ProjectData): SimulationResult {
  const engine = new DiscreteEventSimulationEngine(proj);
  return engine.runToCompletion();
}

/**
 * Runs a Theory of Constraints (TOC) automated optimization study + Buffer Sensitivity Sweep
 * using exact DES evaluations against the baseline project.
 */
export function runTocOptimizationStudy(
  project: ProjectData,
  baselineResultInput?: SimulationResult
): TocOptimizationReport {
  const baseline = baselineResultInput || runQuickDes(project);
  const bKpi = baseline.kpis;
  const bnStageAnalytics =
    baseline.stageAnalytics.find((s) => s.isBottleneck) ||
    [...baseline.stageAnalytics].sort((a, b) => b.utilizationPct - a.utilizationPct)[0];

  const bnStageId = bnStageAnalytics?.stageId || project.stages[0]?.id || '';
  const bnStage = project.stages.find((s) => s.id === bnStageId) || project.stages[0];
  const bnStageName = bnStage?.name || bnStageAnalytics?.stageName || 'Bottleneck';

  const interventions: OptimizationInterventionResult[] = [];

  const evaluateCandidate = (
    id: string,
    category: OptimizationInterventionResult['category'],
    titleEn: string,
    titleAr: string,
    rationaleEn: string,
    rationaleAr: string,
    targetStageName: string,
    mutator: (draft: ProjectData) => boolean
  ) => {
    const draft = structuredClone(project);
    const applied = mutator(draft);
    if (!applied) return;
    const res = runQuickDes(draft);
    const k = res.kpis;
    const deltaGoodUnits = k.goodUnits - bKpi.goodUnits;
    const deltaThroughputPct =
      bKpi.goodUnits > 0 ? (deltaGoodUnits / bKpi.goodUnits) * 100 : deltaGoodUnits > 0 ? 100 : 0;
    const newBn =
      res.stageAnalytics.find((s) => s.isBottleneck)?.stageName ||
      k.bottleneckStageName ||
      '—';

    interventions.push({
      id,
      category,
      titleEn,
      titleAr,
      rationaleEn,
      rationaleAr,
      targetStageName,
      goodUnits: k.goodUnits,
      deltaGoodUnits,
      deltaThroughputPct,
      hourlyOutput: k.hourlyOutput,
      avgLeadTimeSec: k.avgLeadTimeSec,
      deltaLeadTimeSec: k.avgLeadTimeSec - bKpi.avgLeadTimeSec,
      avgWip: k.avgWip,
      oeePct: k.oeePct ?? 0,
      deltaOeePct: (k.oeePct ?? 0) - (bKpi.oeePct ?? 0),
      newBottleneckName: newBn,
    });
  };

  if (bnStage) {
    // 1. Add +1 parallel server capacity at bottleneck (plus operator if workers required)
    evaluateCandidate(
      'opt_bn_server',
      'capacity',
      `Add +1 Parallel Station/Slot at "${bnStageName}"`,
      `إضافة محطة/سعة متوازية (+1) في "${bnStageName}"`,
      `Elevates the primary TOC constraint by adding parallel capacity (and matching operator coverage if manual).`,
      `يفك الاختناق الرئيسي (TOC) بإضافة سعة تشغيل متوازية مع توفير عمالة مطابقة عند الحاجة.`,
      bnStageName,
      (draft) => {
        const st = draft.stages.find((s) => s.id === bnStage.id);
        if (!st) return false;
        const primaryObj = draft.layoutObjects.find(
          (o) => st.assignedObjectIds.includes(o.id) && (o.kind === 'machine' || o.kind === 'workstation')
        );
        if (!primaryObj) return false;
        primaryObj.operations.capacity = Math.max(1, Math.round(primaryObj.operations.capacity || 1)) + 1;
        if (st.requiredWorkers > 0) {
          for (let i = 0; i < st.requiredWorkers; i++) {
            addOperatorToStage(draft, st.id, `cap${i}`);
          }
        }
        return true;
      }
    );

    // 2. Kaizen / Method Engineering: -15% cycle time at bottleneck
    evaluateCandidate(
      'opt_bn_kaizen15',
      'kaizen',
      `Kaizen Cycle Reduction (-15%) at "${bnStageName}"`,
      `تحسين كايزن (-15% زمن دورة) في "${bnStageName}"`,
      `Models work-study / fixture / tooling improvements that trim 15% from bottleneck processing time without adding CAPEX equipment.`,
      `يمثل تحسينات طرق العمل والتثبيت (Kaizen) لخفض زمن دورة الاختناق 15% بدون شراء ماكينات جديدة.`,
      bnStageName,
      (draft) => {
        const st = draft.stages.find((s) => s.id === bnStage.id);
        if (!st) return false;
        if (st.processingTimeSec > 0) st.processingTimeSec = Math.max(0.1, Number((st.processingTimeSec * 0.85).toFixed(2)));
        for (const oid of st.assignedObjectIds) {
          const obj = draft.layoutObjects.find((o) => o.id === oid);
          if (obj && obj.operations.processingTimeSec > 0) {
            obj.operations.processingTimeSec = Math.max(
              0.1,
              Number((obj.operations.processingTimeSec * 0.85).toFixed(2))
            );
          }
        }
        return true;
      }
    );

    // 3. Add +1 dedicated operator at bottleneck (if workers required)
    if (bnStage.requiredWorkers > 0) {
      evaluateCandidate(
        'opt_bn_worker',
        'workforce',
        `Add +1 Dedicated Operator at "${bnStageName}"`,
        `إضافة عامل مخصص (+1) في "${bnStageName}"`,
        `Relieves operator starvation and walking delays on the bottleneck station.`,
        `يزيل انتظار العمالة وأزمنة التنقل عند مرحلة الاختناق.`,
        bnStageName,
        (draft) => {
          addOperatorToStage(draft, bnStage.id, 'wrk');
          return true;
        }
      );
    }

    // 4. TPM Reliability Upgrade (if breakdowns enabled)
    if (project.simulationConfig.enableBreakdowns) {
      evaluateCandidate(
        'opt_bn_tpm',
        'reliability',
        `TPM Reliability Upgrade (2× MTBF, 0.5× MTTR) at "${bnStageName}"`,
        `تطوير الصيانة الوقائية TPM (مضاعفة MTBF ونصف MTTR) في "${bnStageName}"`,
        `Evaluates predictive maintenance and fast-response spares at the bottleneck resource.`,
        `يقيس أثر الصيانة التنبؤية وتوافر قطع الغيار على تقليل الأعطال العشوائية بالاختناق.`,
        bnStageName,
        (draft) => {
          const st = draft.stages.find((s) => s.id === bnStage.id);
          if (!st) return false;
          let changed = false;
          for (const oid of st.assignedObjectIds) {
            const obj: LayoutObject | undefined = draft.layoutObjects.find((o) => o.id === oid);
            if (!obj || (obj.kind !== 'machine' && obj.kind !== 'workstation')) continue;
            if (obj.operations.mtbfSec && obj.operations.mtbfSec > 0) {
              obj.operations.mtbfSec *= 2;
              changed = true;
            }
            if (obj.operations.mttrSec && obj.operations.mttrSec > 0) {
              obj.operations.mttrSec = Math.max(1, obj.operations.mttrSec * 0.5);
              changed = true;
            }
            if (obj.operations.availability < 0.999) {
              obj.operations.availability = Math.min(0.995, 1 - (1 - obj.operations.availability) * 0.35);
              changed = true;
            }
          }
          return changed;
        }
      );
    }

    // 5. Targeted Buffer Relief (+4 buffer slots on bottleneck & blocked stages)
    evaluateCandidate(
      'opt_buffer_relief',
      'buffer',
      `Decouple Flow: +4 Buffer Slots on Bottleneck & Blocked Stages`,
      `فك الحجب: زيادة المخزن الوسيط (+4) عند الاختناق والمراحل المحجوبة`,
      `Adds targeted WIP buffers ahead of the bottleneck and downstream of high-blocking stages to prevent cascading starvation/blocking.`,
      `يضيف سعة تخزين وسيط مستهدفة قبل الاختناق وبعد المراحل المحجوبة لمنع توقف الخط المتسلسل.`,
      bnStageName,
      (draft) => {
        const blockedIds = new Set(
          baseline.stageAnalytics.filter((s) => s.blockedPct >= 2).map((s) => s.stageId)
        );
        blockedIds.add(bnStage.id);
        for (const st of draft.stages) {
          if (blockedIds.has(st.id)) {
            st.bufferCapacity = Math.max(0, Math.round(st.bufferCapacity)) + 4;
          }
        }
        return true;
      }
    );

    // 6. Combined TOC Package (+1 server at bottleneck + 10% Kaizen + buffer decoupling)
    evaluateCandidate(
      'opt_combined_toc',
      'combined',
      `Combined TOC Package (+1 Server + 10% Kaizen + Buffer Relief)`,
      `حزمة TOC المتكاملة (+1 محطة + 10% كايزن + فك حجب المخزن)`,
      `Shows the compound ceiling when elevating the primary constraint while removing secondary flow friction.`,
      `توضح الحد الأقصى المركب عند فك الاختناق الرئيسي مع إزالة احتكاكات التدفق الثانوية.`,
      bnStageName,
      (draft) => {
        const st = draft.stages.find((s) => s.id === bnStage.id);
        if (!st) return false;
        const primaryObj = draft.layoutObjects.find(
          (o) => st.assignedObjectIds.includes(o.id) && (o.kind === 'machine' || o.kind === 'workstation')
        );
        if (!primaryObj) return false;
        primaryObj.operations.capacity = Math.max(1, Math.round(primaryObj.operations.capacity || 1)) + 1;
        if (st.requiredWorkers > 0) {
          for (let i = 0; i < st.requiredWorkers; i++) {
            addOperatorToStage(draft, st.id, `comb${i}`);
          }
        }
        if (st.processingTimeSec > 0) st.processingTimeSec = Math.max(0.1, Number((st.processingTimeSec * 0.9).toFixed(2)));
        if (primaryObj.operations.processingTimeSec > 0) {
          primaryObj.operations.processingTimeSec = Math.max(
            0.1,
            Number((primaryObj.operations.processingTimeSec * 0.9).toFixed(2))
          );
        }
        st.bufferCapacity = Math.max(0, Math.round(st.bufferCapacity)) + 4;
        return true;
      }
    );
  }

  interventions.sort((a, b) => b.deltaGoodUnits - a.deltaGoodUnits);

  // Buffer Sensitivity Sweep across key buffer capacities
  const sweepValues = [0, 1, 2, 4, 6, 8, 12];
  const bufferSensitivity: BufferSensitivityPoint[] = [];
  for (const bufCap of sweepValues) {
    const draft = structuredClone(project);
    for (const st of draft.stages) {
      st.bufferCapacity = bufCap;
    }
    const res = runQuickDes(draft);
    const blockedPctAvg =
      res.stageAnalytics.length > 0
        ? res.stageAnalytics.reduce((s, sa) => s + sa.blockedPct, 0) / res.stageAnalytics.length
        : 0;
    bufferSensitivity.push({
      bufferCapacity: bufCap,
      goodUnits: res.kpis.goodUnits,
      hourlyOutput: res.kpis.hourlyOutput,
      avgLeadTimeSec: res.kpis.avgLeadTimeSec,
      avgWip: res.kpis.avgWip,
      blockedPctAvg,
      oeePct: res.kpis.oeePct ?? 0,
    });
  }

  // Pick smallest buffer achieving >= 98% of max observed sweep throughput (lean knee of the curve)
  const maxSweepGood = bufferSensitivity.reduce((m, p) => Math.max(m, p.goodUnits), 0);
  const knee =
    bufferSensitivity.find((p) => p.goodUnits >= maxSweepGood * 0.98) ||
    bufferSensitivity[bufferSensitivity.length - 1];

  return {
    baselineGoodUnits: bKpi.goodUnits,
    baselineHourlyOutput: bKpi.hourlyOutput,
    baselineLeadTimeSec: bKpi.avgLeadTimeSec,
    baselineOeePct: bKpi.oeePct ?? 0,
    baselineBottleneckName: bnStageName,
    interventions,
    bufferSensitivity,
    recommendedBufferCapacity: knee?.bufferCapacity ?? 4,
  };
}

/**
 * Non-blocking event-loop-yielding TOC optimization study for responsive live UI execution.
 * Automatically trims redundant sweep points on very large lines (20+ stages) to keep browser responsive.
 */
export async function runTocOptimizationStudyAsync(
  project: ProjectData,
  baselineResultInput?: SimulationResult,
  options?: { onProgress?: (done: number, total: number) => void }
): Promise<TocOptimizationReport> {
  const yieldTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const baseline = baselineResultInput || runQuickDes(project);
  await yieldTick();

  const bKpi = baseline.kpis;
  const bnStageAnalytics =
    baseline.stageAnalytics.find((s) => s.isBottleneck) ||
    [...baseline.stageAnalytics].sort((a, b) => b.utilizationPct - a.utilizationPct)[0];

  const bnStageId = bnStageAnalytics?.stageId || project.stages[0]?.id || '';
  const bnStage = project.stages.find((s) => s.id === bnStageId) || project.stages[0];
  const bnStageName = bnStage?.name || bnStageAnalytics?.stageName || 'Bottleneck';

  const isLargeLine = project.stages.length >= 20;
  const sweepValues = isLargeLine ? [1, 4, 8] : [0, 1, 2, 4, 6, 8, 12];
  const interventions: OptimizationInterventionResult[] = [];

  type CandidateSpec = {
    id: string;
    category: OptimizationInterventionResult['category'];
    titleEn: string;
    titleAr: string;
    rationaleEn: string;
    rationaleAr: string;
    mutator: (draft: ProjectData) => boolean;
  };

  const candidates: CandidateSpec[] = [];
  if (bnStage) {
    candidates.push({
      id: 'opt_bn_server',
      category: 'capacity',
      titleEn: `Add +1 Parallel Station/Slot at "${bnStageName}"`,
      titleAr: `إضافة محطة/سعة متوازية (+1) في "${bnStageName}"`,
      rationaleEn:
        'Elevates the primary TOC constraint by adding parallel capacity (and matching operator coverage if manual).',
      rationaleAr: 'يفك الاختناق الرئيسي (TOC) بإضافة سعة تشغيل متوازية مع توفير عمالة مطابقة عند الحاجة.',
      mutator: (draft) => {
        const st = draft.stages.find((s) => s.id === bnStage.id);
        if (!st) return false;
        const primaryObj = draft.layoutObjects.find(
          (o) => st.assignedObjectIds.includes(o.id) && (o.kind === 'machine' || o.kind === 'workstation')
        );
        if (!primaryObj) return false;
        primaryObj.operations.capacity = Math.max(1, Math.round(primaryObj.operations.capacity || 1)) + 1;
        if (st.requiredWorkers > 0) {
          for (let i = 0; i < st.requiredWorkers; i++) addOperatorToStage(draft, st.id, `cap${i}`);
        }
        return true;
      },
    });
    candidates.push({
      id: 'opt_bn_kaizen15',
      category: 'kaizen',
      titleEn: `Kaizen Cycle Reduction (-15%) at "${bnStageName}"`,
      titleAr: `تحسين كايزن (-15% زمن دورة) في "${bnStageName}"`,
      rationaleEn:
        'Models work-study / fixture / tooling improvements that trim 15% from bottleneck processing time without CAPEX.',
      rationaleAr: 'يمثل تحسينات طرق العمل والتثبيت (Kaizen) لخفض زمن دورة الاختناق 15% بدون شراء ماكينات جديدة.',
      mutator: (draft) => {
        const st = draft.stages.find((s) => s.id === bnStage.id);
        if (!st) return false;
        if (st.processingTimeSec > 0) {
          st.processingTimeSec = Math.max(0.1, Number((st.processingTimeSec * 0.85).toFixed(2)));
        }
        for (const oid of st.assignedObjectIds) {
          const obj = draft.layoutObjects.find((o) => o.id === oid);
          if (obj && obj.operations.processingTimeSec > 0) {
            obj.operations.processingTimeSec = Math.max(
              0.1,
              Number((obj.operations.processingTimeSec * 0.85).toFixed(2))
            );
          }
        }
        return true;
      },
    });
    candidates.push({
      id: 'opt_buffer_relief',
      category: 'buffer',
      titleEn: 'Decouple Flow: +4 Buffer Slots on Bottleneck & Blocked Stages',
      titleAr: 'فك الحجب: زيادة المخزن الوسيط (+4) عند الاختناق والمراحل المحجوبة',
      rationaleEn: 'Adds targeted WIP buffers ahead of the bottleneck to reduce cascading starvation/blocking.',
      rationaleAr: 'يضيف سعة تخزين وسيط مستهدفة قبل الاختناق لمنع توقف الخط المتسلسل.',
      mutator: (draft) => {
        const blockedIds = new Set(
          baseline.stageAnalytics.filter((s) => s.blockedPct >= 2).map((s) => s.stageId)
        );
        blockedIds.add(bnStage.id);
        for (const st of draft.stages) {
          if (blockedIds.has(st.id)) st.bufferCapacity = Math.max(0, Math.round(st.bufferCapacity)) + 4;
        }
        return true;
      },
    });
  }

  const totalSteps = candidates.length + sweepValues.length;
  let doneSteps = 0;

  for (const cand of candidates) {
    const draft = structuredClone(project);
    if (cand.mutator(draft)) {
      const res = runQuickDes(draft);
      const k = res.kpis;
      const deltaGoodUnits = k.goodUnits - bKpi.goodUnits;
      const deltaThroughputPct =
        bKpi.goodUnits > 0 ? (deltaGoodUnits / bKpi.goodUnits) * 100 : deltaGoodUnits > 0 ? 100 : 0;
      const newBn =
        res.stageAnalytics.find((s) => s.isBottleneck)?.stageName || k.bottleneckStageName || '—';
      interventions.push({
        id: cand.id,
        category: cand.category,
        titleEn: cand.titleEn,
        titleAr: cand.titleAr,
        rationaleEn: cand.rationaleEn,
        rationaleAr: cand.rationaleAr,
        targetStageName: bnStageName,
        goodUnits: k.goodUnits,
        deltaGoodUnits,
        deltaThroughputPct,
        hourlyOutput: k.hourlyOutput,
        avgLeadTimeSec: k.avgLeadTimeSec,
        deltaLeadTimeSec: k.avgLeadTimeSec - bKpi.avgLeadTimeSec,
        avgWip: k.avgWip,
        oeePct: k.oeePct ?? 0,
        deltaOeePct: (k.oeePct ?? 0) - (bKpi.oeePct ?? 0),
        newBottleneckName: newBn,
      });
    }
    doneSteps += 1;
    options?.onProgress?.(doneSteps, totalSteps);
    await yieldTick();
  }

  interventions.sort((a, b) => b.deltaGoodUnits - a.deltaGoodUnits);

  const bufferSensitivity: BufferSensitivityPoint[] = [];
  for (const bufCap of sweepValues) {
    const draft = structuredClone(project);
    for (const st of draft.stages) {
      st.bufferCapacity = bufCap;
    }
    const res = runQuickDes(draft);
    const blockedPctAvg =
      res.stageAnalytics.length > 0
        ? res.stageAnalytics.reduce((s, sa) => s + sa.blockedPct, 0) / res.stageAnalytics.length
        : 0;
    bufferSensitivity.push({
      bufferCapacity: bufCap,
      goodUnits: res.kpis.goodUnits,
      hourlyOutput: res.kpis.hourlyOutput,
      avgLeadTimeSec: res.kpis.avgLeadTimeSec,
      avgWip: res.kpis.avgWip,
      blockedPctAvg,
      oeePct: res.kpis.oeePct ?? 0,
    });
    doneSteps += 1;
    options?.onProgress?.(doneSteps, totalSteps);
    await yieldTick();
  }

  const maxSweepGood = bufferSensitivity.reduce((m, p) => Math.max(m, p.goodUnits), 0);
  const knee =
    bufferSensitivity.find((p) => p.goodUnits >= maxSweepGood * 0.98) ||
    bufferSensitivity[bufferSensitivity.length - 1];

  return {
    baselineGoodUnits: bKpi.goodUnits,
    baselineHourlyOutput: bKpi.hourlyOutput,
    baselineLeadTimeSec: bKpi.avgLeadTimeSec,
    baselineOeePct: bKpi.oeePct ?? 0,
    baselineBottleneckName: bnStageName,
    interventions,
    bufferSensitivity,
    recommendedBufferCapacity: knee?.bufferCapacity ?? 4,
  };
}

