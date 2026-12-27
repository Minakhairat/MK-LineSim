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
  /** True when the project has no explicit economics block and DEFAULT_FACTORY_ECONOMICS was applied. */
  isDefaultEconomics: boolean;
  simulatedShiftCount: number;
  modelledScheduledHours: number;
  annualScheduledHours: number;
  annualizationBasisNoteEn: string;
  annualizationBasisNoteAr: string;
  calendarMismatchWarningEn?: string;
  calendarMismatchWarningAr?: string;
  goodUnits: number;
  scrappedUnits: number;
  reworkCycles: number;
  workerCount: number;
  activeMachineCount: number;
  shiftHours: number;
  shiftsPerYear: number;

  // Per-shift cost breakdown (normalized to 1 shift even on multi-shift runs)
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

  // Revenue & profitability (per single shift)
  shiftRevenue: number;
  shiftNetProfit: number;
  grossMarginPct: number;
  contributionMarginPerUnit: number;
  breakEvenUnitsPerShift: number;

  // Hidden factory losses (Executive Lean / TOC metrics)
  /** Cost of Poor Quality = lost material on scrap + scrap disposal + rework cost (per shift) */
  copqPerShift: number;
  copqAnnual: number;
  /** TOC lost contribution margin due to unplanned equipment downtime (per shift) */
  downtimeOpportunityLossPerShift: number;
  downtimeOpportunityLossAnnual: number;

  // Annualized figures (derived strictly from hourly production rate × annual scheduled hours)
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
 *
 * Annualized figures scale strictly from output/cost per modelled scheduled production hour
 * times scheduled production hours per year, so running 8h, 24h, 48h, or 168h produces
 * consistent annual profit (never inflating by run length!).
 */
export function computeShiftEconomics(
  project: ProjectData,
  result: SimulationResult,
  override?: Partial<FactoryEconomicsConfig>,
  workerCountOverride?: number
): ShiftEconomicsReport {
  const isDefaultEconomics = !project.economics && !override;
  const cfg = resolveFactoryEconomics(project, override);
  const k = result.kpis;
  const goodUnitsTotal = Math.max(0, k.goodUnits || 0);
  const scrappedUnitsTotal = Math.max(0, k.defectiveUnits || 0);
  const totalProducedRun = Math.max(goodUnitsTotal + scrappedUnitsTotal, k.actualProduction || 0);
  const reworkCyclesRun = Math.max(0, k.reworkCycles ?? k.reworkUnits ?? 0);

  const workerCount =
    workerCountOverride !== undefined && Number.isFinite(workerCountOverride)
      ? Math.max(0, Math.round(workerCountOverride))
      : project.workers.length;
  const activeMachineCount = project.layoutObjects.filter(
    (o) => o.rendering.visible && (o.kind === 'machine' || o.kind === 'workstation' || o.kind === 'conveyor')
  ).length;

  const runCalendarHours = Math.max(
    0.01,
    (k.observationWindowSec ?? k.calendarTimeSec ?? result.simTimeSec ?? project.simulationConfig.durationSec ?? 28800) /
      3600
  );
  const modelledScheduledHours = Math.max(
    0.01,
    (k.scheduledProductionTimeSec ?? k.operatingTimeSec ?? result.simTimeSec ?? 28800) / 3600
  );
  const runOperatingHours = Math.max(
    0,
    (k.operatingTimeSec ?? k.scheduledProductionTimeSec ?? result.simTimeSec ?? 28800) / 3600
  );

  // Determine exact count of simulated shifts covered by the run
  const calSummary = k.calendarSummary;
  const configuredShifts = project.simulationConfig.shifts || [];
  const modelledShiftsPerDay = Math.max(
    1,
    calSummary?.shiftsPerDay ??
      (configuredShifts.length > 0
        ? configuredShifts.filter((s) => s.startSec < 86400).length || configuredShifts.length
        : 1)
  );
  const simulatedShiftCount = Math.max(
    1,
    calSummary?.simulatedShiftCount ??
      k.simulatedShiftCount ??
      (configuredShifts.length > 0
        ? configuredShifts.filter(
            (s) => Math.min(result.simTimeSec || project.simulationConfig.durationSec, s.startSec + s.durationSec) > Math.max(0, s.startSec) + 1e-3
          ).length || 1
        : 1)
  );

  // Scheduled production hours per single shift (derived from the template shift calendar when available)
  let singleShiftScheduledHours = modelledScheduledHours / simulatedShiftCount;
  if (configuredShifts.length > 0) {
    const templateNetHoursSum = configuredShifts.reduce((acc, sh) => {
      const brkSec = (sh.breaks || []).reduce((bSum, b) => bSum + Math.max(0, b.durationSec), 0);
      return acc + Math.max(0.01, (Math.max(0, sh.durationSec) - brkSec) / 3600);
    }, 0);
    if (templateNetHoursSum > 0.01) {
      singleShiftScheduledHours = templateNetHoursSum / configuredShifts.length;
    }
  }

  const shiftHours = runCalendarHours / simulatedShiftCount;
  const shiftsPerYear = cfg.shiftsPerDay * cfg.workingDaysPerYear;
  const annualScheduledHours = singleShiftScheduledHours * shiftsPerYear;
  const annualizationFactor = annualScheduledHours / modelledScheduledHours;

  // Run-total costs & revenues over the observed simulation window
  const runRawMaterialCost = totalProducedRun * cfg.rawMaterialCostPerUnit;
  const runDirectLaborCost = workerCount * modelledScheduledHours * cfg.workerHourlyWage;
  const runMachineOperatingCost = activeMachineCount * runOperatingHours * cfg.machineHourlyOperatingCost;
  // Scale fixed shift overhead proportionally to modelled scheduled hours / single-shift scheduled hours
  const effectiveShiftEquivalents = modelledScheduledHours / Math.max(0.01, singleShiftScheduledHours);
  const runFixedOverheadCost = cfg.fixedOverheadPerShift * effectiveShiftEquivalents;
  const runScrapDisposalCost = scrappedUnitsTotal * cfg.scrapCostPerUnit;
  const runReworkTotalCost = reworkCyclesRun * cfg.reworkCostPerCycle;

  const runTotalCost =
    runRawMaterialCost +
    runDirectLaborCost +
    runMachineOperatingCost +
    runFixedOverheadCost +
    runScrapDisposalCost +
    runReworkTotalCost;

  const runRevenue = goodUnitsTotal * cfg.sellingPricePerUnit;
  const runNetProfit = runRevenue - runTotalCost;
  const grossMarginPct = runRevenue > 1e-6 ? (runNetProfit / runRevenue) * 100 : 0;

  const runCopq =
    scrappedUnitsTotal * (cfg.rawMaterialCostPerUnit + cfg.scrapCostPerUnit) + runReworkTotalCost;

  // TOC Financial Cost of Unplanned Downtime = lost bottleneck units * positive contribution margin
  const contributionMarginPerUnit = cfg.sellingPricePerUnit - cfg.rawMaterialCostPerUnit;
  const unplannedDownHours = Math.max(0, (k.unplannedDowntimeSec ?? 0) / 3600);
  const bnRatePerHr =
    k.theoreticalBottleneckCycleSec && k.theoreticalBottleneckCycleSec > 1e-6
      ? 3600 / k.theoreticalBottleneckCycleSec
      : k.hourlyOutput || 0;
  const lostUnitsFromDowntime = unplannedDownHours * bnRatePerHr;
  const runDowntimeOpportunityLoss =
    lostUnitsFromDowntime * Math.max(0, contributionMarginPerUnit);

  // Per-single-shift normalized figures (invariant to whether the run covered 1, 3, 4, or 21 shifts)
  const shiftNorm = Math.max(1e-6, effectiveShiftEquivalents);
  const rawMaterialTotalCost = runRawMaterialCost / shiftNorm;
  const directLaborCost = runDirectLaborCost / shiftNorm;
  const machineOperatingCost = runMachineOperatingCost / shiftNorm;
  const fixedOverheadCost = runFixedOverheadCost / shiftNorm;
  const scrapDisposalCost = runScrapDisposalCost / shiftNorm;
  const reworkTotalCost = runReworkTotalCost / shiftNorm;
  const totalShiftCost = runTotalCost / shiftNorm;
  const shiftRevenue = runRevenue / shiftNorm;
  const shiftNetProfit = runNetProfit / shiftNorm;
  const copqPerShift = runCopq / shiftNorm;
  const downtimeOpportunityLossPerShift = runDowntimeOpportunityLoss / shiftNorm;

  const fixedShiftCosts = directLaborCost + machineOperatingCost + fixedOverheadCost;
  const breakEvenUnitsPerShift =
    contributionMarginPerUnit > 1e-6 ? Math.ceil(fixedShiftCosts / contributionMarginPerUnit) : 0;

  const safeGood = goodUnitsTotal > 0 ? goodUnitsTotal : 0;
  const unitProductionCost = safeGood > 0 ? runTotalCost / safeGood : 0;
  const unitMaterialCost = safeGood > 0 ? (goodUnitsTotal * cfg.rawMaterialCostPerUnit) / safeGood : 0;
  const unitLaborCost = safeGood > 0 ? runDirectLaborCost / safeGood : 0;
  const unitMachineCost = safeGood > 0 ? runMachineOperatingCost / safeGood : 0;
  const unitOverheadCost = safeGood > 0 ? runFixedOverheadCost / safeGood : 0;
  const unitQualityLossCost = safeGood > 0 ? runCopq / safeGood : 0;

  // Annualization basis & shift-calendar mismatch disclosure
  const annualizationBasisNoteEn = `${(goodUnitsTotal / modelledScheduledHours).toFixed(1)} good u/hr × ${annualScheduledHours.toFixed(0)}h/yr (${cfg.shiftsPerDay} shift(s)/day × ${singleShiftScheduledHours.toFixed(2)}h × ${cfg.workingDaysPerYear} days)${isDefaultEconomics ? ' [Default Economics]' : ''}`;
  const annualizationBasisNoteAr = `${(goodUnitsTotal / modelledScheduledHours).toFixed(1)} سليم/س × ${annualScheduledHours.toFixed(0)} ساعة/سنة (${cfg.shiftsPerDay} وردية/يوم × ${singleShiftScheduledHours.toFixed(2)}س × ${cfg.workingDaysPerYear} يوم)${isDefaultEconomics ? ' [اقتصاديات افتراضية]' : ''}`;

  let calendarMismatchWarningEn: string | undefined;
  let calendarMismatchWarningAr: string | undefined;
  if (cfg.shiftsPerDay !== modelledShiftsPerDay) {
    calendarMismatchWarningEn = `Economics calendar (${cfg.shiftsPerDay} shift(s)/day) differs from the simulated shift calendar (${modelledShiftsPerDay} shift(s)/day). Annual figures scale hourly rate to ${annualScheduledHours.toFixed(0)}h/yr; align Economics settings to match your plant.`;
    calendarMismatchWarningAr = `جدول الاقتصاديات (${cfg.shiftsPerDay} وردية/يوم) يختلف عن تقويم المحاكاة (${modelledShiftsPerDay} وردية/يوم). تم التسنين بناءً على معدل الساعة × ${annualScheduledHours.toFixed(0)} ساعة/سنة؛ يُنصح بمطابقة إعدادات الاقتصاديات.`;
  }

  return {
    config: cfg,
    isDefaultEconomics,
    simulatedShiftCount,
    modelledScheduledHours,
    annualScheduledHours,
    annualizationBasisNoteEn,
    annualizationBasisNoteAr,
    ...(calendarMismatchWarningEn ? { calendarMismatchWarningEn, calendarMismatchWarningAr } : {}),
    goodUnits: goodUnitsTotal / shiftNorm,
    scrappedUnits: scrappedUnitsTotal / shiftNorm,
    reworkCycles: reworkCyclesRun / shiftNorm,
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
    copqAnnual: runCopq * annualizationFactor,
    downtimeOpportunityLossPerShift,
    downtimeOpportunityLossAnnual: runDowntimeOpportunityLoss * annualizationFactor,
    annualGoodUnits: goodUnitsTotal * annualizationFactor,
    annualRevenue: runRevenue * annualizationFactor,
    annualOperatingCost: runTotalCost * annualizationFactor,
    annualNetProfit: runNetProfit * annualizationFactor,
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
