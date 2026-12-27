import {
  ArrivalDistribution,
  ProcessingTimeDistribution,
  ProjectData,
  SimulationResult,
} from '../types/project';
import { DiscreteEventSimulationEngine } from '../simulation/desEngine';
import { computeEmpiricalStats, EmpiricalStatsSummary } from '../simulation/failureModels';

export interface MonteCarloMetricSummary extends EmpiricalStatsSummary {
  p10: number;
  p50: number;
  p90: number;
  ci95RelativeHalfWidthPct: number;
}

export interface BottleneckFrequencyItem {
  stageId: string;
  stageName: string;
  count: number;
  pct: number;
}

export interface MonteCarloReplicationSample {
  replicationIndex: number;
  seed: number;
  goodUnits: number;
  defectiveUnits: number;
  hourlyOutput: number;
  oeePct: number;
  availabilityPct: number;
  avgLeadTimeSec: number;
  avgWip: number;
  bottleneckStageId?: string;
  bottleneckStageName?: string;
  stalled: boolean;
}

export interface MonteCarloOptions {
  replications?: number;
  baseSeed?: number;
  slaTargetUnits?: number;
  overrideEnableBreakdowns?: boolean;
  overrideProcessDist?: ProcessingTimeDistribution;
  overrideProcessCv?: number;
  overrideArrivalDist?: ArrivalDistribution;
  overrideArrivalCv?: number;
  onProgress?: (completed: number, total: number) => void;
  shouldCancel?: () => boolean;
}

export interface MonteCarloReport {
  ranAt: string;
  replications: number;
  baseSeed: number;
  slaTargetUnits: number;
  slaAttainmentProbabilityPct: number;
  stalledRunCount: number;
  stalledRunPct: number;
  precisionAdequate: boolean;
  recommendedReplicationsFor2PctCi: number;
  goodUnits: MonteCarloMetricSummary;
  defectiveUnits: MonteCarloMetricSummary;
  hourlyOutput: MonteCarloMetricSummary;
  oeePct: MonteCarloMetricSummary;
  availabilityPct: MonteCarloMetricSummary;
  avgLeadTimeSec: MonteCarloMetricSummary;
  avgWip: MonteCarloMetricSummary;
  bottleneckFrequency: BottleneckFrequencyItem[];
  samples: MonteCarloReplicationSample[];
  executionMs: number;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * Math.max(0, Math.min(1, q));
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[Math.min(sorted.length - 1, base + 1)];
  return sorted[base] + rest * (next - sorted[base]);
}

function summarizeMetric(values: number[]): MonteCarloMetricSummary {
  const base = computeEmpiricalStats(values);
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  const ci95RelativeHalfWidthPct =
    Math.abs(base.mean) > 1e-6 ? (base.ci95HalfWidth / Math.abs(base.mean)) * 100 : 0;
  return {
    ...base,
    p10: quantile(sorted, 0.1),
    p50: quantile(sorted, 0.5),
    p90: quantile(sorted, 0.9),
    ci95RelativeHalfWidthPct,
  };
}

function prepareReplicationProject(
  project: ProjectData,
  seed: number,
  options: MonteCarloOptions
): ProjectData {
  const clone = structuredClone(project);
  clone.simulationConfig.randomSeed = seed;
  if (options.overrideEnableBreakdowns !== undefined) {
    clone.simulationConfig.enableBreakdowns = options.overrideEnableBreakdowns;
  }
  if (options.overrideProcessDist !== undefined) {
    clone.simulationConfig.processingTimeDistribution = options.overrideProcessDist;
  }
  if (options.overrideProcessCv !== undefined) {
    clone.simulationConfig.processingTimeCv = options.overrideProcessCv;
  }
  if (options.overrideArrivalDist !== undefined) {
    clone.simulationConfig.arrivalDistribution = options.overrideArrivalDist;
  }
  if (options.overrideArrivalCv !== undefined) {
    clone.simulationConfig.arrivalCv = options.overrideArrivalCv;
  }
  return clone;
}

function buildReportFromSamples(
  samples: MonteCarloReplicationSample[],
  baseSeed: number,
  slaTargetUnits: number,
  executionMs: number
): MonteCarloReport {
  const n = samples.length;
  const goodUnits = summarizeMetric(samples.map((s) => s.goodUnits));
  const defectiveUnits = summarizeMetric(samples.map((s) => s.defectiveUnits));
  const hourlyOutput = summarizeMetric(samples.map((s) => s.hourlyOutput));
  const oeePct = summarizeMetric(samples.map((s) => s.oeePct));
  const availabilityPct = summarizeMetric(samples.map((s) => s.availabilityPct));
  const avgLeadTimeSec = summarizeMetric(samples.map((s) => s.avgLeadTimeSec));
  const avgWip = summarizeMetric(samples.map((s) => s.avgWip));

  const slaMet = samples.filter((s) => s.goodUnits >= slaTargetUnits).length;
  const slaAttainmentProbabilityPct = n > 0 ? (slaMet / n) * 100 : 0;
  const stalledRunCount = samples.filter((s) => s.stalled).length;
  const stalledRunPct = n > 0 ? (stalledRunCount / n) * 100 : 0;

  const bnCounts = new Map<string, { stageId: string; stageName: string; count: number }>();
  for (const s of samples) {
    if (!s.bottleneckStageId || s.stalled) continue;
    const prev = bnCounts.get(s.bottleneckStageId);
    if (prev) {
      prev.count += 1;
    } else {
      bnCounts.set(s.bottleneckStageId, {
        stageId: s.bottleneckStageId,
        stageName: s.bottleneckStageName || s.bottleneckStageId,
        count: 1,
      });
    }
  }
  const nonStalled = Math.max(1, n - stalledRunCount);
  const bottleneckFrequency: BottleneckFrequencyItem[] = Array.from(bnCounts.values())
    .map((item) => ({ ...item, pct: (item.count / nonStalled) * 100 }))
    .sort((a, b) => b.count - a.count);

  // Law & Kelton sequential precision estimate for <= 2% relative CI half-width
  const targetHalfWidth = Math.max(1e-6, Math.abs(goodUnits.mean) * 0.02);
  const recommendedReplicationsFor2PctCi =
    goodUnits.stdDev > 1e-6 && goodUnits.mean > 1e-6
      ? Math.max(n, Math.min(500, Math.ceil(Math.pow((1.96 * goodUnits.stdDev) / targetHalfWidth, 2))))
      : n;

  return {
    ranAt: new Date().toISOString(),
    replications: n,
    baseSeed,
    slaTargetUnits,
    slaAttainmentProbabilityPct,
    stalledRunCount,
    stalledRunPct,
    precisionAdequate: goodUnits.ci95RelativeHalfWidthPct <= 2.5,
    recommendedReplicationsFor2PctCi,
    goodUnits,
    defectiveUnits,
    hourlyOutput,
    oeePct,
    availabilityPct,
    avgLeadTimeSec,
    avgWip,
    bottleneckFrequency,
    samples,
    executionMs,
  };
}

function resolveDefaultSlaTarget(project: ProjectData, firstResult?: SimulationResult): number {
  if (project.simulationConfig.maxPlannedUnits > 0) {
    return project.simulationConfig.maxPlannedUnits;
  }
  const prodTargets = project.products.reduce(
    (s, p) => s + (Number.isFinite(p.targetQuantity) && p.targetQuantity > 0 ? p.targetQuantity : 0),
    0
  );
  if (prodTargets > 0) return prodTargets;
  return firstResult?.kpis.totalPlannedProduction || 1;
}

function runSingleSample(
  project: ProjectData,
  repIdx: number,
  seed: number,
  options: MonteCarloOptions
): { sample: MonteCarloReplicationSample; result: SimulationResult } {
  const repProject = prepareReplicationProject(project, seed, options);
  const engine = new DiscreteEventSimulationEngine(repProject);
  const res = engine.runToCompletion();
  const k = res.kpis;
  const stalled = !!(res.stallWarnings && res.stallWarnings.length > 0);
  const sample: MonteCarloReplicationSample = {
    replicationIndex: repIdx + 1,
    seed,
    goodUnits: k.goodUnits,
    defectiveUnits: k.defectiveUnits,
    hourlyOutput: k.hourlyOutput,
    oeePct: k.oeePct ?? 0,
    availabilityPct: k.availabilityPct ?? 0,
    avgLeadTimeSec: k.avgLeadTimeSec,
    avgWip: k.avgWip,
    bottleneckStageId: k.bottleneckStageId,
    bottleneckStageName: k.bottleneckStageName,
    stalled,
  };
  return { sample, result: res };
}

/**
 * Synchronous multi-replication Monte Carlo DES runner (ideal for unit tests & headless studies).
 */
export function runMonteCarloReplications(
  project: ProjectData,
  options: MonteCarloOptions = {}
): MonteCarloReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const replications = Math.max(2, Math.min(100, Math.round(options.replications ?? 20)));
  const baseSeed = Math.round(options.baseSeed ?? (project.simulationConfig.randomSeed || 4219));
  const samples: MonteCarloReplicationSample[] = [];
  let firstResult: SimulationResult | undefined;

  for (let i = 0; i < replications; i++) {
    if (options.shouldCancel?.()) break;
    const seed = baseSeed + i * 7919;
    const { sample, result } = runSingleSample(project, i, seed, options);
    if (!firstResult) firstResult = result;
    samples.push(sample);
    options.onProgress?.(i + 1, replications);
  }

  const slaTarget =
    options.slaTargetUnits !== undefined && Number.isFinite(options.slaTargetUnits) && options.slaTargetUnits > 0
      ? Math.round(options.slaTargetUnits)
      : resolveDefaultSlaTarget(project, firstResult);

  const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return buildReportFromSamples(samples, baseSeed, slaTarget, elapsed);
}

/**
 * Asynchronous event-loop-yielding multi-replication Monte Carlo runner for responsive browser UI.
 */
export async function runMonteCarloReplicationsAsync(
  project: ProjectData,
  options: MonteCarloOptions = {}
): Promise<MonteCarloReport> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const replications = Math.max(2, Math.min(100, Math.round(options.replications ?? 20)));
  const baseSeed = Math.round(options.baseSeed ?? (project.simulationConfig.randomSeed || 4219));
  const samples: MonteCarloReplicationSample[] = [];
  let firstResult: SimulationResult | undefined;

  for (let i = 0; i < replications; i++) {
    if (options.shouldCancel?.()) break;
    const seed = baseSeed + i * 7919;
    const { sample, result } = runSingleSample(project, i, seed, options);
    if (!firstResult) firstResult = result;
    samples.push(sample);
    options.onProgress?.(i + 1, replications);
    // Yield to browser paint/input loop between replications
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const slaTarget =
    options.slaTargetUnits !== undefined && Number.isFinite(options.slaTargetUnits) && options.slaTargetUnits > 0
      ? Math.round(options.slaTargetUnits)
      : resolveDefaultSlaTarget(project, firstResult);

  const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return buildReportFromSamples(samples, baseSeed, slaTarget, elapsed);
}

import type { ReplicatedStudySummary } from '../types/project';
import { buildRunProvenanceMetadata } from '../utils/appVersion';

export function buildReplicatedSummaryFromReport(report: MonteCarloReport): ReplicatedStudySummary {
  return {
    replications: report.replications,
    baseSeed: report.baseSeed,
    goodUnitsMean: report.goodUnits.mean,
    goodUnitsCi95HalfWidth: report.goodUnits.ci95HalfWidth,
    goodUnitsMin: report.goodUnits.min,
    goodUnitsMax: report.goodUnits.max,
    goodUnitsP10: report.goodUnits.p10,
    goodUnitsP50: report.goodUnits.p50,
    goodUnitsP90: report.goodUnits.p90,
    oeeMean: report.oeePct.mean,
    oeeCi95HalfWidth: report.oeePct.ci95HalfWidth,
    throughputMean: report.hourlyOutput.mean,
    throughputCi95HalfWidth: report.hourlyOutput.ci95HalfWidth,
    leadTimeMeanSec: report.avgLeadTimeSec.mean,
    leadTimeCi95HalfWidth: report.avgLeadTimeSec.ci95HalfWidth,
  };
}

/**
 * Package 7 (Item 11): Computes a replicated multi-seed study summary (mean ± 95% CI, P10/P50/P90)
 * using the project's configured randomSeed as baseSeed so client headlines never expose a lone realisation.
 */
export function computeReplicatedStudySummary(
  project: ProjectData,
  options: { replications?: number; onProgress?: (done: number, total: number) => void; shouldCancel?: () => boolean } = {}
): ReplicatedStudySummary {
  const defaultReps =
    project.layoutObjects.length > 100 || project.simulationConfig.durationSec > 86400 ? 5 : 20;
  const replications = Math.max(2, Math.min(100, Math.round(options.replications ?? defaultReps)));
  const report = runMonteCarloReplications(project, {
    replications,
    baseSeed: project.simulationConfig.randomSeed || 4219,
    onProgress: options.onProgress,
    shouldCancel: options.shouldCancel,
  });
  return buildReplicatedSummaryFromReport(report);
}

/**
 * Runs a complete replicated study: produces the primary seeded SimulationResult stamped with
 * replicatedSummary (N replications + 95% CI) and full provenanceRecord (seed, version, hash, operator).
 */
export function runReplicatedStudy(
  project: ProjectData,
  replications = 20
): SimulationResult {
  const engine = new DiscreteEventSimulationEngine(project);
  const result = engine.runToCompletion();
  result.replicatedSummary = computeReplicatedStudySummary(project, { replications });
  result.provenanceRecord = buildRunProvenanceMetadata(project, result);
  return result;
}

