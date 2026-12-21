import {
  FailureDistributionType,
  LayoutObject,
  PlannedMaintenanceWindow,
  RepairDistributionType,
  SimulationConfig,
} from '../types/project';

export interface FailureModelParams {
  enabled: boolean;
  failureModel: FailureDistributionType;
  repairModel: RepairDistributionType;
  mtbfSec: number;
  /** Arithmetic mean time to repair in seconds */
  mttrSec: number;
  /** Arithmetic standard deviation of repair duration in seconds (for lognormal) */
  mttrStdDevSec: number;
  weibullShape: number;
  weibullScaleSec: number;
  availability: number;
}

/**
 * Deterministic Mulberry32 PRNG for reproducible reliability & DES sampling.
 */
export function createSeededRng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Lanczos approximation for Gamma(z), z > 0.
 * Used to convert target MTBF into Weibull scale parameter lambda = MTBF / Gamma(1 + 1/k).
 */
export function gammaFn(z: number): number {
  const p = [
    676.5203681218851,
    -1259.1392167224028,
    771.3234287776531,
    -176.6150291621406,
    12.507343278686905,
    -0.13857109526572012,
    9.984369578019572e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.PI / (Math.sin(Math.PI * z) * gammaFn(1 - z));
  }
  const zm1 = z - 1;
  let x = 0.9999999999998099;
  for (let i = 0; i < p.length; i++) {
    x += p[i] / (zm1 + i + 1);
  }
  const t = zm1 + p.length - 0.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, zm1 + 0.5) * Math.exp(-t) * x;
}

/**
 * Converts arithmetic mean M > 0 and arithmetic standard deviation S >= 0
 * into log-space parameters (mu, sigma) via exact Method of Moments:
 *   sigma^2 = ln(1 + (S / M)^2)
 *   mu      = ln(M) - 0.5 * sigma^2
 */
export function lognormalParamsFromArithmeticMoments(
  meanSec: number,
  stdDevSec: number
): { mu: number; sigma: number } {
  const mean = Math.max(0.1, meanSec);
  const sd = Math.max(0, stdDevSec);
  const cvSq = (sd / mean) * (sd / mean);
  const sigmaSq = Math.log(1 + cvSq);
  const sigma = Math.sqrt(sigmaSq);
  const mu = Math.log(mean) - 0.5 * sigmaSq;
  return { mu, sigma };
}

/**
 * Resolves failure & repair distribution parameters from equipment operational properties
 * and simulation configuration.
 */
export function resolveObjectFailureParams(
  obj: LayoutObject,
  config: SimulationConfig
): FailureModelParams {
  const failureModel: FailureDistributionType = obj.operations.failureModel ?? 'exponential';
  const repairModel: RepairDistributionType = obj.operations.repairModel ?? 'exponential';
  const rawShape = Number(obj.operations.weibullShape ?? 1.5);
  const weibullShape = Number.isFinite(rawShape) ? Math.max(0.2, rawShape) : 1.5;

  const rawAvail = Number(obj.operations.availability ?? 1);
  const avail = Number.isFinite(rawAvail) ? Math.min(1, Math.max(0, rawAvail)) : 1;
  const rawMtbfVal = Number(obj.operations.mtbfSec || 0);
  const rawMttrVal = Number(obj.operations.mttrSec || 0);
  const rawScaleVal = Number(obj.operations.weibullScaleSec || 0);
  const isConveyorWithExplicitFailure =
    obj.kind === 'conveyor' && ((rawMtbfVal > 0 && rawMttrVal > 0) || avail <= 0);

  if (
    !config.enableBreakdowns ||
    (obj.kind !== 'machine' && obj.kind !== 'workstation' && !isConveyorWithExplicitFailure)
  ) {
    return {
      enabled: false,
      failureModel,
      repairModel,
      mtbfSec: 0,
      mttrSec: 0,
      mttrStdDevSec: 0,
      weibullShape,
      weibullScaleSec: 0,
      availability: 1,
    };
  }
  const rawMtbf = Number.isFinite(rawMtbfVal) ? Math.max(0, rawMtbfVal) : 0;
  const rawMttr = Number.isFinite(rawMttrVal) ? Math.max(0, rawMttrVal) : 0;
  const rawScale = Number.isFinite(rawScaleVal) ? Math.max(0, rawScaleVal) : 0;

  let mtbfSec = 0;
  let mttrSec = 0;

  if (rawMtbf > 0 && rawMttr > 0) {
    mtbfSec = rawMtbf;
    mttrSec = rawMttr;
  } else if (failureModel === 'weibull' && rawScale > 0 && rawMttr > 0) {
    mttrSec = rawMttr;
    mtbfSec = rawScale * gammaFn(1 + 1 / weibullShape);
  } else if (avail <= 0) {
    return {
      enabled: true,
      failureModel,
      repairModel,
      mtbfSec: 0,
      mttrSec: Infinity,
      mttrStdDevSec: 0,
      weibullShape,
      weibullScaleSec: 0,
      availability: 0,
    };
  } else if (avail < 0.9999) {
    if (rawMtbf > 0) {
      mtbfSec = rawMtbf;
      mttrSec = Math.max(0.1, (rawMtbf * (1 - avail)) / avail);
    } else if (rawMttr > 0) {
      mttrSec = rawMttr;
      mtbfSec = Math.max(1, (rawMttr * avail) / (1 - avail));
    } else {
      const proc = Number(obj.operations.processingTimeSec);
      const baseProc = Number.isFinite(proc) && proc > 0 ? proc : 30;
      mttrSec = Math.max(10, baseProc * 3);
      mtbfSec = Math.max(1, (mttrSec * avail) / (1 - avail));
    }
  } else {
    return {
      enabled: false,
      failureModel,
      repairModel,
      mtbfSec: 0,
      mttrSec: 0,
      mttrStdDevSec: 0,
      weibullShape,
      weibullScaleSec: 0,
      availability: 1,
    };
  }

  const inherentAvailability = mtbfSec + mttrSec > 0 ? mtbfSec / (mtbfSec + mttrSec) : 1;
  const weibullScaleSec =
    rawScale > 0 ? rawScale : mtbfSec / Math.max(1e-6, gammaFn(1 + 1 / weibullShape));
  const rawStdDev = obj.operations.mttrStdDevSec;
  const mttrStdDevSec =
    rawStdDev !== undefined && Number.isFinite(Number(rawStdDev)) && Number(rawStdDev) >= 0
      ? Number(rawStdDev)
      : 0.5 * mttrSec; // Default CV = 0.5 for repair times when stdDev not explicitly provided

  return {
    enabled: true,
    failureModel,
    repairModel,
    mtbfSec,
    mttrSec,
    mttrStdDevSec,
    weibullShape,
    weibullScaleSec,
    availability: inherentAvailability,
  };
}

/**
 * Samples time-to-failure using configured failure distribution (fixed, exponential, or Weibull).
 */
export function sampleTimeToFailureSec(
  params: FailureModelParams,
  rng: () => number
): number {
  if (!params.enabled) return Infinity;
  if (params.availability <= 0) return 0;
  if (params.mtbfSec <= 0) return Infinity;
  if (params.failureModel === 'fixed') {
    return Math.max(0.1, params.mtbfSec);
  }
  const u = Math.max(1e-7, Math.min(0.9999999, 1 - rng()));
  if (params.failureModel === 'weibull') {
    const k = Math.max(0.2, params.weibullShape);
    const lambda = Math.max(0.1, params.weibullScaleSec || params.mtbfSec);
    return Math.max(0.1, lambda * Math.pow(-Math.log(u), 1 / k));
  }
  return Math.max(0.1, -params.mtbfSec * Math.log(u));
}

/**
 * Samples repair duration using configured repair distribution:
 * - fixed: deterministic mttrSec
 * - triangular: symmetric [0.5*M, 1.5*M] with mode M
 * - lognormal: arithmetic mean M = mttrSec and arithmetic std dev S = mttrStdDevSec via Box-Muller
 * - exponential: memoryless rate 1/M
 */
export function sampleRepairDurationSec(
  params: FailureModelParams,
  rng: () => number
): number {
  if (!params.enabled) return 0;
  if (params.availability <= 0 || !Number.isFinite(params.mttrSec)) return Infinity;
  if (params.mttrSec <= 0) return 0;
  if (params.repairModel === 'fixed') {
    return Math.max(0.1, params.mttrSec);
  }
  if (params.repairModel === 'triangular') {
    const a = 0.5 * params.mttrSec;
    const b = 1.5 * params.mttrSec;
    const u = Math.max(1e-7, Math.min(0.9999999, rng()));
    if (u < 0.5) {
      return a + Math.sqrt(u * (b - a) * (params.mttrSec - a));
    }
    return b - Math.sqrt((1 - u) * (b - a) * (b - params.mttrSec));
  }
  if (params.repairModel === 'lognormal') {
    const { mu, sigma } = lognormalParamsFromArithmeticMoments(
      params.mttrSec,
      params.mttrStdDevSec
    );
    if (sigma <= 1e-9) {
      return Math.max(0.1, params.mttrSec);
    }
    const u1 = Math.max(1e-7, Math.min(0.9999999, rng()));
    const u2 = Math.max(1e-7, Math.min(0.9999999, rng()));
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.max(0.1, Math.exp(mu + sigma * z));
  }
  const u = Math.max(1e-7, Math.min(0.9999999, 1 - rng()));
  return Math.max(0.1, -params.mttrSec * Math.log(u));
}

/**
 * Samples a stochastic processing/cycle duration around meanSec with coefficient of variation cv >= 0.
 * When distribution is 'fixed' (default) or cv <= 0, returns meanSec exactly without consuming rng.
 */
export function sampleStochasticDurationSec(
  meanSec: number,
  distribution: 'fixed' | 'normal' | 'lognormal' | 'triangular' | 'uniform' | undefined,
  cv: number | undefined,
  rng: () => number
): number {
  if (!Number.isFinite(meanSec) || meanSec <= 0) return Math.max(0, meanSec || 0);
  const dist = distribution ?? 'fixed';
  const safeCv = typeof cv === 'number' && Number.isFinite(cv) ? Math.max(0, Math.min(2, cv)) : 0;
  if (dist === 'fixed' || safeCv <= 1e-9) {
    return meanSec;
  }
  const minFloor = Math.max(0.05, meanSec * 0.1);
  if (dist === 'uniform') {
    // Half-width a = sqrt(3) * sd yields exact variance = sd^2 (clamped to <= 0.9 * mean)
    const halfWidth = Math.min(meanSec * 0.9, Math.sqrt(3) * safeCv * meanSec);
    const u = rng();
    return Math.max(minFloor, meanSec - halfWidth + 2 * halfWidth * u);
  }
  if (dist === 'triangular') {
    // Symmetric triangular [mean - h, mean + h] has variance = h^2 / 6 => h = sqrt(6) * sd
    const halfWidth = Math.min(meanSec * 0.9, Math.sqrt(6) * safeCv * meanSec);
    const a = meanSec - halfWidth;
    const b = meanSec + halfWidth;
    const u = Math.max(1e-7, Math.min(0.9999999, rng()));
    const val =
      u < 0.5
        ? a + Math.sqrt(u * (b - a) * (meanSec - a))
        : b - Math.sqrt((1 - u) * (b - a) * (b - meanSec));
    return Math.max(minFloor, val);
  }
  if (dist === 'lognormal') {
    const { mu, sigma } = lognormalParamsFromArithmeticMoments(meanSec, safeCv * meanSec);
    if (sigma <= 1e-9) return meanSec;
    const u1 = Math.max(1e-7, Math.min(0.9999999, rng()));
    const u2 = Math.max(1e-7, Math.min(0.9999999, rng()));
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.max(minFloor, Math.exp(mu + sigma * z));
  }
  // 'normal' via Box-Muller truncated at minFloor
  const u1 = Math.max(1e-7, Math.min(0.9999999, rng()));
  const u2 = Math.max(1e-7, Math.min(0.9999999, rng()));
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.max(minFloor, meanSec + z * safeCv * meanSec);
}

/**
 * Samples an inter-arrival interval around meanIntervalSec.
 * Returns meanIntervalSec untouched without consuming rng when distribution is 'fixed' (default).
 */
export function sampleArrivalIntervalSec(
  meanIntervalSec: number,
  distribution: 'fixed' | 'exponential' | 'normal' | undefined,
  cv: number | undefined,
  rng: () => number
): number {
  const mean = Math.max(0.001, Number.isFinite(meanIntervalSec) ? meanIntervalSec : 0.001);
  const dist = distribution ?? 'fixed';
  if (dist === 'fixed') return mean;
  if (dist === 'exponential') {
    const u = Math.max(1e-7, Math.min(0.9999999, 1 - rng()));
    return Math.max(0.001, -mean * Math.log(u));
  }
  return sampleStochasticDurationSec(mean, 'normal', cv, rng);
}

/**
 * Collects all planned maintenance windows applicable to an object.
 */
export function getObjectPlannedMaintenanceWindows(
  obj: LayoutObject,
  config: SimulationConfig
): PlannedMaintenanceWindow[] {
  return [
    ...(config.maintenanceWindows || []).filter((w) => !w.objectId || w.objectId === obj.id),
    ...(obj.operations.plannedMaintenance || []),
  ];
}

/**
 * Inherent Availability: A_i = MTBF / (MTBF + MTTR) in [0, 1].
 */
export function computeInherentAvailability(mtbfSec: number, mttrSec: number): number {
  if (!Number.isFinite(mttrSec)) return 0;
  const mtbf = Number.isFinite(mtbfSec) ? Math.max(0, mtbfSec) : 0;
  const mttr = Math.max(0, mttrSec);
  if (mtbf <= 0 && mttr > 0) return 0;
  if (mttr <= 0) return mtbf > 0 ? 1 : 0;
  return mtbf / (mtbf + mttr);
}

/**
 * Operational Availability: A_o = Operating Time / Scheduled Production Time in [0, 1].
 */
export function computeOperationalAvailability(
  operatingTimeSec: number,
  scheduledProductionTimeSec: number
): number {
  if (!Number.isFinite(scheduledProductionTimeSec) || scheduledProductionTimeSec <= 1e-6) {
    return 0;
  }
  const ot = Number.isFinite(operatingTimeSec) ? Math.max(0, operatingTimeSec) : 0;
  return Math.min(1, ot / scheduledProductionTimeSec);
}

export interface EmpiricalStatsSummary {
  n: number;
  mean: number;
  stdDev: number;
  stdErr: number;
  ci95HalfWidth: number;
  ci95Lower: number;
  ci95Upper: number;
  min: number;
  max: number;
}

/**
 * Two-sided 95% Student's t critical value lookup / normal asymptote for Monte Carlo CIs.
 */
function tCritical95(df: number): number {
  const table: Record<number, number> = {
    1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571,
    6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228,
    11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145, 15: 2.131,
    16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093, 20: 2.086,
    21: 2.080, 22: 2.074, 23: 2.069, 24: 2.064, 25: 2.060,
    26: 2.056, 27: 2.052, 28: 2.048, 29: 2.045, 30: 2.042,
  };
  if (df <= 30) return table[Math.max(1, Math.round(df))];
  if (df <= 40) return 2.021;
  if (df <= 60) return 2.0;
  if (df <= 120) return 1.98;
  return 1.959964;
}

/**
 * Computes sample mean, unbiased sample standard deviation, standard error, and 95% CI.
 */
export function computeEmpiricalStats(rawSamples: number[]): EmpiricalStatsSummary {
  const samples = rawSamples.filter((x) => Number.isFinite(x));
  const n = samples.length;
  if (n === 0) {
    return {
      n: 0,
      mean: 0,
      stdDev: 0,
      stdErr: 0,
      ci95HalfWidth: 0,
      ci95Lower: 0,
      ci95Upper: 0,
      min: 0,
      max: 0,
    };
  }
  const mean = samples.reduce((s, x) => s + x, 0) / n;
  let min = samples[0];
  let max = samples[0];
  let sqDiff = 0;
  for (const x of samples) {
    if (x < min) min = x;
    if (x > max) max = x;
    const d = x - mean;
    sqDiff += d * d;
  }
  const stdDev = n > 1 ? Math.sqrt(sqDiff / (n - 1)) : 0;
  const stdErr = stdDev / Math.sqrt(n);
  const tCrit = n > 1 ? tCritical95(n - 1) : 0;
  const ci95HalfWidth = tCrit * stdErr;
  return {
    n,
    mean,
    stdDev,
    stdErr,
    ci95HalfWidth,
    ci95Lower: mean - ci95HalfWidth,
    ci95Upper: mean + ci95HalfWidth,
    min,
    max,
  };
}
