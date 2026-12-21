import { ProjectData, SimulationResult } from '../types/project';
import { auditProjectTiming } from '../simulation/timeAuditService';

export interface FactoryPhysicsCurvePoint {
  wip: number;
  bestCaseThroughputPerHr: number;
  pwcThroughputPerHr: number;
  worstCaseThroughputPerHr: number;
  bestCaseCycleTimeSec: number;
  pwcCycleTimeSec: number;
  worstCaseCycleTimeSec: number;
}

export interface SixBigLossesBreakdown {
  scheduledProductionTimeSec: number;
  equipmentFailureSec: number;
  setupChangeoverSec: number;
  idlingBlockingStarvationSec: number;
  speedCycleLossSec: number;
  scrapDefectLossSec: number;
  fullyProductiveTimeSec: number;
  /** Informational rework effort embedded inside operating time (not double-counted in waterfall sum) */
  embeddedReworkTimeSec: number;
  /** Exact reconciliation check: sum of the 6 mutually exclusive slices equals SPT */
  reconciledTotalSec: number;
  percentages: {
    equipmentFailurePct: number;
    setupChangeoverPct: number;
    idlingBlockingStarvationPct: number;
    speedCycleLossPct: number;
    scrapDefectLossPct: number;
    fullyProductivePct: number;
  };
}

export type OperatingRegime =
  | 'wip_starved'
  | 'lean_sweet_spot'
  | 'congested'
  | 'sub_pwc_degraded';

export interface FactoryPhysicsReport {
  /** Raw process time T0 (minimum zero-queue cycle time through the line, seconds) */
  rawProcessTimeSec: number;
  /** Bottleneck throughput rate rb (units / hour) */
  bottleneckRatePerHr: number;
  /** Critical WIP W0 = rb * T0 (minimum WIP for 100% deterministic throughput) */
  criticalWip: number;
  /** Actual measured average WIP from DES */
  actualAvgWip: number;
  /** Actual measured good throughput (units / hour) */
  actualThroughputPerHr: number;
  /** Actual measured total throughput including scrap (units / hour) */
  actualTotalThroughputPerHr: number;
  /** Actual measured average lead time (seconds) */
  actualLeadTimeSec: number;
  /** Little's Law cross-check: WIP_little = TH_total(units/s) * CT(s) */
  littlesLawWip: number;
  /** Relative gap between measured avg WIP and Little's Law WIP (%) */
  littlesLawGapPct: number;
  /** Best-case throughput at the actual WIP level (units / hour) */
  bestCaseThroughputAtActualWip: number;
  /** Practical Worst Case (PWC) throughput at the actual WIP level (units / hour) */
  pwcThroughputAtActualWip: number;
  /** Practical Worst Case (PWC) cycle time at the actual WIP level (seconds) */
  pwcCycleTimeAtActualWipSec: number;
  /** Operating regime classification against Hopp & Spearman envelopes */
  operatingRegime: OperatingRegime;
  regimeSummaryEn: string;
  regimeSummaryAr: string;
  /** Flow Efficiency = Raw Process Time / Actual Lead Time (%) */
  flowEfficiencyPct: number;
  /** Curves across WIP = 1..maxWip for plotting Best Case vs PWC vs Actual */
  curves: FactoryPhysicsCurvePoint[];
  /** Formal TPM / ISO 22400 Six Big Losses time waterfall */
  sixBigLosses: SixBigLossesBreakdown;
}

/**
 * Computes Hopp & Spearman Factory Physics performance envelopes, Little's Law audit,
 * Flow Efficiency, and TPM / ISO 22400 Six Big Losses waterfall from a completed simulation.
 */
export function computeFactoryPhysicsAnalysis(
  project: ProjectData,
  result: SimulationResult
): FactoryPhysicsReport {
  const k = result.kpis;
  const timing = auditProjectTiming(project, result.simTimeSec);

  const bottleneckCycleSec = Math.max(
    0,
    k.theoreticalBottleneckCycleSec || timing.bottleneckCycleSec || 0
  );
  const bottleneckRatePerSec = bottleneckCycleSec > 1e-6 ? 1 / bottleneckCycleSec : 0;
  const bottleneckRatePerHr = bottleneckRatePerSec * 3600;

  // Raw Process Time T0 = minimum processing + transport time with zero queueing
  const analyticalTaskSum = timing.totalTaskTimeSec > 0 ? timing.totalTaskTimeSec : k.avgProcessingTimeSec;
  const rawProcessTimeSec = Math.max(
    0,
    (k.avgProcessingTimeSec > 0 ? k.avgProcessingTimeSec : analyticalTaskSum) +
      Math.max(0, k.avgTransportTimeSec || 0)
  );

  // Critical WIP W0 = rb * T0
  const criticalWip = bottleneckRatePerSec * rawProcessTimeSec;

  const activeSec = Math.max(1e-6, k.scheduledProductionTimeSec || result.simTimeSec || 1);
  const actualAvgWip = Math.max(0, k.avgWip || 0);
  const actualThroughputPerHr = Math.max(0, k.hourlyOutput || k.throughputPerHour || 0);
  const actualTotalThroughputPerSec = Math.max(0, (k.actualProduction || 0) / activeSec);
  const actualTotalThroughputPerHr = actualTotalThroughputPerSec * 3600;
  const actualLeadTimeSec = Math.max(0, k.avgLeadTimeSec || 0);

  // Little's Law: L = lambda * W
  const littlesLawWip = actualTotalThroughputPerSec * actualLeadTimeSec;
  const littlesLawGapPct =
    actualAvgWip > 1e-6
      ? (Math.abs(actualAvgWip - littlesLawWip) / actualAvgWip) * 100
      : littlesLawWip > 1e-6
      ? 100
      : 0;

  const evalBestThPerHr = (w: number): number => {
    if (w <= 0 || rawProcessTimeSec <= 1e-6 || bottleneckRatePerHr <= 0) return 0;
    return Math.min((w / rawProcessTimeSec) * 3600, bottleneckRatePerHr);
  };
  const evalPwcThPerHr = (w: number): number => {
    if (w <= 0 || bottleneckRatePerHr <= 0) return 0;
    const denom = Math.max(1e-6, criticalWip + w - 1);
    return (w / denom) * bottleneckRatePerHr;
  };
  const evalWorstThPerHr = (): number => {
    return rawProcessTimeSec > 1e-6 ? 3600 / rawProcessTimeSec : 0;
  };
  const evalBestCtSec = (w: number): number => {
    if (w <= 0) return rawProcessTimeSec;
    if (bottleneckRatePerSec <= 1e-9) return rawProcessTimeSec;
    return w <= criticalWip ? rawProcessTimeSec : w / bottleneckRatePerSec;
  };
  const evalPwcCtSec = (w: number): number => {
    if (bottleneckRatePerSec <= 1e-9) return rawProcessTimeSec;
    return rawProcessTimeSec + Math.max(0, w - 1) / bottleneckRatePerSec;
  };

  const bestCaseThroughputAtActualWip = evalBestThPerHr(actualAvgWip);
  const pwcThroughputAtActualWip = evalPwcThPerHr(actualAvgWip);
  const pwcCycleTimeAtActualWipSec = evalPwcCtSec(actualAvgWip);

  // Build curve points spanning [1 .. max(ceil(W0 * 3), ceil(actualAvgWip * 1.5), 12)]
  const maxWip = Math.min(
    200,
    Math.max(12, Math.ceil(criticalWip * 3), Math.ceil(actualAvgWip * 1.5))
  );
  const step = maxWip <= 25 ? 1 : Math.ceil(maxWip / 25);
  const wipSamples = new Set<number>([1]);
  for (let w = step; w <= maxWip; w += step) wipSamples.add(w);
  if (criticalWip >= 1 && criticalWip <= maxWip) wipSamples.add(Math.round(criticalWip));
  if (actualAvgWip >= 1 && actualAvgWip <= maxWip) wipSamples.add(Math.round(actualAvgWip));
  wipSamples.add(maxWip);

  const sortedWips = Array.from(wipSamples).sort((a, b) => a - b);
  const curves: FactoryPhysicsCurvePoint[] = sortedWips.map((w) => ({
    wip: w,
    bestCaseThroughputPerHr: Number(evalBestThPerHr(w).toFixed(2)),
    pwcThroughputPerHr: Number(evalPwcThPerHr(w).toFixed(2)),
    worstCaseThroughputPerHr: Number(evalWorstThPerHr().toFixed(2)),
    bestCaseCycleTimeSec: Number(evalBestCtSec(w).toFixed(1)),
    pwcCycleTimeSec: Number(evalPwcCtSec(w).toFixed(1)),
    worstCaseCycleTimeSec: Number((w * rawProcessTimeSec).toFixed(1)),
  }));

  // Operating regime classification
  let operatingRegime: OperatingRegime;
  let regimeSummaryEn: string;
  let regimeSummaryAr: string;

  if (criticalWip > 0 && actualAvgWip < criticalWip * 0.8) {
    operatingRegime = 'wip_starved';
    regimeSummaryEn = `WIP-Starved Regime: Avg WIP (${actualAvgWip.toFixed(1)}) is below Critical WIP W₀ (${criticalWip.toFixed(1)}). The line lacks enough work-in-process to saturate the bottleneck—tightening arrival intervals will directly raise throughput with minimal lead-time penalty.`;
    regimeSummaryAr = `نطاق نقص المخزون تحت التشغيل (WIP-Starved): متوسط WIP (${actualAvgWip.toFixed(1)}) أقل من الحد الحرج W₀ (${criticalWip.toFixed(1)}). الخط لا يغذي نقطة الاختناق بالكامل؛ تقليل فاصل الوصول سيرفع الإنتاجية مباشرة بدون زيادة كبيرة في زمن التسليم.`;
  } else if (
    pwcThroughputAtActualWip > 0 &&
    actualTotalThroughputPerHr < pwcThroughputAtActualWip * 0.92
  ) {
    operatingRegime = 'sub_pwc_degraded';
    regimeSummaryEn = `Below Practical Worst Case (PWC): Actual throughput (${actualTotalThroughputPerHr.toFixed(1)} u/hr) falls below PWC benchmark (${pwcThroughputAtActualWip.toFixed(1)} u/hr) at WIP=${actualAvgWip.toFixed(1)}, indicating severe breakdowns, batching stalls, or blocking/starvation losses.`;
    regimeSummaryAr = `أقل من أسوأ حالة عملية (PWC): الإنتاجية الفعلية (${actualTotalThroughputPerHr.toFixed(1)} وحدة/س) أقل من معيار PWC (${pwcThroughputAtActualWip.toFixed(1)} وحدة/س) عند WIP=${actualAvgWip.toFixed(1)}، مما يشير لأعطال مؤثرة أو حجب شديد أو اختناق عمالة.`;
  } else if (criticalWip > 0 && actualAvgWip > criticalWip * 2.5) {
    operatingRegime = 'congested';
    regimeSummaryEn = `Congested / Over-Buffered Regime: Avg WIP (${actualAvgWip.toFixed(1)}) exceeds 2.5× Critical WIP W₀ (${criticalWip.toFixed(1)}). Excess inventory inflates lead time (${actualLeadTimeSec.toFixed(0)}s vs T₀=${rawProcessTimeSec.toFixed(0)}s) without proportional throughput gain—apply CONWIP or cap upstream buffers.`;
    regimeSummaryAr = `نطاق التكدس والمخزون الزائد (Congested): متوسط WIP (${actualAvgWip.toFixed(1)}) يتجاوز 2.5× الحد الحرج W₀ (${criticalWip.toFixed(1)}). المخزون الوسيط الزائد يطيل زمن التسليم (${actualLeadTimeSec.toFixed(0)}ث مقابل T₀=${rawProcessTimeSec.toFixed(0)}ث) دون زيادة مقابلة في الإنتاجية.`;
  } else {
    operatingRegime = 'lean_sweet_spot';
    regimeSummaryEn = `Lean Operating Zone (Above PWC): Actual throughput (${actualTotalThroughputPerHr.toFixed(1)} u/hr) outperforms Practical Worst Case (${pwcThroughputAtActualWip.toFixed(1)} u/hr) with healthy WIP (${actualAvgWip.toFixed(1)} vs W₀=${criticalWip.toFixed(1)}).`;
    regimeSummaryAr = `نطاق التشغيل الرشيق (Lean Sweet Spot): الإنتاجية الفعلية (${actualTotalThroughputPerHr.toFixed(1)} وحدة/س) تتفوق على معيار PWC (${pwcThroughputAtActualWip.toFixed(1)} وحدة/س) مع مستوى WIP متوازن (${actualAvgWip.toFixed(1)} مقابل W₀=${criticalWip.toFixed(1)}).`;
  }

  const flowEfficiencyPct =
    actualLeadTimeSec > 1e-6 ? Math.min(100, (rawProcessTimeSec / actualLeadTimeSec) * 100) : 0;

  // TPM / ISO 22400 Six Big Losses Waterfall (mutually exclusive conservation to SPT)
  const spt = Math.max(0, k.scheduledProductionTimeSec ?? result.simTimeSec ?? 0);
  const equipmentFailureSec = Math.min(spt, Math.max(0, k.unplannedDowntimeSec ?? 0));
  const remAfterFail = Math.max(0, spt - equipmentFailureSec);
  const setupChangeoverSec = Math.min(remAfterFail, Math.max(0, k.setupTimeSec ?? 0));
  const operatingTimeSec = Math.max(0, spt - equipmentFailureSec - setupChangeoverSec);

  const perfFraction = Math.max(0, Math.min(1, (k.performancePct ?? 0) / 100));
  const qualFraction =
    (k.actualProduction ?? 0) > 0
      ? Math.max(0, Math.min(1, (k.qualityPct ?? 100) / 100))
      : 0;

  const netProductionTimeSec = operatingTimeSec * perfFraction;
  const totalPerformanceLossSec = Math.max(0, operatingTimeSec - netProductionTimeSec);

  // Split performance loss into (a) Idling/Blocking/Starvation (flow loss at bottleneck stage) and (b) Speed/Cycle Deviation
  const bnStage =
    result.stageAnalytics.find((s) => s.isBottleneck) ||
    result.stageAnalytics.find((s) => s.stageId === k.bottleneckStageId);
  let flowLossShareSec = 0;
  if (bnStage && spt > 1e-6) {
    const bnNonRunPct = Math.max(
      0,
      (bnStage.blockedPct || 0) + (bnStage.starvedPct || 0) + (bnStage.idlePct || 0)
    );
    flowLossShareSec = (bnNonRunPct / 100) * spt;
  } else if (result.stageAnalytics.length > 0 && spt > 1e-6) {
    const avgNonRunPct =
      result.stageAnalytics.reduce(
        (acc, s) => acc + (s.blockedPct || 0) + (s.starvedPct || 0) + (s.idlePct || 0),
        0
      ) / result.stageAnalytics.length;
    flowLossShareSec = (avgNonRunPct / 100) * spt;
  }

  const idlingBlockingStarvationSec = Math.min(totalPerformanceLossSec, Math.max(0, flowLossShareSec));
  const speedCycleLossSec = Math.max(0, totalPerformanceLossSec - idlingBlockingStarvationSec);

  const fullyProductiveTimeSec = netProductionTimeSec * qualFraction;
  const scrapDefectLossSec = Math.max(0, netProductionTimeSec - fullyProductiveTimeSec);
  const embeddedReworkTimeSec = Math.max(0, (k.reworkCycles ?? 0) * bottleneckCycleSec);

  const reconciledTotalSec =
    equipmentFailureSec +
    setupChangeoverSec +
    idlingBlockingStarvationSec +
    speedCycleLossSec +
    scrapDefectLossSec +
    fullyProductiveTimeSec;

  const toPct = (sec: number) => (spt > 1e-6 ? (sec / spt) * 100 : 0);

  return {
    rawProcessTimeSec,
    bottleneckRatePerHr,
    criticalWip,
    actualAvgWip,
    actualThroughputPerHr,
    actualTotalThroughputPerHr,
    actualLeadTimeSec,
    littlesLawWip,
    littlesLawGapPct,
    bestCaseThroughputAtActualWip,
    pwcThroughputAtActualWip,
    pwcCycleTimeAtActualWipSec,
    operatingRegime,
    regimeSummaryEn,
    regimeSummaryAr,
    flowEfficiencyPct,
    curves,
    sixBigLosses: {
      scheduledProductionTimeSec: spt,
      equipmentFailureSec,
      setupChangeoverSec,
      idlingBlockingStarvationSec,
      speedCycleLossSec,
      scrapDefectLossSec,
      fullyProductiveTimeSec,
      embeddedReworkTimeSec,
      reconciledTotalSec,
      percentages: {
        equipmentFailurePct: toPct(equipmentFailureSec),
        setupChangeoverPct: toPct(setupChangeoverSec),
        idlingBlockingStarvationPct: toPct(idlingBlockingStarvationSec),
        speedCycleLossPct: toPct(speedCycleLossSec),
        scrapDefectLossPct: toPct(scrapDefectLossSec),
        fullyProductivePct: toPct(fullyProductiveTimeSec),
      },
    },
  };
}
