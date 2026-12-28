import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import {
  ResourceStateTracker,
  estimateRunBoundaryBudget,
  MAX_TRACKED_STATE_BOUNDARIES,
} from '../src/simulation/resourceStateTracker';
import { validateProject, validateSimulationPreconditions } from '../src/simulation/validator';
import { runEngineeringValidations } from '../src/engineering/validationEngine';
import { computeShiftEconomics } from '../src/engineering/economicsEngine';
import { createMegaFactoryReferenceProject } from '../src/data/megaFactoryReferenceProject';

// ───────────────────────────────────────────────────────────────────────────
// PACKAGE 1: Long-horizon behaviour (V-1, V-3)
// ───────────────────────────────────────────────────────────────────────────

test('Package 1 (V-1): ResourceStateTracker survives >150,000 boundaries without RangeError and has no unbounded argument spread', () => {
  const tracker = new ResourceStateTracker(200_000, true);
  tracker.initMachine('m1', 'idle', 0);
  // Record 150,000 alternating state transitions (previously blew V8 call stack at ~125k)
  for (let i = 1; i <= 150_000; i++) {
    tracker.transitionMachine('m1', i % 2 === 0 ? 'running' : 'idle', i);
  }
  const totals = tracker.getMachineTotals('m1', 150_000);
  assert.ok(Math.abs(totals.total - 150_000) < 1e-3, `Expected total 150,000s, got ${totals.total}`);
  assert.ok(totals.running > 70_000 && totals.idle > 70_000);

  // Also verify buildTimelineBuckets / slice works across 150k boundaries without stack overflow
  const winTotals = tracker.getMachineTotalsInWindow('m1', 10_000, 140_000);
  assert.ok(Math.abs(winTotals.total - 130_000) < 1e-3);

  // Static regression assertion: no unbounded spread in resourceStateTracker.ts
  const srcPath = path.resolve(process.cwd(), 'src/simulation/resourceStateTracker.ts');
  const src = fs.readFileSync(srcPath, 'utf8');
  assert.equal(
    /\.splice\(\s*0\s*,\s*boundaries\.length\s*,\s*\.\.\./.test(src),
    false,
    'Unbounded argument spread in boundaries.splice must never return'
  );
});

test('Package 1 (V-1): Pre-run boundary budget refuses extreme horizons before simulation starts', () => {
  const proj = createDesertAirCoolerProject();
  // 1000 hours at 0.1s arrival across 7 stages -> ~180M+ boundaries (> 30M ceiling)
  proj.simulationConfig.durationSec = 1000 * 3600;
  proj.simulationConfig.arrivalIntervalSec = 0.1;
  proj.simulationConfig.maxPlannedUnits = 0;
  for (const st of proj.stages) st.processingTimeSec = 0.1;
  for (const obj of proj.layoutObjects) {
    if (obj.kind === 'machine' || obj.kind === 'workstation') {
      obj.operations.processingTimeSec = 0.1;
    }
  }
  const budget = estimateRunBoundaryBudget(proj);
  assert.equal(budget.exceedsBudget, true);
  assert.equal(budget.maxBoundaries, MAX_TRACKED_STATE_BOUNDARIES);

  const pre = validateSimulationPreconditions(proj);
  assert.equal(pre.runnable, false);
  const issue = pre.blockingIssues.find((i) => i.code === 'BOUNDARY_BUDGET_EXCEEDED');
  assert.ok(issue, 'Expected BOUNDARY_BUDGET_EXCEEDED blocking issue');
  assert.equal(issue!.blocking, true);
  assert.ok(issue!.message.includes('1000.0h'));
});

test('Package 1 (V-3): Little\'s Law closes within 2% on sample project and explicitly labels WIP discrepancy when unfinished inventory builds', () => {
  const sample = createDesertAirCoolerProject();
  const res = new DiscreteEventSimulationEngine(sample).runToCompletion();
  const ll = res.kpis.littleLawAudit;
  assert.ok(ll, 'Expected littleLawAudit to be populated');
  assert.equal(
    ll!.closesWithin2Pct,
    true,
    `Expected Little's Law to close within 2% on sample (got residual ${ll!.reconciliationResidualPct?.toFixed(2)}%)`
  );
  assert.ok(Math.abs(ll!.reconciliationResidualPct ?? ll!.gapPct) <= 2.0);
  assert.equal(ll!.windowBasis, 'calendar');

  // Overloaded line (arrival faster than bottleneck) builds unfinished WIP -> gap labeled with reason
  const overloaded = createDesertAirCoolerProject();
  overloaded.simulationConfig.arrivalIntervalSec = 25;
  overloaded.simulationConfig.maxPlannedUnits = 2000;
  const resOver = new DiscreteEventSimulationEngine(overloaded).runToCompletion();
  const llOver = resOver.kpis.littleLawAudit;
  assert.ok(llOver, 'Expected littleLawAudit on overloaded line');
  if (!llOver!.closesWithin2Pct) {
    assert.ok(
      Boolean(llOver!.reasonEn && llOver!.reasonEn.length > 10),
      'Unclosed Little\'s Law gap must include explicit English explanation'
    );
    assert.ok(
      Boolean(llOver!.reasonAr && llOver!.reasonAr.length > 10),
      'Unclosed Little\'s Law gap must include explicit Arabic explanation'
    );
  }
});

// ───────────────────────────────────────────────────────────────────────────
// PACKAGE 2: Run accounting (Items 1, 2, 8, 22, V-2)
// ───────────────────────────────────────────────────────────────────────────

test('Package 2 (Item 1): Annualized economics stay invariant across 8h, 24h 3-shift, and 48h 2-shift horizons and flag default economics', () => {
  const base = createDesertAirCoolerProject();
  // Allow workers to cover all plant shifts when switching to multi-shift schedules
  for (const w of base.workers) w.shiftId = '';
  for (const o of base.layoutObjects) o.operations.shiftId = undefined;
  base.simulationConfig.maxPlannedUnits = 50_000;
  base.products[0].targetQuantity = 50_000;

  // Horizon A: 1 shift (8h)
  const h8 = structuredClone(base);
  h8.simulationConfig.durationSec = 8 * 3600;
  const res8 = new DiscreteEventSimulationEngine(h8).runToCompletion();
  const econ8 = computeShiftEconomics(h8, res8);
  assert.equal(econ8.isDefaultEconomics, true, 'Sample project without economics block must be marked as default economics');
  assert.ok(econ8.calendarMismatchWarningEn, '1-shift model vs 2-shift default economics must emit mismatch warning');

  // Horizon B: 24h 3-shift (same 7.5h scheduled per shift -> 22.5h scheduled)
  const h24 = structuredClone(h8);
  h24.simulationConfig.durationSec = 24 * 3600;
  h24.simulationConfig.shifts = [
    { id: 'sh_1', name: 'Shift 1', startSec: 0, durationSec: 28800, breaks: [{ id: 'b1', name: 'Break 1', startSec: 14400, durationSec: 1800 }] },
    { id: 'sh_2', name: 'Shift 2', startSec: 28800, durationSec: 28800, breaks: [{ id: 'b2', name: 'Break 2', startSec: 43200, durationSec: 1800 }] },
    { id: 'sh_3', name: 'Shift 3', startSec: 57600, durationSec: 28800, breaks: [{ id: 'b3', name: 'Break 3', startSec: 72000, durationSec: 1800 }] },
  ];
  const res24 = new DiscreteEventSimulationEngine(h24).runToCompletion();
  const econ24 = computeShiftEconomics(h24, res24);

  // Horizon C: 48h 2-shift/day (4 shifts total)
  const h48 = structuredClone(h8);
  h48.simulationConfig.durationSec = 48 * 3600;
  h48.simulationConfig.shifts = [
    { id: 'sh_a', name: 'Shift A', startSec: 0, durationSec: 28800, breaks: [{ id: 'ba', name: 'Break A', startSec: 14400, durationSec: 1800 }] },
    { id: 'sh_b', name: 'Shift B', startSec: 28800, durationSec: 28800, breaks: [{ id: 'bb', name: 'Break B', startSec: 43200, durationSec: 1800 }] },
  ];
  const res48 = new DiscreteEventSimulationEngine(h48).runToCompletion();
  const econ48 = computeShiftEconomics(h48, res48);

  // Previously 24h was 3x and 48h was 4.2x of 8h; now all three annual net profits stay within +/-15% stochastic band
  const ratio24 = econ24.annualNetProfit / econ8.annualNetProfit;
  const ratio48 = econ48.annualNetProfit / econ8.annualNetProfit;
  assert.ok(
    ratio24 > 0.85 && ratio24 < 1.15,
    `24h annual net profit (${econ24.annualNetProfit.toFixed(0)}) must match 8h (${econ8.annualNetProfit.toFixed(0)}), ratio=${ratio24.toFixed(2)}`
  );
  assert.ok(
    ratio48 > 0.85 && ratio48 < 1.15,
    `48h annual net profit (${econ48.annualNetProfit.toFixed(0)}) must match 8h (${econ8.annualNetProfit.toFixed(0)}), ratio=${ratio48.toFixed(2)}`
  );
});

test('Package 2 (Items 2, 8, 22, V-2): Warm-up updates headlines, unitsPerShift divides by shift count, hourly WIP varies, and 168h repeats 21 shifts', () => {
  // Item 2: Warm-up excludes window from headline KPIs & charts
  const base = createDesertAirCoolerProject();
  const res0 = new DiscreteEventSimulationEngine(base).runToCompletion();

  const warm = structuredClone(base);
  warm.simulationConfig.warmupSec = 3600;
  const resW = new DiscreteEventSimulationEngine(warm).runToCompletion();

  assert.notEqual(resW.kpis.goodUnits, res0.kpis.goodUnits, 'Warm-up must change headline good units');
  assert.equal(resW.kpis.goodUnits, resW.steadyStateSummary?.goodUnits, 'Headline good units must equal steady-state');
  assert.equal(resW.kpis.hourlyOutput, resW.steadyStateSummary?.hourlyOutput, 'Headline throughput must equal steady-state');
  assert.equal(resW.kpis.oeePct, resW.steadyStateSummary?.oeePct, 'Headline OEE must equal steady-state');
  assert.ok(resW.wipSeries.every((p) => p.timeSec >= 3600 - 1e-6), 'WIP chart series must exclude warm-up');

  // Item 22: Hourly series has distinct per-hour WIP values (not constant whole-run avgWip)
  const uniqueHourlyWips = new Set(res0.hourlySeries.map((pt) => Number(pt.avgWip.toFixed(2))));
  assert.ok(
    uniqueHourlyWips.size >= 3,
    `Expected distinct per-hour WIP points, got only ${uniqueHourlyWips.size}: ${Array.from(uniqueHourlyWips).join(', ')}`
  );

  // Item 8 & V-2: Multi-shift 24h (3 shifts) & 168h (21 shift starts)
  const threeShift = createDesertAirCoolerProject();
  for (const w of threeShift.workers) w.shiftId = '';
  for (const o of threeShift.layoutObjects) o.operations.shiftId = undefined;
  threeShift.simulationConfig.maxPlannedUnits = 50_000;
  threeShift.products[0].targetQuantity = 50_000;
  threeShift.simulationConfig.shifts = [
    { id: 'sh_1', name: 'Shift 1', startSec: 0, durationSec: 28800, breaks: [{ id: 'b1', name: 'B1', startSec: 14400, durationSec: 1800 }] },
    { id: 'sh_2', name: 'Shift 2', startSec: 28800, durationSec: 28800, breaks: [{ id: 'b2', name: 'B2', startSec: 43200, durationSec: 1800 }] },
    { id: 'sh_3', name: 'Shift 3', startSec: 57600, durationSec: 28800, breaks: [{ id: 'b3', name: 'B3', startSec: 72000, durationSec: 1800 }] },
  ];

  const run24 = structuredClone(threeShift);
  run24.simulationConfig.durationSec = 24 * 3600;
  const res24 = new DiscreteEventSimulationEngine(run24).runToCompletion();
  assert.equal(res24.kpis.simulatedShiftCount, 3);
  assert.ok(
    Math.abs((res24.kpis.unitsPerShift ?? 0) * 3 - res24.kpis.goodUnits) < 0.5,
    `unitsPerShift (${res24.kpis.unitsPerShift}) * 3 must equal goodUnits (${res24.kpis.goodUnits})`
  );

  const run168 = structuredClone(threeShift);
  run168.simulationConfig.durationSec = 168 * 3600;
  const res168 = new DiscreteEventSimulationEngine(run168).runToCompletion();
  assert.equal(res168.kpis.calendarSummary?.shiftStartsLogged, 21, '168h 3-shift run must log 21 shift starts');
  assert.equal(res168.kpis.simulatedShiftCount, 21);
  assert.ok(
    res168.kpis.goodUnits > res24.kpis.goodUnits * 6.0,
    `168h goodUnits (${res168.kpis.goodUnits}) must be ~7x 24h (${res24.kpis.goodUnits}), not equal`
  );

  // V-2 on Reference Mega-Factory: 168h strictly exceeds 24h
  const mega24 = createMegaFactoryReferenceProject();
  mega24.simulationConfig.maxPlannedUnits = 50_000;
  mega24.products.forEach((p) => { p.targetQuantity = 50_000; });
  mega24.simulationConfig.durationSec = 24 * 3600;
  const rMega24 = new DiscreteEventSimulationEngine(mega24).runToCompletion();

  const mega168 = structuredClone(mega24);
  mega168.simulationConfig.durationSec = 168 * 3600;
  const rMega168 = new DiscreteEventSimulationEngine(mega168).runToCompletion();
  assert.ok(
    rMega168.kpis.goodUnits > rMega24.kpis.goodUnits * 4,
    `Reference Mega-Factory 168h (${rMega168.kpis.goodUnits}) must repeat shifts beyond 24h (${rMega24.kpis.goodUnits})`
  );

  // Partial-day horizon disclosure
  const partial = structuredClone(threeShift);
  partial.simulationConfig.durationSec = 36 * 3600; // 1.5 days
  const resPartial = new DiscreteEventSimulationEngine(partial).runToCompletion();
  assert.equal(resPartial.kpis.calendarSummary?.hasPartialDay, true);
  assert.ok((resPartial.kpis.calendarSummary?.partialDayHours ?? 0) > 0);
});

// ───────────────────────────────────────────────────────────────────────────
// PACKAGE 3: Capacity basis and metric reconciliation (Items 9, 10, 12, 23)
// ───────────────────────────────────────────────────────────────────────────

test('Package 3 (Items 9, 10, 12, 23): Demand-vs-capacity check, single-product OEE note, operator-constrained capacity gap, and blank bottleneck on zero output', () => {
  // Item 9: Sample project planned 600 vs theoretical 450 / arrival 490 raises DEMAND_EXCEEDS_CAPACITY
  const sample = createDesertAirCoolerProject();
  const sampleIssues = validateProject(sample);
  const demandIssue = sampleIssues.find((i) => i.code === 'DEMAND_EXCEEDS_CAPACITY');
  assert.ok(demandIssue, 'Expected DEMAND_EXCEEDS_CAPACITY on sample project (600 planned vs 450 theoretical)');
  assert.ok(demandIssue!.message.includes('600'));

  const achievable = structuredClone(sample);
  achievable.simulationConfig.maxPlannedUnits = 420;
  achievable.products[0].targetQuantity = 420;
  assert.equal(
    validateProject(achievable).some((i) => i.code === 'DEMAND_EXCEEDS_CAPACITY'),
    false,
    'Achievable demand <= capacity must not raise DEMAND_EXCEEDS_CAPACITY'
  );

  // Item 10: Single-product OEE disagreement note
  const resSample = new DiscreteEventSimulationEngine(sample).runToCompletion();
  assert.ok(
    Boolean(resSample.kpis.singleProductOeeNoteEn && resSample.kpis.singleProductOeeNoteAr),
    'Single-product run where line OEE differs from limiting stage OEE must explain the disagreement'
  );

  // Item 12: Duplicating bottleneck machine without adding operators surfaces operator-constrained capacity & gap reason
  const dup = createDesertAirCoolerProject();
  const wiringStage = dup.stages.find((s) => s.processingTimeSec >= 59)!;
  const wiringObj = dup.layoutObjects.find((o) => wiringStage.assignedObjectIds.includes(o.id))!;
  const cloneObj = structuredClone(wiringObj);
  cloneObj.id = `${wiringObj.id}_dup`;
  cloneObj.name = `${wiringObj.name} #2`;
  cloneObj.geometry.position.z = Math.min(dup.factory.widthM - 2, wiringObj.geometry.position.z + 2.2);
  dup.layoutObjects.push(cloneObj);
  wiringStage.assignedObjectIds.push(cloneObj.id);
  const resDup = new DiscreteEventSimulationEngine(dup).runToCompletion();
  assert.ok(
    (resDup.kpis.operatorConstrainedCapacityPerHour ?? Infinity) <= (resDup.kpis.theoreticalThroughputPerHour ?? 0) + 1e-6,
    'Operator-constrained capacity must not exceed pure machine theoretical capacity'
  );
  assert.ok(
    Boolean(resDup.kpis.capacityGapReasonEn && resDup.kpis.capacityGapReasonAr),
    'Gap between pure machine theoretical capacity and measured throughput must be explained'
  );

  // Item 23: Zero arrivals leaves bottleneck blank with named reason
  const zeroArr = createDesertAirCoolerProject();
  zeroArr.simulationConfig.maxPlannedUnits = 0;
  zeroArr.simulationConfig.arrivalIntervalSec = 999_999;
  const resZero = new DiscreteEventSimulationEngine(zeroArr).runToCompletion();
  assert.equal(resZero.kpis.goodUnits, 0);
  assert.equal(resZero.kpis.bottleneckStageId, undefined, 'Bottleneck stage ID must be blank when 0 units produced');
  assert.equal(resZero.kpis.bottleneckStageName, undefined, 'Bottleneck stage name must be blank when 0 units produced');
  assert.ok(resZero.kpis.bottleneckReasonEn && resZero.kpis.bottleneckReasonAr);
});

// ───────────────────────────────────────────────────────────────────────────
// PACKAGE 4: Refuse instead of reporting (Items 7, 24, 25, 26)
// ───────────────────────────────────────────────────────────────────────────

test('Package 4 (Item 7): Alternating 300s changeover in 27,000s shift is flagged as CHANGEOVER_EXCEEDS_HORIZON and changeover KPI never exceeds horizon', () => {
  const coProj = createDesertAirCoolerProject();
  const prodA = coProj.products[0];
  const prodB = structuredClone(prodA);
  prodB.id = 'prod_b';
  prodB.code = 'DAC-B';
  prodB.name = 'Desert Air Cooler B';
  coProj.products.push(prodB);
  coProj.simulationConfig.dispatchingRule = 'round_robin';
  coProj.simulationConfig.changeoverMatrix = [
    { fromProductId: prodA.id, toProductId: prodB.id, changeoverTimeSec: 300 },
    { fromProductId: prodB.id, toProductId: prodA.id, changeoverTimeSec: 300 },
  ];

  const pre = validateSimulationPreconditions(coProj);
  assert.equal(pre.runnable, false, 'Impossible alternating 300s changeover run must be blocked');
  const coIssue = pre.blockingIssues.find((i) => i.code === 'CHANGEOVER_EXCEEDS_HORIZON');
  assert.ok(coIssue, 'Expected CHANGEOVER_EXCEEDS_HORIZON blocking issue');
  assert.ok(coIssue!.message.includes('27,000'), `Message should name available 27,000s horizon: ${coIssue!.message}`);

  // Even if run directly, totalChangeoverTimeSec KPI must never exceed the active horizon
  const directRes = new DiscreteEventSimulationEngine(coProj).runToCompletion();
  const horizonBound = directRes.kpis.scheduledProductionTimeSec ?? directRes.simTimeSec;
  assert.ok(
    (directRes.kpis.totalChangeoverTimeSec ?? 0) <= horizonBound + 1e-3,
    `Changeover KPI (${directRes.kpis.totalChangeoverTimeSec}) must never exceed horizon (${horizonBound})`
  );
});

test('Package 4 (Items 24, 25, 26): Negative duration/arrival, empty/conveyor-only factory, and stale shift IDs are blocked with explicit blocking classification', () => {
  // Item 24: Negative duration & arrival interval rejected by both runEngineeringValidations and validateProject
  const negProj = createDesertAirCoolerProject();
  negProj.simulationConfig.durationSec = -100;
  negProj.simulationConfig.arrivalIntervalSec = -5;
  const engIssues = runEngineeringValidations(negProj);
  assert.ok(engIssues.some((i) => i.code === 'INVALID_SHIFT_DURATION' && i.blocking === true));
  assert.ok(engIssues.some((i) => i.code === 'INVALID_ARRIVAL_INTERVAL' && i.blocking === true));
  const preNeg = validateSimulationPreconditions(negProj);
  assert.equal(preNeg.runnable, false);

  // Item 25: Deleting all machines/stages (even keeping a conveyor) blocks run and does not fabricate Infeed Station
  const emptyMachines = createDesertAirCoolerProject();
  emptyMachines.layoutObjects = emptyMachines.layoutObjects.filter((o) => o.kind === 'conveyor');
  emptyMachines.stages = [];
  emptyMachines.products.forEach((p) => {
    p.routeStageIds = [];
  });
  const preEmpty = validateSimulationPreconditions(emptyMachines);
  assert.equal(preEmpty.runnable, false);
  assert.ok(
    preEmpty.blockingIssues.some(
      (i) => i.code === 'NO_PROCESSING_EQUIPMENT' || i.code === 'NO_PRODUCTION_STAGES'
    )
  );
  // Direct engine instantiation must NOT fabricate Infeed Station producing 316 units
  const emptyRes = new DiscreteEventSimulationEngine(emptyMachines).runToCompletion();
  assert.equal(emptyRes.kpis.goodUnits, 0, 'Empty-machine factory must never fabricate pass-through output');

  // Item 26: Dangling shift IDs on worker/machine block simulation and every issue has explicit boolean blocking flag
  const staleShift = createDesertAirCoolerProject();
  staleShift.workers[0].shiftId = 'deleted_shift_xyz';
  const m0 = staleShift.layoutObjects.find((o) => o.kind === 'machine' || o.kind === 'workstation')!;
  m0.operations.shiftId = 'deleted_shift_xyz';
  const preStale = validateSimulationPreconditions(staleShift);
  assert.equal(preStale.runnable, false);
  assert.ok(preStale.blockingIssues.some((i) => i.code === 'INVALID_WORKER_SHIFT' && i.blocking === true));
  assert.ok(preStale.blockingIssues.some((i) => i.code === 'INVALID_RESOURCE_SHIFT' && i.blocking === true));
  assert.ok(
    preStale.allIssues.every((i) => typeof i.blocking === 'boolean'),
    'Every validation issue must carry an explicit boolean blocking classification'
  );
});
