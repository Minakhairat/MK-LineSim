import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import { computeFactoryPhysicsAnalysis } from '../src/engineering/factoryPhysicsEngine';
import { computeYamazumiBalance, runTocOptimizationStudy } from '../src/engineering/lineBalancingEngine';
import { runMonteCarloReplications } from '../src/engineering/monteCarloEngine';
import {
  compareInvestmentScenario,
  computeShiftEconomics,
  DEFAULT_FACTORY_ECONOMICS,
} from '../src/engineering/economicsEngine';
import { createSeededRng, sampleStochasticDurationSec } from '../src/simulation/failureModels';
import { applyScenarioOverrides } from '../src/simulation/workerClient';
import { validateProject } from '../src/simulation/validator';
import { migrateProjectSchema } from '../src/storage/indexedDb';

test('Factory Physics: Little Law, Critical WIP W0, PWC envelope monotonicity, and exact Six Big Losses conservation', () => {
  const proj = createDesertAirCoolerProject();
  const res = new DiscreteEventSimulationEngine(proj).runToCompletion();
  const fp = computeFactoryPhysicsAnalysis(proj, res);

  assert.ok(fp.rawProcessTimeSec > 0, 'T0 must be positive');
  assert.ok(fp.bottleneckRatePerHr > 0, 'rb must be positive');
  assert.ok(Math.abs(fp.criticalWip - (fp.bottleneckRatePerHr / 3600) * fp.rawProcessTimeSec) < 1e-6);
  assert.ok(fp.littlesLawWip > 0, 'Little Law WIP must be positive');
  assert.ok(fp.flowEfficiencyPct > 0 && fp.flowEfficiencyPct <= 100);
  assert.ok(fp.curves.length >= 10);

  for (const pt of fp.curves) {
    assert.ok(
      pt.bestCaseThroughputPerHr + 1e-6 >= pt.pwcThroughputPerHr,
      `Best case (${pt.bestCaseThroughputPerHr}) must be >= PWC (${pt.pwcThroughputPerHr}) at WIP=${pt.wip}`
    );
    assert.ok(
      pt.pwcThroughputPerHr + 1e-6 >= pt.worstCaseThroughputPerHr,
      `PWC (${pt.pwcThroughputPerHr}) must be >= Worst case (${pt.worstCaseThroughputPerHr}) at WIP=${pt.wip}`
    );
  }

  // Exact conservation of TPM Six Big Losses to Scheduled Production Time
  const s = fp.sixBigLosses;
  assert.ok(
    Math.abs(s.reconciledTotalSec - s.scheduledProductionTimeSec) < 1e-3,
    `Six Big Losses sum (${s.reconciledTotalSec}) must equal SPT (${s.scheduledProductionTimeSec})`
  );
  const pctSum =
    s.percentages.equipmentFailurePct +
    s.percentages.setupChangeoverPct +
    s.percentages.idlingBlockingStarvationPct +
    s.percentages.speedCycleLossPct +
    s.percentages.scrapDefectLossPct +
    s.percentages.fullyProductivePct;
  assert.ok(Math.abs(pctSum - 100) < 0.05, `Six Big Losses percentages must sum to 100%, got ${pctSum}`);
});

test('Yamazumi Line Balancing & TOC Secondary Bottleneck Shift + Automated DES Optimizer', () => {
  const proj = createDesertAirCoolerProject();
  const baseline = new DiscreteEventSimulationEngine(proj).runToCompletion();
  const yam = computeYamazumiBalance(proj, baseline);

  assert.equal(yam.actualStations, 8);
  assert.ok(Math.abs(yam.lineBalanceEfficiencyPct + yam.balanceDelayPct - 100) < 1e-6);
  assert.ok(yam.smoothnessIndexSec >= 0);
  assert.ok(yam.theoreticalMinStations >= 1);
  assert.ok(yam.tocShiftForecast, 'TOC shift forecast should exist');
  assert.equal(yam.tocShiftForecast!.primaryStageName, 'Electrical Wiring');
  assert.equal(yam.tocShiftForecast!.secondaryStageName, 'Motor Assembly');
  assert.ok(yam.tocShiftForecast!.theoreticalCapacityGainPct > 25);

  // Run full DES TOC optimization & buffer sensitivity study
  const opt = runTocOptimizationStudy(proj, baseline);
  assert.ok(opt.interventions.length >= 4, 'Should evaluate multiple TOC levers');
  assert.equal(opt.bufferSensitivity.length, 7, 'Should sweep all 7 buffer capacities');
  const addServer = opt.interventions.find((i) => i.id === 'opt_bn_server');
  assert.ok(addServer, 'Should include +1 parallel bottleneck server lever');
  assert.ok(addServer!.deltaGoodUnits > 0, `Adding +1 server at bottleneck must raise good units (got ${addServer!.deltaGoodUnits})`);
});

test('Monte Carlo Engine: deterministic across identical seeds, valid 95% CI, P10<=P50<=P90, SLA & bottleneck shift', () => {
  const proj = createDesertAirCoolerProject();
  proj.simulationConfig.enableBreakdowns = true;

  const rep1 = runMonteCarloReplications(proj, {
    replications: 8,
    baseSeed: 12345,
    slaTargetUnits: 380,
    overrideProcessDist: 'lognormal',
    overrideProcessCv: 0.12,
  });
  const rep2 = runMonteCarloReplications(proj, {
    replications: 8,
    baseSeed: 12345,
    slaTargetUnits: 380,
    overrideProcessDist: 'lognormal',
    overrideProcessCv: 0.12,
  });

  assert.equal(rep1.replications, 8);
  assert.equal(rep1.goodUnits.mean, rep2.goodUnits.mean, 'Identical baseSeed must be bit-deterministic');
  assert.equal(rep1.goodUnits.stdDev, rep2.goodUnits.stdDev);
  assert.ok(rep1.goodUnits.min <= rep1.goodUnits.p10 + 1e-9);
  assert.ok(rep1.goodUnits.p10 <= rep1.goodUnits.p50 + 1e-9);
  assert.ok(rep1.goodUnits.p50 <= rep1.goodUnits.p90 + 1e-9);
  assert.ok(rep1.goodUnits.p90 <= rep1.goodUnits.max + 1e-9);
  assert.ok(rep1.goodUnits.ci95Lower <= rep1.goodUnits.mean && rep1.goodUnits.mean <= rep1.goodUnits.ci95Upper);
  assert.ok(rep1.slaAttainmentProbabilityPct >= 0 && rep1.slaAttainmentProbabilityPct <= 100);
  assert.ok(rep1.bottleneckFrequency.length >= 1);
  const bnPctSum = rep1.bottleneckFrequency.reduce((s, b) => s + b.pct, 0);
  assert.ok(Math.abs(bnPctSum - 100) < 0.1, `Bottleneck frequency must sum to ~100%, got ${bnPctSum}`);
});

test('Financial Economics & CAPEX ROI / Payback / 3-Year NPV + schema migration preservation', () => {
  const proj = createDesertAirCoolerProject();
  proj.economics = { ...DEFAULT_FACTORY_ECONOMICS, currency: 'USD', sellingPricePerUnit: 100, rawMaterialCostPerUnit: 45 };
  const migrated = migrateProjectSchema(structuredClone(proj));
  assert.deepEqual(migrated.economics, proj.economics, 'migrateProjectSchema must preserve project.economics');

  const baseRes = new DiscreteEventSimulationEngine(proj).runToCompletion();
  const baseEcon = computeShiftEconomics(proj, baseRes);
  assert.ok(baseEcon.unitProductionCost > 0);
  assert.ok(baseEcon.shiftNetProfit > 0);
  assert.ok(baseEcon.breakEvenUnitsPerShift > 0);
  assert.ok(baseEcon.copqPerShift >= 0);

  // Create improved candidate (+1 parallel slot + 2 matching operators at bottleneck, uncapped demand)
  proj.simulationConfig.maxPlannedUnits = 0;
  const baseResUncapped = new DiscreteEventSimulationEngine(proj).runToCompletion();
  const baseEconUncapped = computeShiftEconomics(proj, baseResUncapped);

  const improved = structuredClone(proj);
  const bnObj = improved.layoutObjects.find((o) => o.stageId === 'stg_3_wiring');
  assert.ok(bnObj);
  bnObj!.operations.capacity = 2;
  const existingWiringWorker = improved.workers.find((w) => w.assignedStageIds.includes('stg_3_wiring'))!;
  assert.ok(existingWiringWorker);
  for (let i = 1; i <= 2; i++) {
    const cloneW = structuredClone(existingWiringWorker);
    cloneW.id = `wrk_roi_extra_${i}`;
    cloneW.label = `W-ROI-${i}`;
    cloneW.name = `Extra Wiring Op ${i}`;
    improved.workers.push(cloneW);
  }
  const candRes = new DiscreteEventSimulationEngine(improved).runToCompletion();
  assert.ok(candRes.kpis.goodUnits > baseResUncapped.kpis.goodUnits, 'Parallel station + operators must increase good units');
  const candEcon = computeShiftEconomics(improved, candRes);

  const roi = compareInvestmentScenario('Add 2nd Wiring Station', baseEconUncapped, candEcon, 50000);
  assert.ok(roi.incrementalAnnualProfit > 0, 'Improved line should increase annual profit');
  assert.ok(roi.paybackMonths !== null && roi.paybackMonths > 0);
  const expectedPayback = (50000 / roi.incrementalAnnualProfit) * 12;
  assert.ok(Math.abs(roi.paybackMonths! - expectedPayback) < 1e-6);
  assert.ok(roi.npv3Year > 0);
  assert.equal(roi.grade, 'strong_buy');
});

test('Stochastic processing variability: fixed/CV=0 is bit-identical; lognormal reproduces moments and triggers validation bounds', () => {
  const projA = createDesertAirCoolerProject();
  const projB = structuredClone(projA);
  projB.simulationConfig.processingTimeDistribution = 'fixed';
  projB.simulationConfig.processingTimeCv = 0;

  const rA = new DiscreteEventSimulationEngine(projA).runToCompletion();
  const rB = new DiscreteEventSimulationEngine(projB).runToCompletion();
  assert.equal(rA.kpis.goodUnits, rB.kpis.goodUnits);
  assert.equal(rA.kpis.avgLeadTimeSec, rB.kpis.avgLeadTimeSec);

  // Moment accuracy check for lognormal duration sampler (mean=60s, CV=0.25 => std=15s)
  const rng = createSeededRng(9911);
  const N = 4000;
  let sum = 0;
  let sq = 0;
  for (let i = 0; i < N; i++) {
    const x = sampleStochasticDurationSec(60, 'lognormal', 0.25, rng);
    sum += x;
    sq += x * x;
  }
  const mean = sum / N;
  const std = Math.sqrt(sq / N - mean * mean);
  assert.ok(Math.abs(mean - 60) < 1.2, `Expected mean ~60, got ${mean}`);
  assert.ok(Math.abs(std - 15) < 1.5, `Expected std ~15, got ${std}`);

  // Validation rejects out-of-range CV
  const badProj = createDesertAirCoolerProject();
  badProj.simulationConfig.processingTimeCv = -0.2;
  const issues = validateProject(badProj);
  assert.ok(issues.some((i) => i.code === 'INVALID_VARIABILITY_PARAM' && i.severity === 'error'));
});

test('RISK-08 Fix: applyScenarioOverrides preserves non-overlapping multi-shift calendars and clips breaks safely', () => {
  const proj = createDesertAirCoolerProject();
  proj.simulationConfig.durationSec = 28800;
  proj.simulationConfig.shifts = [
    {
      id: 'shift_1',
      name: 'Morning Shift',
      startSec: 0,
      durationSec: 14400,
      breaks: [{ id: 'b1', name: 'Tea', startSec: 7200, durationSec: 900 }],
    },
    {
      id: 'shift_2',
      name: 'Afternoon Shift',
      startSec: 14400,
      durationSec: 14400,
      breaks: [{ id: 'b2', name: 'Tea 2', startSec: 21600, durationSec: 900 }],
    },
  ];
  for (const w of proj.workers) w.shiftId = 'shift_1';

  // Expanding duration to 36000s previously caused Shift 1 to overlap Shift 2 (OVERLAPPING_SHIFTS)
  const modified = applyScenarioOverrides(proj, {
    workerCount: proj.workers.length,
    processingTimeScale: 1,
    conveyorSpeedMps: 0.05,
    shiftDurationSec: 36000,
    enableBreakdowns: false,
    targetProduction: 500,
  });
  const errors = validateProject(modified).filter((i) => i.severity === 'error');
  assert.equal(
    errors.some((e) => e.code === 'OVERLAPPING_SHIFTS'),
    false,
    'Multi-shift scenario override must not create OVERLAPPING_SHIFTS'
  );
  assert.equal(
    errors.some((e) => e.code === 'BREAK_OUTSIDE_SHIFT'),
    false,
    'Multi-shift scenario override must not leave breaks outside shift'
  );
});

test('RISK-09 Probe: Heterogeneous parallel stage with unequal shifts and unequal capacities yields bounded weighted OEE', () => {
  const proj = createDesertAirCoolerProject();
  proj.simulationConfig.durationSec = 28800;
  proj.simulationConfig.enableBreakdowns = true;
  proj.simulationConfig.shifts = [
    { id: 'shift_full', name: 'Full 8h', startSec: 0, durationSec: 28800, breaks: [] },
    { id: 'shift_half', name: 'Half 4h', startSec: 0, durationSec: 14400, breaks: [] },
  ];
  // Use single plant shift to avoid overlapping shifts validation, and give machine B a 4h planned maintenance window
  proj.simulationConfig.shifts = [
    { id: 'shift_day', name: 'Day Shift', startSec: 0, durationSec: 28800, breaks: [] },
  ];
  for (const w of proj.workers) w.shiftId = 'shift_day';

  const st = proj.stages.find((s) => s.id === 'stg_3_wiring')!;
  const origObj = proj.layoutObjects.find((o) => o.id === st.assignedObjectIds[0])!;
  origObj.operations.availability = 0.92;
  origObj.operations.mtbfSec = 3600;
  origObj.operations.mttrSec = 313;

  const secondObj = structuredClone(origObj);
  secondObj.id = 'obj_wiring_b';
  secondObj.name = 'Wiring Machine B (Cap 2, Half-Shift PM)';
  secondObj.geometry.position.x += 2.2;
  secondObj.geometry.position.z += 2.4;
  secondObj.operations.capacity = 2;
  secondObj.operations.availability = 1.0;
  secondObj.operations.mtbfSec = 0;
  secondObj.operations.mttrSec = 0;
  secondObj.operations.plannedMaintenance = [
    { id: 'pm_half', name: 'Half-shift PM', objectId: secondObj.id, startSec: 14400, durationSec: 14400 },
  ];
  proj.layoutObjects.push(secondObj);
  st.assignedObjectIds.push(secondObj.id);

  const res = new DiscreteEventSimulationEngine(proj).runToCompletion();
  const sa = res.stageAnalytics.find((s) => s.stageId === 'stg_3_wiring')!;
  const raA = res.resourceAnalytics!.find((r) => r.objectId === origObj.id)!;
  const raB = res.resourceAnalytics!.find((r) => r.objectId === secondObj.id)!;

  assert.ok(Number.isFinite(sa.oeePct!) && sa.oeePct! >= 0 && sa.oeePct! <= 100.1);
  assert.ok(Number.isFinite(sa.availabilityPct!) && sa.availabilityPct! >= 0 && sa.availabilityPct! <= 100);
  // Capacity-weighted average scheduled time: weight_A = 1, weight_B = 2 => (1*28800 + 2*14400)/3 = 19200s
  assert.ok(
    Math.abs((sa.scheduledTimeSec ?? 0) - 19200) < 5,
    `Expected capacity-weighted stage scheduledTimeSec ~19200s, got ${sa.scheduledTimeSec}`
  );
  assert.ok(Math.abs(raA.scheduledProductionTimeSec - 28800) < 5);
  assert.ok(Math.abs(raB.scheduledProductionTimeSec - 14400) < 5);
});
