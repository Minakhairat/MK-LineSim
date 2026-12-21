import { FactoryEconomicsConfig, ProjectData, SimulationResult } from '../types/project';

export const DEFAULT_FACTORY_ECONOMICS: FactoryEconomicsConfig = {
  currency: 'USD',
  sellingPricePerUnit: 85,
  rawMaterialCostPerUnit: 42,
  scrapCostPerUnit: 6,
  reworkCostPerCycle: 8,
  workerHourlyWage: 12,
  machineHourlyOperatingCost: 15,
  fixedOverheadPerShift: 650,
  shiftsPerDay: 2,
  workingDaysPerYear: 260,
  annualDiscountRatePct: 10,
};

export function resolveFactoryEconomics(
  project: ProjectData,
  override?: Partial<FactoryEconomicsConfig>
): FactoryEconomicsConfig {
  const base = project.economics || DEFAULT_FACTORY_ECONOMICS;
  return {
    currency: override?.currency ?? base.currency ?? 'USD',
    sellingPricePerUnit: Math.max(0, Number(override?.sellingPricePerUnit ?? base.sellingPricePerUnit ?? 85)),
    rawMaterialCostPerUnit: Math.max(0, Number(override?.rawMaterialCostPerUnit ?? base.rawMaterialCostPerUnit ?? 42)),
    scrapCostPerUnit: Math.max(0, Number(override?.scrapCostPerUnit ?? base.scrapCostPerUnit ?? 6)),
    reworkCostPerCycle: Math.max(0, Number(override?.reworkCostPerCycle ?? base.reworkCostPerCycle ?? 8)),
    workerHourlyWage: Math.max(0, Number(override?.workerHourlyWage ?? base.workerHourlyWage ?? 12)),
    machineHourlyOperatingCost: Math.max(
      0,
      Number(override?.machineHourlyOperatingCost ?? base.machineHourlyOperatingCost ?? 15)
    ),
    fixedOverheadPerShift: Math.max(0, Number(override?.fixedOverheadPerShift ?? base.fixedOverheadPerShift ?? 650)),
    shiftsPerDay: Math.max(1, Math.min(4, Math.round(Number(override?.shiftsPerDay ?? base.shiftsPerDay ?? 2)))),
    workingDaysPerYear: Math.max(
      1,
      Math.min(366, Math.round(Number(override?.workingDaysPerYear ?? base.workingDaysPerYear ?? 260)))
    ),
    annualDiscountRatePct: Math.max(
      0,
      Math.min(60, Number(override?.annualDiscountRatePct ?? base.annualDiscountRatePct ?? 10))
    ),
  };
}

export interface ShiftEconomicsReport {
  config: FactoryEconomicsConfig;
  goodUnits: number;
  scrappedUnits: number;
  reworkCycles: number;
  workerCount: number;
  activeMachineCount: number;
  shiftHours: number;
  shiftsPerYear: number;

  // Per-shift cost breakdown
  rawMaterialTotalCost: number;
  directLaborCost: number;
  machineOperatingCost: number;
  fixedOverheadCost: number;
  scrapDisposalCost: number;
  reworkTotalCost: number;
  totalShiftCost: number;

  // Per-good-unit cost breakdown
  unitProductionCost: number;
  unitMaterialCost: number;
  unitLaborCost: number;
  unitMachineCost: number;
  unitOverheadCost: number;
  unitQualityLossCost: number;

  // Revenue & profitability
  shiftRevenue: number;
  shiftNetProfit: number;
  grossMarginPct: number;
  contributionMarginPerUnit: number;
  breakEvenUnitsPerShift: number;

  // Hidden factory losses (Executive Lean / TOC metrics)
  /** Cost of Poor Quality = lost material on scrap + scrap disposal + rework cost */
  copqPerShift: number;
  copqAnnual: number;
  /** TOC lost contribution margin due to unplanned equipment downtime */
  downtimeOpportunityLossPerShift: number;
  downtimeOpportunityLossAnnual: number;

  // Annualized figures
  annualGoodUnits: number;
  annualRevenue: number;
  annualOperatingCost: number;
  annualNetProfit: number;
}

export type InvestmentGrade = 'strong_buy' | 'viable' | 'marginal' | 'negative_roi';

export interface InvestmentRoiComparison {
  scenarioName: string;
  capexCost: number;
  baselineAnnualProfit: number;
  scenarioAnnualProfit: number;
  incrementalAnnualProfit: number;
  baselineUnitCost: number;
  scenarioUnitCost: number;
  unitCostSavings: number;
  paybackMonths: number | null; // null if incrementalAnnualProfit <= 0
  roi1YearPct: number | null;
  roi3YearPct: number | null;
  npv3Year: number;
  grade: InvestmentGrade;
}

/**
 * Evaluates full manufacturing economics (Unit Cost, Margin, COPQ, Downtime Opportunity Loss,
 * Break-Even Volume, and Annual Profit) from a completed DES simulation result.
 */
export function computeShiftEconomics(
  project: ProjectData,
  result: SimulationResult,
  override?: Partial<FactoryEconomicsConfig>,
  workerCountOverride?: number
): ShiftEconomicsReport {
  const cfg = resolveFactoryEconomics(project, override);
  const k = result.kpis;
  const goodUnits = Math.max(0, k.goodUnits || 0);
  const scrappedUnits = Math.max(0, k.defectiveUnits || 0);
  const totalProduced = Math.max(goodUnits + scrappedUnits, k.actualProduction || 0);
  const reworkCycles = Math.max(0, k.reworkCycles ?? k.reworkUnits ?? 0);

  const workerCount =
    workerCountOverride !== undefined && Number.isFinite(workerCountOverride)
      ? Math.max(0, Math.round(workerCountOverride))
      : project.workers.length;
  const activeMachineCount = project.layoutObjects.filter(
    (o) => o.rendering.visible && (o.kind === 'machine' || o.kind === 'workstation' || o.kind === 'conveyor')
  ).length;

  const shiftHours = Math.max(0.01, (result.simTimeSec || project.simulationConfig.durationSec || 28800) / 3600);
  const operatingHours = Math.max(
    0,
    (k.operatingTimeSec ?? k.scheduledProductionTimeSec ?? result.simTimeSec ?? 28800) / 3600
  );
  const shiftsPerYear = cfg.shiftsPerDay * cfg.workingDaysPerYear;

  const rawMaterialTotalCost = totalProduced * cfg.rawMaterialCostPerUnit;
  const directLaborCost = workerCount * shiftHours * cfg.workerHourlyWage;
  const machineOperatingCost = activeMachineCount * operatingHours * cfg.machineHourlyOperatingCost;
  const fixedOverheadCost = cfg.fixedOverheadPerShift;
  const scrapDisposalCost = scrappedUnits * cfg.scrapCostPerUnit;
  const reworkTotalCost = reworkCycles * cfg.reworkCostPerCycle;

  const totalShiftCost =
    rawMaterialTotalCost +
    directLaborCost +
    machineOperatingCost +
    fixedOverheadCost +
    scrapDisposalCost +
    reworkTotalCost;

  const shiftRevenue = goodUnits * cfg.sellingPricePerUnit;
  const shiftNetProfit = shiftRevenue - totalShiftCost;
  const grossMarginPct = shiftRevenue > 1e-6 ? (shiftNetProfit / shiftRevenue) * 100 : 0;

  const copqPerShift =
    scrappedUnits * (cfg.rawMaterialCostPerUnit + cfg.scrapCostPerUnit) + reworkTotalCost;

  const contributionMarginPerUnit = cfg.sellingPricePerUnit - cfg.rawMaterialCostPerUnit;
  const fixedShiftCosts = directLaborCost + machineOperatingCost + fixedOverheadCost;
  const breakEvenUnitsPerShift =
    contributionMarginPerUnit > 1e-6 ? Math.ceil(fixedShiftCosts / contributionMarginPerUnit) : 0;

  // TOC Financial Cost of Unplanned Downtime = lost bottleneck units * positive contribution margin
  const unplannedDownHours = Math.max(0, (k.unplannedDowntimeSec ?? 0) / 3600);
  const bnRatePerHr =
    k.theoreticalBottleneckCycleSec && k.theoreticalBottleneckCycleSec > 1e-6
      ? 3600 / k.theoreticalBottleneckCycleSec
      : k.hourlyOutput || 0;
  const lostUnitsFromDowntime = unplannedDownHours * bnRatePerHr;
  const downtimeOpportunityLossPerShift =
    lostUnitsFromDowntime * Math.max(0, contributionMarginPerUnit);

  const safeGood = goodUnits > 0 ? goodUnits : 0;
  const unitProductionCost = safeGood > 0 ? totalShiftCost / safeGood : 0;
  const unitMaterialCost = safeGood > 0 ? (goodUnits * cfg.rawMaterialCostPerUnit) / safeGood : 0;
  const unitLaborCost = safeGood > 0 ? directLaborCost / safeGood : 0;
  const unitMachineCost = safeGood > 0 ? machineOperatingCost / safeGood : 0;
  const unitOverheadCost = safeGood > 0 ? fixedOverheadCost / safeGood : 0;
  const unitQualityLossCost = safeGood > 0 ? copqPerShift / safeGood : 0;

  return {
    config: cfg,
    goodUnits,
    scrappedUnits,
    reworkCycles,
    workerCount,
    activeMachineCount,
    shiftHours,
    shiftsPerYear,
    rawMaterialTotalCost,
    directLaborCost,
    machineOperatingCost,
    fixedOverheadCost,
    scrapDisposalCost,
    reworkTotalCost,
    totalShiftCost,
    unitProductionCost,
    unitMaterialCost,
    unitLaborCost,
    unitMachineCost,
    unitOverheadCost,
    unitQualityLossCost,
    shiftRevenue,
    shiftNetProfit,
    grossMarginPct,
    contributionMarginPerUnit,
    breakEvenUnitsPerShift,
    copqPerShift,
    copqAnnual: copqPerShift * shiftsPerYear,
    downtimeOpportunityLossPerShift,
    downtimeOpportunityLossAnnual: downtimeOpportunityLossPerShift * shiftsPerYear,
    annualGoodUnits: goodUnits * shiftsPerYear,
    annualRevenue: shiftRevenue * shiftsPerYear,
    annualOperatingCost: totalShiftCost * shiftsPerYear,
    annualNetProfit: shiftNetProfit * shiftsPerYear,
  };
}

/**
 * Evaluates CAPEX Payback Period, 1-Year / 3-Year ROI, and 3-Year Discounted NPV
 * comparing a candidate scenario against the baseline plant economics.
 */
export function compareInvestmentScenario(
  scenarioName: string,
  baseline: ShiftEconomicsReport,
  candidate: ShiftEconomicsReport,
  capexCostInput: number
): InvestmentRoiComparison {
  const capexCost = Math.max(0, Number.isFinite(capexCostInput) ? capexCostInput : 0);
  const incrementalAnnualProfit = candidate.annualNetProfit - baseline.annualNetProfit;
  const unitCostSavings = baseline.unitProductionCost - candidate.unitProductionCost;

  const r = Math.max(0, baseline.config.annualDiscountRatePct) / 100;
  const pvFactor3Yr =
    1 / Math.pow(1 + r, 1) + 1 / Math.pow(1 + r, 2) + 1 / Math.pow(1 + r, 3);
  const npv3Year = incrementalAnnualProfit * pvFactor3Yr - capexCost;

  let paybackMonths: number | null = null;
  let roi1YearPct: number | null = null;
  let roi3YearPct: number | null = null;

  if (capexCost <= 1e-6) {
    paybackMonths = incrementalAnnualProfit > 0 ? 0 : null;
  } else {
    if (incrementalAnnualProfit > 1e-6) {
      paybackMonths = (capexCost / incrementalAnnualProfit) * 12;
    }
    roi1YearPct = ((incrementalAnnualProfit - capexCost) / capexCost) * 100;
    roi3YearPct = ((incrementalAnnualProfit * 3 - capexCost) / capexCost) * 100;
  }

  let grade: InvestmentGrade;
  if (incrementalAnnualProfit <= 0 || npv3Year < 0) {
    grade = 'negative_roi';
  } else if (capexCost <= 1e-6 || (paybackMonths !== null && paybackMonths <= 12)) {
    grade = 'strong_buy';
  } else if (paybackMonths !== null && paybackMonths <= 24) {
    grade = 'viable';
  } else {
    grade = 'marginal';
  }

  return {
    scenarioName,
    capexCost,
    baselineAnnualProfit: baseline.annualNetProfit,
    scenarioAnnualProfit: candidate.annualNetProfit,
    incrementalAnnualProfit,
    baselineUnitCost: baseline.unitProductionCost,
    scenarioUnitCost: candidate.unitProductionCost,
    unitCostSavings,
    paybackMonths,
    roi1YearPct,
    roi3YearPct,
    npv3Year,
    grade,
  };
}

export function formatCurrency(amount: number, currency: FactoryEconomicsConfig['currency']): string {
  const symbolMap: Record<FactoryEconomicsConfig['currency'], string> = {
    USD: '$',
    EUR: '€',
    EGP: 'EGP ',
    SAR: 'SAR ',
  };
  const sym = symbolMap[currency] || '$';
  const abs = Math.abs(amount);
  const formatted =
    abs >= 1_000_000
      ? `${(abs / 1_000_000).toFixed(2)}M`
      : abs >= 10_000
      ? `${Math.round(abs).toLocaleString()}`
      : abs.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return `${amount < 0 ? '-' : ''}${sym}${formatted}`;
}
