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
  assert.ok(ss.goodUnits > 0 && resWarm.kpis.goodUnits === ss.goodUnits, 'Headline good units must match post-warm-up steady-state');
  assert.ok(resWarm.kpis.goodUnits < resNoWarm.kpis.goodUnits, 'Warm-up exclusion must reduce headline good units compared to 0s warm-up');
  // Steady-state hourly output after ramp-up should be >= full-shift (no warmup) hourly output
  assert.ok(
    ss.hourlyOutput >= resNoWarm.kpis.hourlyOutput - 0.5,
    `Steady-state rate (${ss.hourlyOutput.toFixed(2)}) should reflect removed ramp-up vs full shift (${resNoWarm.kpis.hourlyOutput.toFixed(2)})`
  );
  assert.equal(resWarm.kpis.hourlyOutput, ss.hourlyOutput);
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

test('Point-to-point multi-conveyor straight line routes along dedicated inter-machine belts without false U-shape bridge back-routing', () => {
  const proj = createDesertAirCoolerProject();
  proj.productionLines = [
    {
      ...proj.productionLines[0],
      id: 'line_p2p',
      name: 'Point-to-Point Multi-Conveyor Line',
      type: 'straight',
    },
  ];
  proj.layoutObjects = [];
  proj.stages = [];
  proj.workers = [];

  const stationCount = 5;
  for (let i = 0; i < stationCount; i++) {
    const objId = `m_${i + 1}`;
    const stId = `s_${i + 1}`;
    const x = 4 + i * 5.0;
    proj.layoutObjects.push({
      id: objId,
      name: `Machine ${i + 1}`,
      kind: 'machine',
      category: 'welding_machine',
      templateId: 'tpl_welding_machine',
      productionLineId: 'line_p2p',
      stageId: stId,
      connectedToIds: i < 3 ? [`conv_${i + 1}_${i + 2}`] : i === 3 ? ['m_5'] : [],
      geometry: {
        position: { x, y: 0, z: 8 },
        dimensions: { length: 1.8, width: 1.5, height: 2.0 },
        rotationDeg: 0,
        clearanceM: 0.4,
      },
      operations: {
        processingTimeSec: 20,
        setupTimeSec: 0,
        loadingTimeSec: 0,
        unloadingTimeSec: 0,
        capacity: 1,
        availability: 1,
        requiredOperators: 0,
      },
      rendering: { color: '#DC2626', visible: true, locked: false, layer: 'equipment' },
    });

    proj.stages.push({
      id: stId,
      code: `OP-${(i + 1) * 10}`,
      name: `Stage ${i + 1}`,
      description: '',
      processingTimeSec: 20,
      setupTimeSec: 0,
      loadingTimeSec: 0,
      unloadingTimeSec: 0,
      requiredWorkers: 0,
      requiredMachines: 1,
      inputQty: 1,
      outputQty: 1,
      scrapRate: 0,
      reworkProbability: 0,
      bufferCapacity: 4,
      predecessorIds: i > 0 ? [`s_${i}`] : [],
      successorIds: i < stationCount - 1 ? [`s_${i + 2}`] : [],
      assignedObjectIds: [objId],
      conveyorObjectId: i < 3 ? `conv_${i + 1}_${i + 2}` : undefined,
    });

    if (i < 3) {
      proj.layoutObjects.push({
        id: `conv_${i + 1}_${i + 2}`,
        name: `Sensor Belt ${i + 1}-${i + 2}`,
        kind: 'conveyor',
        category: 'conveyor_belt',
        templateId: 'tpl_conveyor_belt',
        productionLineId: 'line_p2p',
        connectedToIds: [`m_${i + 2}`],
        geometry: {
          position: { x: x + 2.5, y: 0, z: 8 },
          dimensions: { length: 3.0, width: 0.75, height: 0.85 },
          rotationDeg: 0,
          clearanceM: 0.2,
        },
        operations: {
          processingTimeSec: 0,
          setupTimeSec: 0,
          loadingTimeSec: 0,
          unloadingTimeSec: 0,
          capacity: 4,
          availability: 1,
          requiredOperators: 0,
          speedMps: 0.25,
          productSpacingM: 0.15,
          direction: 1,
        },
        rendering: { color: '#334155', visible: true, locked: false, layer: 'conveyors' },
      });
    }
  }

  const routeStageIds = proj.stages.map((s) => s.id);
  proj.products = [
    {
      ...proj.products[0],
      id: 'p_cab',
      routeStageIds,
      entryStageIds: [routeStageIds[0]],
      targetQuantity: 180,
      dimensions: { length: 0.55, width: 0.42, height: 0.35 },
    },
  ];
  proj.routes = [{ id: 'r_p2p', name: 'Main', productId: 'p_cab', stageIds: routeStageIds }];
  proj.simulationConfig = {
    ...proj.simulationConfig,
    durationSec: 3600,
    warmupSec: 0,
    arrivalIntervalSec: 20,
    maxPlannedUnits: 180,
    enableBreakdowns: false,
    shifts: [{ id: 's1', name: '1h', startSec: 0, durationSec: 3600, breaks: [] }],
    maintenanceWindows: [],
  };

  const res = new DiscreteEventSimulationEngine(proj).runToCompletion();
  // 3 conveyors * (2.7m / 0.25m/s = 10.8s) + 1.6s direct transfer = ~34s total transport time
  assert.ok(
    res.kpis.avgTransportTimeSec > 25 && res.kpis.avgTransportTimeSec < 50,
    `Expected physical transport time ~34s across 3x3m belts, got ${res.kpis.avgTransportTimeSec.toFixed(1)}s`
  );
  assert.ok(
    res.kpis.goodUnits >= 170,
    `Expected near-full 1h throughput (~173 units at 20s cycle), got ${res.kpis.goodUnits}`
  );
});

test('migrateProjectSchema auto-repairs missing structural arrays, rendering defaults, and scenario overrides on external JSON imports', () => {
  const broken = structuredClone(createDesertAirCoolerProject()) as unknown as Record<string, unknown>;
  const los = broken.layoutObjects as Array<Record<string, unknown>>;
  delete los[0].connectedToIds;
  delete los[0].rendering;
  const sts = broken.stages as Array<Record<string, unknown>>;
  delete sts[0].predecessorIds;
  delete sts[0].successorIds;
  const wrks = broken.workers as Array<Record<string, unknown>>;
  delete wrks[0].assignedStageIds;
  const rts = broken.routes as Array<Record<string, unknown>>;
  delete rts[0].stageIds;
  broken.scenarios = [{ id: 'sc_partial', name: 'Partial External Scenario' }];

  const repaired = migrateProjectSchema(broken);
  assert.ok(Array.isArray(repaired.layoutObjects[0].connectedToIds));
  assert.equal(repaired.layoutObjects[0].rendering.visible, true);
  assert.ok(Array.isArray(repaired.stages[0].predecessorIds));
  assert.ok(Array.isArray(repaired.stages[0].successorIds));
  assert.ok(Array.isArray(repaired.workers[0].assignedStageIds));
  assert.ok(Array.isArray(repaired.routes[0].stageIds));
  assert.equal(repaired.scenarios.length, 1);
  assert.equal(repaired.scenarios[0].isBaseline, false);
  assert.equal(typeof repaired.scenarios[0].overrides.workerCount, 'number');
  assert.ok(repaired.scenarios[0].overrides.shiftDurationSec > 0);
  assert.ok(repaired.scenarios[0].overrides.conveyorSpeedMps > 0);
});


