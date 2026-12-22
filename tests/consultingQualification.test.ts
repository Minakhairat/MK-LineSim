import test from 'node:test';
import assert from 'node:assert/strict';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import { validateProject } from '../src/simulation/validator';
import { computeFleetLogisticsAnalysis } from '../src/engineering/fleetLogisticsEngine';
import {
  createExamplePlantCalibrationLog,
  parsePlantCalibrationCsv,
  runPlantCalibrationAudit,
} from '../src/engineering/calibrationEngine';
import { migrateProjectSchema } from '../src/storage/indexedDb';

test('Sequence-Dependent Changeover Matrix: asymmetric SKU A->B / B->A switches accumulate setup time and reduce throughput', () => {
  const base = createDesertAirCoolerProject();
  const prodA = base.products[0];
  const prodB = structuredClone(prodA);
  prodB.id = 'prod_b';
  prodB.code = 'DAC-PRO';
  prodB.name = 'Desert Air Cooler Pro';
  prodA.mixWeight = 1;
  prodB.mixWeight = 1;
  prodA.targetQuantity = 250;
  prodB.targetQuantity = 250;
  base.products.push(prodB);
  base.simulationConfig.dispatchingRule = 'round_robin';
  for (const st of base.stages) {
    st.batchSize = 1;
    st.batchMode = 'single';
  }
  for (const obj of base.layoutObjects) {
    obj.operations.batchSize = 1;
    obj.operations.batchMode = 'single';
  }

  const resNoCo = new DiscreteEventSimulationEngine(base).runToCompletion();

  const withCo = structuredClone(base);
  withCo.simulationConfig.changeoverMatrix = [
    { fromProductId: prodA.id, toProductId: prodB.id, changeoverTimeSec: 120 },
    { fromProductId: prodB.id, toProductId: prodA.id, changeoverTimeSec: 45 },
  ];
  const resWithCo = new DiscreteEventSimulationEngine(withCo).runToCompletion();

  assert.ok((resWithCo.kpis.changeoverCount ?? 0) > 0, 'Changeovers must occur on alternating SKUs');
  assert.ok((resWithCo.kpis.totalChangeoverTimeSec ?? 0) > 0, 'Changeover time must be accumulated');
  assert.ok(
    (resWithCo.kpis.setupTimeSec ?? 0) > (resNoCo.kpis.setupTimeSec ?? 0),
    'Setup time must increase with changeover matrix'
  );
  assert.ok(
    resWithCo.kpis.goodUnits < resNoCo.kpis.goodUnits,
    `Changeovers should reduce good units (${resWithCo.kpis.goodUnits} vs ${resNoCo.kpis.goodUnits})`
  );
});

test('Shared Maintenance Crew Pool: limited technician capacity creates repair queueing wait and reduces throughput', () => {
  const proj = createDesertAirCoolerProject();
  proj.simulationConfig.enableBreakdowns = true;
  proj.simulationConfig.durationSec = 28800;
  // Make 4 machines have frequent breakdowns & noticeable repair times so simultaneous failures contend for 1 technician
  for (const obj of proj.layoutObjects) {
    if (obj.kind === 'machine' || obj.kind === 'workstation') {
      obj.operations.availability = 0.85;
      obj.operations.mtbfSec = 1800;
      obj.operations.mttrSec = 320;
      obj.operations.failureModel = 'exponential';
      obj.operations.repairModel = 'fixed';
    }
  }

  const unlimited = structuredClone(proj);
  unlimited.simulationConfig.maintenanceCrewSize = 0;
  const resUnlimited = new DiscreteEventSimulationEngine(unlimited).runToCompletion();

  const singleTech = structuredClone(proj);
  singleTech.simulationConfig.maintenanceCrewSize = 1;
  const resSingleTech = new DiscreteEventSimulationEngine(singleTech).runToCompletion();

  assert.ok(
    (resSingleTech.kpis.maintenanceWaitTimeSec ?? 0) > 0,
    `Single technician must induce repair queue wait (got ${resSingleTech.kpis.maintenanceWaitTimeSec})`
  );
  assert.ok((resSingleTech.kpis.maxMaintenanceQueueLength ?? 0) >= 1, 'Maintenance queue length must reach >= 1');
  assert.ok((resSingleTech.kpis.maintenanceCrewUtilizationPct ?? 0) > 0);
  assert.ok(
    resSingleTech.kpis.goodUnits <= resUnlimited.kpis.goodUnits,
    `Single technician (${resSingleTech.kpis.goodUnits}) should not outperform unlimited crew (${resUnlimited.kpis.goodUnits})`
  );
});

test('Steady-State Warm-Up Exclusion: discards initial empty-line transient and validates bounds', () => {
  const proj = createDesertAirCoolerProject();
  const resNoWarm = new DiscreteEventSimulationEngine(proj).runToCompletion();
  assert.equal(resNoWarm.steadyStateSummary, undefined, 'No steadyStateSummary when warmupSec = 0');

  const warmProj = structuredClone(proj);
  warmProj.simulationConfig.warmupSec = 3600; // 1-hour warm-up on 8-hour shift
  const resWarm = new DiscreteEventSimulationEngine(warmProj).runToCompletion();

  assert.ok(resWarm.steadyStateSummary, 'steadyStateSummary must be produced when warmupSec > 0');
  const ss = resWarm.steadyStateSummary!;
  assert.equal(ss.warmupSec, 3600);
  assert.ok(Math.abs(ss.observationWindowSec - (resWarm.simTimeSec - 3600)) < 1e-3);
  assert.ok(ss.goodUnits > 0 && ss.goodUnits < resWarm.kpis.goodUnits);
  // Steady-state hourly output after ramp-up should be >= full-shift hourly output (which includes empty-line ramp-up)
  assert.ok(
    ss.hourlyOutput >= resWarm.kpis.hourlyOutput - 0.5,
    `Steady-state rate (${ss.hourlyOutput.toFixed(2)}) should reflect removed ramp-up vs full shift (${resWarm.kpis.hourlyOutput.toFixed(2)})`
  );
  assert.ok(ss.avgWip > 0 && ss.oeePct > 0 && ss.oeePct <= 100.1);

  // Validation catches invalid warmup >= duration
  const badWarm = structuredClone(proj);
  badWarm.simulationConfig.warmupSec = badWarm.simulationConfig.durationSec;
  assert.ok(
    validateProject(badWarm).some((i) => i.code === 'INVALID_WARMUP_PERIOD' && i.severity === 'error')
  );
});

test('Fleet & AGV Intralogistics Engine: computes Manhattan routes, pallet trips, fleet sizing, and G/G/c wait', () => {
  const proj = createDesertAirCoolerProject();
  const res = new DiscreteEventSimulationEngine(proj).runToCompletion();

  const fleet1 = computeFleetLogisticsAnalysis(proj, res, { unitsPerPallet: 4, overrideVehicleCount: 1 });
  const fleet2 = computeFleetLogisticsAnalysis(proj, res, { unitsPerPallet: 4, overrideVehicleCount: 2 });

  assert.ok(fleet1.inboundRouteDistM >= 4 && fleet1.outboundRouteDistM >= 4);
  assert.equal(fleet1.outboundTripsPerShift, Math.ceil(res.kpis.goodUnits / 4));
  assert.equal(fleet1.inboundTripsPerShift, Math.ceil(res.kpis.actualProduction / 4));
  assert.ok(
    Math.abs(fleet2.fleetUtilizationPct - fleet1.fleetUtilizationPct / 2) < 1e-6,
    'Doubling fleet count must exactly halve fleet utilization %'
  );
  assert.ok(
    fleet2.expectedPickupWaitSec <= fleet1.expectedPickupWaitSec,
    'Adding vehicles must not increase pickup queue wait time'
  );
  assert.ok(fleet1.requiredVehiclesForTargetUtil >= 1);
});

test('Empirical Plant Calibration & V&V Certificate: Welch t-test certifies matching plant log and rejects biased log', () => {
  const proj = createDesertAirCoolerProject();
  proj.simulationConfig.enableBreakdowns = true;
  proj.simulationConfig.processingTimeDistribution = 'lognormal';
  proj.simulationConfig.processingTimeCv = 0.08;
  const baseRes = new DiscreteEventSimulationEngine(proj).runToCompletion();

  // CSV parser + schema migration persistence
  const csv = [
    'Shift,GoodUnits,ScrapUnits,DowntimeMin,OeePct,LeadTimeMin',
    'S1,400,25,12,88.5,24.0',
    'S2,410,22,10,90.1,23.5',
  ].join('\n');
  const parsed = parsePlantCalibrationCsv(csv);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].actualGoodUnits, 400);
  proj.calibrationHistory = parsed;
  const migrated = migrateProjectSchema(structuredClone(proj));
  assert.equal(migrated.calibrationHistory?.length, 2);

  // Matching 7-shift plant log => Certified Decision-Grade
  const matchingLog = createExamplePlantCalibrationLog(baseRes);
  const certReport = runPlantCalibrationAudit(proj, matchingLog, 10);
  assert.equal(certReport.plantShiftCount, 7);
  assert.ok(Math.abs(certReport.throughputAudit.biasPct) <= 5, `Expected |bias| <= 5%, got ${certReport.throughputAudit.biasPct}`);
  assert.ok(certReport.throughputAudit.mapePct <= 7);
  assert.equal(certReport.verdict, 'certified_decision_grade');

  // Severely divergent plant log (30% lower actual output) => Requires Recalibration
  const biasedLog = matchingLog.map((r) => ({ ...r, actualGoodUnits: Math.round(r.actualGoodUnits * 0.7) }));
  const failReport = runPlantCalibrationAudit(proj, biasedLog, 8);
  assert.equal(failReport.verdict, 'requires_recalibration');
  assert.ok(failReport.throughputAudit.biasPct > 20);
  assert.ok(failReport.calibrationActionsEn.length > 0 && failReport.calibrationActionsAr.length > 0);
});
