import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ratchetTest } from './helpers/ratchet';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { createMegaFactoryReferenceProject } from '../src/data/megaFactoryReferenceProject';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import { mergeValidationIssues, validateProject } from '../src/simulation/validator';
import { auditProjectTiming } from '../src/simulation/timeAuditService';
import { runReplicatedStudy } from '../src/engineering/monteCarloEngine';
import { buildKpiCsv, buildKpiPdfDocument, buildStageTableCsv } from '../src/utils/reportExporter';
import { buildProjectFromCadGeometry, parseDxfToProject, parseSvgToProject } from '../src/engineering/cadLayoutImporter';
import { parsePdfLayoutToProject } from '../src/engineering/pdfLayoutImporter';
import { extractGeometryFromDwgDatabase, parseDwgBinaryToProject } from '../src/engineering/dwgRealParser';
import { auditProjectAndSimulationIntegrity } from '../src/engineering/aiAuditEngine';
import { finalizeSimulationResult } from '../src/simulation/resultFinalizer';
import { runFullSimulationInWorker } from '../src/simulation/workerClient';
import type { DwgDatabase } from '@mlightcad/libredwg-web';
import type { ProductDefinition, ProductEntityState, ProjectData, ValidationIssue } from '../src/types/project';

const HATCHES_DXF_PATH = path.resolve(process.cwd(), 'tests/fixtures/hatches_2.dxf');
const PLANT_12_DXF_PATH = path.resolve(process.cwd(), 'tests/fixtures/plant_12_machines.dxf');
const CELL_SVG_PATH = path.resolve(process.cwd(), 'tests/fixtures/cell_mm.svg');
const SAMPLE_2000_DWG_PATH = path.resolve(process.cwd(), 'tests/fixtures/sample_2000.dwg');
const PLANT_FLOORPLAN_PDF_PATH = path.resolve(process.cwd(), 'tests/fixtures/plant_floorplan.pdf');

function readFileArrayBuffer(filePath: string): ArrayBuffer {
  const buf = fs.readFileSync(filePath);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function makeTwoProductProject(opts: {
  changeoverSec?: number;
  dispatching?: ProjectData['simulationConfig']['dispatchingRule'];
  bufferCap?: number;
  sequenceOnlyFirst?: boolean;
} = {}): ProjectData {
  const p = createDesertAirCoolerProject();
  const p1 = p.products[0];
  const p2: ProductDefinition = {
    ...structuredClone(p1),
    id: 'prod_desert_cooler_b',
    code: 'DAC-6000',
    name: 'Desert Air Cooler 60L',
    targetQuantity: 50000,
    routeStageIds: [...p1.routeStageIds],
  };
  p.products.push(p2);
  p.routes.push({
    id: 'route_cooler_b',
    name: 'Route B',
    productId: p2.id,
    stageIds: [...p1.routeStageIds],
  });
  const co = opts.changeoverSec ?? 60;
  p.simulationConfig.dispatchingRule = opts.dispatching ?? 'round_robin';
  p.simulationConfig.changeoverMatrix = [
    { fromProductId: p1.id, toProductId: p2.id, changeoverTimeSec: co },
    { fromProductId: p2.id, toProductId: p1.id, changeoverTimeSec: co },
  ];
  if (opts.sequenceOnlyFirst) {
    p.simulationConfig.productSequence = [p1.id];
  }
  if (opts.bufferCap !== undefined) {
    for (const s of p.stages) s.bufferCapacity = opts.bufferCap;
  }
  return p;
}

// ---------------------------------------------------------------------------
// T-01 (Findings 3 & 14): Two active products keep producing across all buffer sizes
// ---------------------------------------------------------------------------
ratchetTest('T-01', 'two-active-products-keep-producing', () => {
  const variants: Array<{ label: string; proj: ProjectData; expectedGood: number }> = [
    { label: 'round_robin default buffers (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'round_robin' }), expectedGood: 406 },
    { label: 'weighted_mix (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'weighted_mix' }), expectedGood: 406 },
    { label: 'product_priority (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'product_priority' }), expectedGood: 406 },
    { label: 'fixed_sequence naming 1 product (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'fixed_sequence', sequenceOnlyFirst: true }), expectedGood: 418 },
    { label: 'round_robin buffer=6 (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'round_robin', bufferCap: 6 }), expectedGood: 406 },
    { label: 'round_robin buffer=10 (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'round_robin', bufferCap: 10 }), expectedGood: 398 },
    { label: 'round_robin buffer=12 (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'round_robin', bufferCap: 12 }), expectedGood: 398 },
    { label: 'round_robin 150s CO (Finding 14)', proj: makeTwoProductProject({ changeoverSec: 150, dispatching: 'round_robin' }), expectedGood: 382 },
  ];

  for (const v of variants) {
    const res = new DiscreteEventSimulationEngine(v.proj).runToCompletion();
    assert.equal(
      res.kpis.goodUnits,
      v.expectedGood,
      `[${v.label}] pinned goodUnits changed: expected ${v.expectedGood}, got ${res.kpis.goodUnits} (wip=${res.kpis.currentWip}, events=${res.totalEventsExecuted})`
    );
    assert.equal(
      res.kpis.currentWip > 0 && res.kpis.goodUnits === 0,
      false,
      `[${v.label}] deadlocked with wip=${res.kpis.currentWip} and 0 good units`
    );
    assert.equal(
      Boolean(res.stallWarnings?.some((s) => s.stageId === 'stg_8_packing' && s.kind === 'batch_starved')),
      false,
      `[${v.label}] must not misdiagnose a healthy two-product run as batch_starved at Packing`
    );
  }
});

// ---------------------------------------------------------------------------
// T-02 (Finding 4): Midnight-crossing shift repeats across 168 h
// ---------------------------------------------------------------------------
ratchetTest('T-02', 'midnight-crossing-shift-repeats', () => {
  const make3Shift = (starts: [number, number, number]) => {
    const p = createDesertAirCoolerProject();
    p.simulationConfig.durationSec = 168 * 3600;
    p.simulationConfig.maxPlannedUnits = 50000;
    p.products[0].targetQuantity = 50000;
    p.workers.forEach((w) => { w.shiftId = ''; });
    p.simulationConfig.shifts = [
      { id: 'sh_1', name: 'Shift 1', startSec: starts[0], durationSec: 28800, breaks: [] },
      { id: 'sh_2', name: 'Shift 2', startSec: starts[1], durationSec: 28800, breaks: [] },
      { id: 'sh_3', name: 'Shift 3', startSec: starts[2], durationSec: 28800, breaks: [] },
    ];
    return p;
  };

  const controlRes = new DiscreteEventSimulationEngine(make3Shift([0, 28800, 57600])).runToCompletion();
  const crossingRes = new DiscreteEventSimulationEngine(make3Shift([21600, 50400, 79200])).runToCompletion();

  assert.equal(crossingRes.kpis.calendarSummary?.dailyPatternRepeated, true, 'Crossing pattern must set dailyPatternRepeated=true');
  assert.equal(crossingRes.kpis.calendarSummary?.shiftStartsLogged, 21, `Expected 21 shift starts, got ${crossingRes.kpis.calendarSummary?.shiftStartsLogged}`);
  assert.ok(
    Math.abs((crossingRes.kpis.scheduledProductionTimeSec ?? 0) - 168 * 3600) < 120,
    `Expected ~168h scheduled, got ${(crossingRes.kpis.scheduledProductionTimeSec ?? 0) / 3600}h`
  );
  const diffPct = Math.abs(crossingRes.kpis.goodUnits - controlRes.kpis.goodUnits) / Math.max(1, controlRes.kpis.goodUnits);
  assert.ok(
    diffPct <= 0.02,
    `Crossing goodUnits (${crossingRes.kpis.goodUnits}) must be within 2% of control (${controlRes.kpis.goodUnits}), diff=${(diffPct * 100).toFixed(2)}%`
  );
});

// ---------------------------------------------------------------------------
// T-03 (Finding 5): Theoretical capacity, Performance, OEE & unitsPerShift stay consistent across horizons
// ---------------------------------------------------------------------------
ratchetTest('T-03', 'theoretical-capacity-is-a-property-of-the-line', () => {
  const runHorizon = (hours: number) => {
    const p = createDesertAirCoolerProject();
    p.simulationConfig.durationSec = hours * 3600;
    return new DiscreteEventSimulationEngine(p).runToCompletion();
  };
  const r8 = runHorizon(8);
  const r24 = runHorizon(24);
  const r168 = runHorizon(168);

  const th8 = r8.kpis.theoreticalThroughputPerHour ?? 0;
  const th24 = r24.kpis.theoreticalThroughputPerHour ?? 0;
  const th168 = r168.kpis.theoreticalThroughputPerHour ?? 0;

  assert.ok(Math.abs(th8 - 60) < 0.2, `Expected 8h theoretical ~60 u/h, got ${th8}`);
  assert.ok(Math.abs(th24 - th8) < 0.05, `24h theoretical (${th24}) must match 8h (${th8})`);
  assert.ok(Math.abs(th168 - th8) < 0.05, `168h theoretical (${th168}) must match 8h (${th8})`);

  // Performance, OEE, and unitsPerShift must remain line-consistent across 8h / 24h / 168h (no 17.62% OEE or 79.29 units/shift collapse)
  assert.ok((r8.kpis.performancePct ?? 0) >= 95 && (r8.kpis.performancePct ?? 0) <= 100, `8h perf=${r8.kpis.performancePct}`);
  assert.ok((r24.kpis.performancePct ?? 0) >= 95 && (r24.kpis.performancePct ?? 0) <= 100, `24h perf=${r24.kpis.performancePct}`);
  assert.ok((r168.kpis.performancePct ?? 0) >= 95 && (r168.kpis.performancePct ?? 0) <= 100, `168h perf=${r168.kpis.performancePct}`);
  assert.ok((r168.kpis.oeePct ?? 0) >= 90 && (r168.kpis.oeePct ?? 0) <= 98, `168h OEE must stay ~91–96% (got ${r168.kpis.oeePct})`);
  assert.ok(r168.kpis.unitsPerShift >= 400 && r168.kpis.unitsPerShift <= 445, `168h unitsPerShift must stay ~412–430 (not 79.29), got ${r168.kpis.unitsPerShift}`);
});

// ---------------------------------------------------------------------------
// T-04 (Findings 10 & 31): Warm-up derived figures use observed window & warmup >= horizon refused
// ---------------------------------------------------------------------------
ratchetTest('T-04', 'warmup-derived-figures-use-the-observed-window', () => {
  // Case 1: 8h with 3,600s warm-up
  const p1 = createDesertAirCoolerProject();
  p1.simulationConfig.warmupSec = 3600;
  const r1 = new DiscreteEventSimulationEngine(p1).runToCompletion();
  assert.equal(r1.kpis.calendarTimeSec, 28800, `calendarTimeSec must stay 28800 on an 8h run, got ${r1.kpis.calendarTimeSec}`);
  assert.ok(
    r1.kpis.productionAttainmentPct > 65 && r1.kpis.productionAttainmentPct < 75,
    `Observed-window attainment should be ~69.3%, got ${r1.kpis.productionAttainmentPct}`
  );

  // Case 2: two shifts (16h) with 28,800s warm-up (1 full shift warmed up, 1 shift observed)
  const p2 = createDesertAirCoolerProject();
  p2.simulationConfig.durationSec = 16 * 3600;
  p2.simulationConfig.warmupSec = 28800;
  p2.simulationConfig.maxPlannedUnits = 5000;
  p2.products[0].targetQuantity = 5000;
  p2.workers.forEach((w) => { w.shiftId = ''; });
  p2.simulationConfig.shifts = [
    { id: 'sh_a', name: 'Shift A', startSec: 0, durationSec: 28800, breaks: [] },
    { id: 'sh_b', name: 'Shift B', startSec: 28800, durationSec: 28800, breaks: [] },
  ];
  const r2 = new DiscreteEventSimulationEngine(p2).runToCompletion();
  assert.ok(
    Math.abs(r2.kpis.unitsPerShift - r2.kpis.goodUnits) < 5,
    `With 1 of 2 shifts observed, unitsPerShift (${r2.kpis.unitsPerShift}) must divide by 1 observed shift, not 2 (good=${r2.kpis.goodUnits})`
  );

  // Case 3 (Finding 31): warm-up equal to horizon must be refused by validator
  const pEq = createDesertAirCoolerProject();
  pEq.simulationConfig.warmupSec = pEq.simulationConfig.durationSec;
  const eqIssues = validateProject(pEq);
  assert.ok(
    eqIssues.some((i) => i.severity === 'error' || i.blocking),
    'Warm-up equal to horizon (28,800s == 28,800s) must raise a blocking validation error'
  );
});

// ---------------------------------------------------------------------------
// T-05 (Finding 11): Warm-up boundary does not exceed 100% Performance
// ---------------------------------------------------------------------------
ratchetTest('T-05', 'warmup-boundary-does-not-exceed-100pc', () => {
  const p = createDesertAirCoolerProject();
  p.simulationConfig.warmupSec = 3600;
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  assert.ok(
    (r.kpis.performancePct ?? 0) <= 100.0,
    `Warm-up boundary must not push Performance > 100%, got ${r.kpis.performancePct}%`
  );
  assert.equal(r.kpis.performanceAnomaly, false, 'Warm-up boundary must not trigger performanceAnomaly');
  assert.equal(r.steadyStateSummary?.performanceAnomaly, false);
});

// ---------------------------------------------------------------------------
// T-06 (Finding 12): Performance numerator equals units processed at the constraint (upstream scrap excluded)
// ---------------------------------------------------------------------------
ratchetTest('T-06', 'performance-is-measured-at-the-constraint', () => {
  // Inject 15% scrap at upstream OP-10 (Base Assembly) so total line inputs + scrap exceed constraint capacity
  // If Performance erroneously used (good + totalScrap), it would exceed 106% (>100%).
  const p = createDesertAirCoolerProject();
  p.stages[0].scrapRate = 0.15;
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  assert.ok(r.kpis.defectiveUnits >= 60, `Expected significant upstream scrap (>=60), got ${r.kpis.defectiveUnits}`);

  const bnId = r.kpis.bottleneckStageId;
  const bnResource = (r.resourceAnalytics ?? []).find((ro) => ro.stageId === bnId);
  assert.ok(bnResource, `Expected bottleneck resource OEE entry for ${bnId}`);

  const theoUph = r.kpis.theoreticalThroughputPerHour ?? 60;
  const idealCycle = theoUph > 0 ? 3600 / theoUph : 60;
  const opTimeSec = r.kpis.operatingTimeSec ?? 27000;
  const wrongAllScrapPerf = ((r.kpis.goodUnits + r.kpis.defectiveUnits) * idealCycle / opTimeSec) * 100;
  const constraintBasisPerf = (bnResource!.processedCount * idealCycle / opTimeSec) * 100;

  assert.ok(wrongAllScrapPerf > 102, `Sanity: upstream-scrap-inflated formula would be ${wrongAllScrapPerf.toFixed(2)}% > 102%`);
  assert.ok(
    (r.kpis.performancePct ?? 0) <= 100.0,
    `Constraint-basis Performance must be <= 100%, got ${r.kpis.performancePct}%`
  );
  assert.ok(
    Math.abs((r.kpis.performancePct ?? 0) - constraintBasisPerf) <= 1.0,
    `Performance (${r.kpis.performancePct?.toFixed(2)}%) must equal constraint processed count formula (${constraintBasisPerf.toFixed(2)}%), NOT upstream-inflated (${wrongAllScrapPerf.toFixed(2)}%)`
  );
  assert.equal(r.kpis.performanceAnomaly, false);
});

// ---------------------------------------------------------------------------
// T-07 (Findings 13 & 14): Changeover time is a measured non-zero line time with explicit labels
// ---------------------------------------------------------------------------
ratchetTest('T-07', 'changeover-time-is-a-time', () => {
  // 300s alternating -> refused by changeover gate
  const p300 = makeTwoProductProject({ changeoverSec: 300, dispatching: 'round_robin' });
  const v300 = validateProject(p300);
  assert.ok(
    v300.some((i) => i.code === 'CHANGEOVER_EXCEEDS_HORIZON'),
    '300s alternating on 27,000s shift must trigger CHANGEOVER_EXCEEDS_HORIZON'
  );

  // 1,800s alternating -> line changeover time is strictly positive AND strictly below horizon
  const p1800 = makeTwoProductProject({ changeoverSec: 1800, dispatching: 'round_robin' });
  const r1800 = new DiscreteEventSimulationEngine(p1800).runToCompletion();
  const sched = r1800.kpis.scheduledProductionTimeSec ?? 27000;
  const lineCoSec = r1800.kpis.totalChangeoverTimeSec ?? 0;
  const perStageSum = r1800.kpis.perStageChangeoverSumSec ?? 0;
  assert.ok(lineCoSec > 0, `totalChangeoverTimeSec must be > 0 when switching occurs, got ${lineCoSec}`);
  assert.ok(
    lineCoSec < sched,
    `totalChangeoverTimeSec (${lineCoSec}) must be measured line switching time, not clamped to horizon (${sched})`
  );
  assert.ok(
    perStageSum >= lineCoSec,
    `perStageChangeoverSumSec (${perStageSum}) must be >= line switching time (${lineCoSec})`
  );

  // Verify Analytics UI labels both line switching time and per-stage sum clearly
  const analyticsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/modules/AnalyticsModule.tsx'), 'utf8');
  assert.ok(
    analyticsSrc.includes('totalChangeoverTimeSec') && analyticsSrc.includes('perStageChangeoverSumSec'),
    'Analytics UI must display both line switching time and per-stage changeover sum separately'
  );
});

// ---------------------------------------------------------------------------
// T-08 (Finding 8): Little's law closes on one calendar window
// ---------------------------------------------------------------------------
ratchetTest('T-08', 'little-law-closes-on-one-window', () => {
  // Balanced two-shift 168h
  const p2 = createDesertAirCoolerProject();
  p2.simulationConfig.durationSec = 168 * 3600;
  p2.simulationConfig.maxPlannedUnits = 50000;
  p2.products[0].targetQuantity = 50000;
  p2.workers.forEach((w) => { w.shiftId = ''; });
  p2.simulationConfig.shifts = [
    { id: 'sh_1', name: 'S1', startSec: 0, durationSec: 28800, breaks: [] },
    { id: 'sh_2', name: 'S2', startSec: 28800, durationSec: 28800, breaks: [] },
  ];
  const r2 = new DiscreteEventSimulationEngine(p2).runToCompletion();
  const ll2 = r2.kpis.littleLawAudit!;
  assert.ok(ll2, 'Expected littleLawAudit');
  assert.ok(
    Math.abs(ll2.gapPct) < 12,
    `Two-shift 168h Little's Law gap must equal boundary residual (~ -9% to 0%), not +46.49% (got ${ll2.gapPct.toFixed(2)}%)`
  );
  assert.ok(
    ll2.reasonEn && /\d+\s+units?/i.test(ll2.reasonEn),
    `Boundary residual must state unfinished inventory in units, got: ${ll2.reasonEn}`
  );
  // Check lambda * W consistency on the same window (168h calendar)
  const expectedImplied = (r2.kpis.goodUnits / (168 * 3600)) * r2.kpis.avgLeadTimeSec;
  assert.ok(
    Math.abs(ll2.impliedWipFromGoodRate - expectedImplied) < 0.25,
    `Little's Law implied WIP (${ll2.impliedWipFromGoodRate.toFixed(2)}) must be computed on the same 168h calendar window (${expectedImplied.toFixed(2)})`
  );

  // Reference mega-factory 168h
  const ref = createMegaFactoryReferenceProject();
  ref.simulationConfig.durationSec = 168 * 3600;
  const rRef = new DiscreteEventSimulationEngine(ref).runToCompletion();
  const llRef = rRef.kpis.littleLawAudit!;
  assert.ok(
    Math.abs(llRef.gapPct) < 15,
    `Reference 168h Little's Law gap must not explode to +174.38% (got ${llRef.gapPct.toFixed(2)}%)`
  );
});

// ---------------------------------------------------------------------------
// T-09 (Finding 9): Staffing that cannot start a stage is refused
// ---------------------------------------------------------------------------
ratchetTest('T-09', 'staffing-that-cannot-start-a-stage-is-refused', () => {
  const p = createDesertAirCoolerProject();
  // Electrical Wiring requires 2 operators; delete Operator 04 (Wiring B)
  p.workers = p.workers.filter((w) => !/Wiring B|Operator 04/i.test(w.name) && w.id !== 'wrk_4');
  const issues = validateProject(p);
  const blocking = issues.filter((i) => i.blocking || i.severity === 'error');
  assert.ok(
    blocking.some((i) => /Electrical Wiring|operator|staff/i.test(i.message)),
    `Expected blocking staffing finding naming Electrical Wiring, got: ${issues.map((i) => `${i.code}(${i.severity}/${i.blocking})`).join(', ')}`
  );
});

// ---------------------------------------------------------------------------
// T-10 (Finding 15): No machines is refused by the engine
// ---------------------------------------------------------------------------
ratchetTest('T-10', 'no-machines-is-refused-by-the-engine', () => {
  // Case 1: Delete every machine and workstation, keep 8 stages and routes
  const p1 = createDesertAirCoolerProject();
  p1.layoutObjects = p1.layoutObjects.filter((o) => o.kind !== 'machine' && o.kind !== 'workstation');
  const r1 = new DiscreteEventSimulationEngine(p1).runToCompletion();
  assert.equal(r1.kpis.goodUnits, 0, `Plant with 0 machines/workstations must not fabricate units (got ${r1.kpis.goodUnits})`);

  // Case 2: Keep only conveyor + stages
  const p2 = createDesertAirCoolerProject();
  p2.layoutObjects = p2.layoutObjects.filter((o) => o.kind === 'conveyor');
  const r2 = new DiscreteEventSimulationEngine(p2).runToCompletion();
  assert.equal(r2.kpis.goodUnits, 0, `Conveyor-only plant with stages must not fabricate units (got ${r2.kpis.goodUnits})`);
});

// ---------------------------------------------------------------------------
// T-11 (Finding 30): Empty plant has no theoretical capacity
// ---------------------------------------------------------------------------
ratchetTest('T-11', 'empty-plant-has-no-capacity', () => {
  const p = createDesertAirCoolerProject();
  p.layoutObjects = p.layoutObjects.filter((o) => o.kind === 'conveyor');
  p.stages = [];
  p.products.forEach((pr) => { pr.routeStageIds = []; });
  p.routes = [];
  const audit = auditProjectTiming(p);
  assert.equal(audit.effectiveTheoreticalThroughputPerHour, 0, `Empty plant capacity must be 0, got ${audit.effectiveTheoreticalThroughputPerHour}`);
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  assert.equal(r.kpis.theoreticalThroughputPerHour, 0, `Result theoreticalThroughputPerHour must be 0, got ${r.kpis.theoreticalThroughputPerHour}`);
  assert.equal(r.kpis.goodUnits, 0);
});

// ---------------------------------------------------------------------------
// T-12 (Finding 7): DXF import places exact detected count & records exact filter drops
// ---------------------------------------------------------------------------
ratchetTest('T-12', 'dxf-import-places-what-it-reports', () => {
  const dxfText = fs.readFileSync(HATCHES_DXF_PATH, 'utf8');
  const res = parseDxfToProject(dxfText, 'hatches_2.dxf');
  const placedCount = res.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation').length;
  assert.equal(res.machineCount, 3, `Expected exact 3 placed machines in hatches_2.dxf, got ${res.machineCount}`);
  assert.equal(res.machineCount, placedCount, 'Reported machineCount must equal placed count');
  const meta = res.project.cadImportMeta;
  assert.ok(meta, 'Expected cadImportMeta on DXF import');
  assert.equal(meta!.droppedItemCount, 1, `Expected exact 1 tiny (<0.4m) drop, got ${meta!.droppedItemCount}`);
  assert.equal(meta!.totalDetectedItems, 4, `Expected exact 4 detected items, got ${meta!.totalDetectedItems}`);

  // Larger real 12-equipment DXF fixture ($INSUNITS=6 meters, HATCH excluded)
  const plantDxf = fs.readFileSync(PLANT_12_DXF_PATH, 'utf8');
  const plantRes = parseDxfToProject(plantDxf, 'plant_12_machines.dxf');
  const plantPlacedMachines = plantRes.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation').length;
  assert.equal(plantRes.project.layoutObjects.length, 12, `Expected exact 12 equipment objects from plant_12_machines.dxf, got ${plantRes.project.layoutObjects.length}`);
  assert.equal(plantRes.machineCount, plantPlacedMachines);
  assert.equal(plantRes.detectedUnit, 'm');
  assert.equal(plantRes.project.cadImportMeta?.droppedItemCount ?? 0, 0);
});

// ---------------------------------------------------------------------------
// T-13 (Finding 7): Real binary AutoCAD 2000 DWG parsed via LibreDWG WASM + partial drop blocking
// ---------------------------------------------------------------------------
ratchetTest('T-13', 'dwg-import-places-what-it-reports', async () => {
  // 1. Parse genuine AutoCAD 2000 binary .dwg file through real LibreDWG WASM
  const realDwgAb = readFileArrayBuffer(SAMPLE_2000_DWG_PATH);
  const realRes = await parseDwgBinaryToProject({
    arrayBuffer: realDwgAb,
    fileName: 'sample_2000.dwg',
  });
  const realPlaced = realRes.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation').length;
  assert.equal(realRes.dwgVersion, 'AutoCAD 2000', `Expected AutoCAD 2000 binary header, got ${realRes.dwgVersion}`);
  assert.equal(realRes.machineCount, realPlaced, 'Real DWG reported machineCount must equal placed count');
  assert.equal(realPlaced, 2, `Real sample_2000.dwg must place exact 2 station geometries, got ${realPlaced}`);
  assert.equal(realRes.project.factory.lengthM, 7, `Expected 7m hall length for sample_2000.dwg, got ${realRes.project.factory.lengthM}`);
  assert.equal(realRes.project.factory.widthM, 6, `Expected 6m hall width for sample_2000.dwg, got ${realRes.project.factory.widthM}`);
  for (const obj of realRes.project.layoutObjects) {
    assert.ok(!/Jen teksto|cxu ne|\?/i.test(obj.name), `Prose annotation leaked into DWG object name: "${obj.name}"`);
  }
  assert.equal(realRes.project.cadImportMeta?.sourceFileName, 'sample_2000.dwg');
  assert.equal(realRes.project.cadImportMeta?.sourceFileHash?.length, 64);

  // 2. Partial DWG database with exactly 1 valid machine + 2 tiny (<0.4m) filtered items -> exact drop count = 2 & blocking TRUNCATED_CAD_IMPORT
  const db = {
    header: { INSUNITS: 6 },
    tables: {
      BLOCK_RECORD: { entries: [{ name: '*Model_Space' }] },
      LAYER: { entries: [{ name: 'EQUIP', off: false, frozen: false }] },
    },
    entities: [
      { type: 'LWPOLYLINE', layer: 'WALLS', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 15 }, { x: 0, y: 15 }] },
      { type: 'LWPOLYLINE', layer: 'EQUIP', flag: 1, vertices: [{ x: 4, y: 5 }, { x: 7, y: 5 }, { x: 7, y: 7 }, { x: 4, y: 7 }] },
      { type: 'LWPOLYLINE', layer: 'EQUIP', flag: 1, vertices: [{ x: 9, y: 5 }, { x: 9.2, y: 5 }, { x: 9.2, y: 5.2 }, { x: 9, y: 5.2 }] },
      { type: 'LWPOLYLINE', layer: 'EQUIP', flag: 1, vertices: [{ x: 11, y: 5 }, { x: 11.15, y: 5 }, { x: 11.15, y: 5.15 }, { x: 11, y: 5.15 }] },
    ],
  } as unknown as DwgDatabase;
  const geom = extractGeometryFromDwgDatabase(db);
  const res = buildProjectFromCadGeometry({
    name: 'sample_2000_partial',
    sourceFileName: 'sample_2000_partial.dwg',
    rawBoxes: geom.rawBoxes,
    rawTexts: geom.rawTexts,
    unitScaleToMeters: geom.unitScaleToMeters,
    detectedUnit: geom.detectedUnit,
    format: 'dwg',
  });
  const placed = res.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation').length;
  assert.equal(res.machineCount, 1);
  assert.equal(res.machineCount, placed);
  assert.equal(res.project.cadImportMeta?.droppedItemCount, 2, `Expected exact 2 dropped tiny items, got ${res.project.cadImportMeta?.droppedItemCount}`);
  assert.equal(res.project.cadImportMeta?.totalDetectedItems, 3, `Expected exact 3 detected items, got ${res.project.cadImportMeta?.totalDetectedItems}`);
  const issues = validateProject(res.project);
  assert.ok(
    issues.some((i) => i.code === 'TRUNCATED_CAD_IMPORT' && (i.blocking || i.severity === 'error')),
    'Partial DWG import with dropped items must block until accepted in writing'
  );
});

// ---------------------------------------------------------------------------
// T-14 (Finding 6): Real PDF file fixture reports exact built count unconditionally + scale override updates note
// ---------------------------------------------------------------------------
ratchetTest('T-14', 'pdf-import-reports-what-it-built', async () => {
  const buf = readFileArrayBuffer(PLANT_FLOORPLAN_PDF_PATH);
  const res = await parsePdfLayoutToProject({
    arrayBuffer: buf,
    fileName: 'plant_floorplan.pdf',
  });
  const actualMachines = res.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation').length;
  assert.equal(actualMachines, 16, `Expected exact 16 machines built from plant_floorplan.pdf, got ${actualMachines}`);
  assert.equal(res.project.factory.lengthM, 55, `Expected exact 55m hall length from plant_floorplan.pdf, got ${res.project.factory.lengthM}`);
  assert.equal(res.project.factory.widthM, 34, `Expected exact 34m hall width from plant_floorplan.pdf, got ${res.project.factory.widthM}`);
  assert.equal(res.machineCount, actualMachines);

  // UNCONDITIONAL claimed-vs-built check (audit §5.2: no `if (m)` guard!)
  const noteJoined = res.notesEn.join(' ');
  const m = noteJoined.match(/(\d+)\s+machines/i);
  assert.ok(m, `PDF summary note must explicitly state built machine count, got: "${noteJoined}"`);
  assert.equal(
    Number(m![1]),
    actualMachines,
    `PDF summary claimed ${m![1]} machines when ${actualMachines} were actually built`
  );

  const importNotesJoined = (res.project.importNotes ?? []).join(' ');
  assert.ok(
    (res.project.importNotes?.length ?? 0) > 0 &&
      /page\s+\d+/i.test(importNotesJoined) &&
      /scale|unscaled/i.test(importNotesJoined),
    `PDF import must populate project.importNotes with scale basis & page used (got: "${importNotesJoined}")`
  );
  assert.equal(res.project.cadImportMeta?.sourceFileName, 'plant_floorplan.pdf');
  assert.equal(res.project.cadImportMeta?.sourceFileHash?.length, 64);

  // Re-importing with explicit scale 1:250 must change the scale basis note
  const resExplicit = await parsePdfLayoutToProject({
    arrayBuffer: readFileArrayBuffer(PLANT_FLOORPLAN_PDF_PATH),
    fileName: 'plant_floorplan.pdf',
    scaleDenominator: 250,
  });
  const explicitNotes = [...resExplicit.notesEn, ...(resExplicit.project.importNotes ?? [])].join(' ');
  assert.ok(/1:250/.test(explicitNotes), `Re-import with scale 1:250 must record 1:250 in notes: "${explicitNotes}"`);
});

// ---------------------------------------------------------------------------
// T-15 (Finding 7): Partial import cannot produce a result and names drop count
// ---------------------------------------------------------------------------
ratchetTest('T-15', 'partial-import-cannot-produce-a-result', () => {
  const dxfText = fs.readFileSync(HATCHES_DXF_PATH, 'utf8');
  const res = parseDxfToProject(dxfText, 'hatches_2.dxf');
  const issues = validateProject(res.project);
  const trunc = issues.find((i) => i.code === 'TRUNCATED_CAD_IMPORT' && (i.blocking || i.severity === 'error'));
  assert.ok(trunc, 'Partial DXF import with importer-filter drop must raise blocking TRUNCATED_CAD_IMPORT');
  assert.ok(/1\s+detected/i.test(trunc!.message), `Blocking finding must name the drop count: "${trunc!.message}"`);
});

// ---------------------------------------------------------------------------
// T-16 (Finding 25): Imported project carries full provenance + two-result-paths parity
// ---------------------------------------------------------------------------
ratchetTest('T-16', 'imported-project-carries-provenance', async () => {
  const dxfText = fs.readFileSync(HATCHES_DXF_PATH, 'utf8');
  const res = parseDxfToProject(dxfText, 'hatches_2.dxf');
  res.project.operatorName = 'Eng. Mina Khairat';
  assert.ok(res.project.provenanceRecord, 'Imported project must carry project.provenanceRecord');
  assert.equal(res.project.provenanceRecord!.sourceFileName, 'hatches_2.dxf');
  assert.equal(res.project.provenanceRecord!.sourceFileHash?.length, 64);
  assert.ok(res.project.provenanceRecord!.scaleBasis, 'provenanceRecord must state scaleBasis');
  assert.ok(res.project.provenanceRecord!.format === 'dxf', 'provenanceRecord must state format');

  // Accept drop in writing so we can run both execution paths and compare their artefacts
  res.project.cadImportMeta!.acceptedDropCount = res.project.cadImportMeta!.droppedItemCount;
  const workerOut = await runFullSimulationInWorker(structuredClone(res.project));
  const directSim = finalizeSimulationResult(
    structuredClone(res.project),
    new DiscreteEventSimulationEngine(structuredClone(res.project)).runToCompletion()
  );
  assert.ok(workerOut.result.provenanceRecord, 'workerClient path must attach provenanceRecord');
  assert.ok(workerOut.result.replicatedSummary, 'workerClient path must attach replicatedSummary');
  assert.equal(workerOut.result.provenanceRecord!.sourceFileName, directSim.provenanceRecord!.sourceFileName);
  assert.equal(workerOut.result.provenanceRecord!.sourceFileHash, directSim.provenanceRecord!.sourceFileHash);
  assert.equal(workerOut.result.provenanceRecord!.seed, directSim.provenanceRecord!.seed);
  assert.equal(workerOut.result.provenanceRecord!.operatorName, 'Eng. Mina Khairat');

  const stageCsv = buildStageTableCsv(res.project, directSim, false);
  const kpiCsv = buildKpiCsv(res.project, directSim, false);
  assert.equal(stageCsv.includes('Source=Manual (N/A)'), false, 'Imported project Stage CSV must not print Source=Manual (N/A)');
  assert.ok(stageCsv.includes('hatches_2.dxf'), 'Stage CSV must print source filename');
  assert.ok(kpiCsv.includes('hatches_2.dxf'), 'KPI CSV must print source filename');

  const doc = await buildKpiPdfDocument(res.project, directSim, { orientation: 'landscape', paperSize: 'a4', isAr: false });
  const pdfTxt = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  assert.ok(pdfTxt.includes('hatches_2.dxf'), 'KPI PDF must print source filename');
  assert.ok(pdfTxt.includes('Eng. Mina Khairat'), 'KPI PDF must print operator name');
});

// ---------------------------------------------------------------------------
// T-17 (Finding 22): Imported stations are not named after CAD entity types or title blocks
// ---------------------------------------------------------------------------
ratchetTest('T-17', 'imported-stations-are-named-for-what-they-are', async () => {
  const badNames = /(?:POLYLINE\s+OUTLINE|OUTLINE\s+OF\s+SEPARATE\s+ENTITIES|MAG\s+Volvo|\/\/\s*Design\s+Intent|^CM-16$|DRAWING\s+NO|TITLE\s+BLOCK)/i;

  const dxfRes = parseDxfToProject(fs.readFileSync(HATCHES_DXF_PATH, 'utf8'), 'hatches_2.dxf');
  for (const st of dxfRes.project.stages) {
    assert.equal(badNames.test(st.name), false, `DXF stage name must not be CAD entity type: "${st.name}"`);
  }

  const pdfRes = await parsePdfLayoutToProject({
    arrayBuffer: readFileArrayBuffer(PLANT_FLOORPLAN_PDF_PATH),
    fileName: 'plant_floorplan.pdf',
  });
  for (const st of pdfRes.project.stages) {
    assert.equal(badNames.test(st.name), false, `PDF stage name must not be title-block fragment: "${st.name}"`);
  }
});

// ---------------------------------------------------------------------------
// T-18 (Finding 23): SVG boundary rectangle is hall, not a 5th machine, and floor is 12x8m
// ---------------------------------------------------------------------------
ratchetTest('T-18', 'svg-floor-and-hall-follow-the-drawing', () => {
  const svgText = fs.readFileSync(CELL_SVG_PATH, 'utf8');
  const res = parseSvgToProject(svgText, 'cell_mm.svg');
  assert.equal(res.machineCount, 4, `Expected 4 machines (hall outline excluded), got ${res.machineCount}`);
  assert.ok(
    res.project.factory.lengthM <= 13 && res.project.factory.widthM <= 9,
    `Expected ~12x8m floor from drawing (not 16x12m minimum), got ${res.project.factory.lengthM}x${res.project.factory.widthM}m`
  );
});

// ---------------------------------------------------------------------------
// T-19 (Finding 24): Generated openings sit inside the imported hall walls
// ---------------------------------------------------------------------------
ratchetTest('T-19', 'generated-openings-sit-inside-the-hall', () => {
  const svgText = fs.readFileSync(CELL_SVG_PATH, 'utf8');
  const res = parseSvgToProject(svgText, 'cell_mm.svg');
  const { lengthM, widthM, openings } = res.project.factory;
  for (const op of openings) {
    const wallLen = op.wall === 'north' || op.wall === 'south' ? lengthM : widthM;
    assert.ok(
      op.offsetM >= 0 && op.offsetM + op.widthM <= wallLen + 1e-6,
      `Opening "${op.label}" on ${op.wall} wall (${wallLen}m) sits outside at offsetM=${op.offsetM}, widthM=${op.widthM}`
    );
  }
});

// ---------------------------------------------------------------------------
// T-20 (Finding 17): Rework pass limit is explicit, configurable, and surfaced on KPIs, PDF & audit
// ---------------------------------------------------------------------------
ratchetTest('T-20', 'rework-passes-are-not-silently-capped', async () => {
  const p = createDesertAirCoolerProject();
  for (const st of p.stages) st.reworkProbability = 0.15;
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  assert.equal(r.kpis.goodUnits, 352, `Pinned 15%-rework goodUnits: expected 352, got ${r.kpis.goodUnits}`);
  assert.equal(r.kpis.reworkUnits, 447, `Pinned 15%-rework reworkUnits: expected 447, got ${r.kpis.reworkUnits}`);
  assert.equal(r.kpis.reworkCycles, 430, `Pinned 15%-rework reworkCycles: expected 430, got ${r.kpis.reworkCycles}`);
  assert.equal(r.kpis.reworkCapHits, 46, `Pinned 15%-rework reworkCapHits: expected 46, got ${r.kpis.reworkCapHits}`);

  // Verify configurable maxReworkPasses changes the cap behavior
  const pHigherCap = createDesertAirCoolerProject();
  for (const st of pHigherCap.stages) st.reworkProbability = 0.15;
  pHigherCap.simulationConfig.maxReworkPasses = 6;
  const rHigher = new DiscreteEventSimulationEngine(pHigherCap).runToCompletion();
  assert.ok(
    (rHigher.kpis.reworkCapHits ?? 0) < (r.kpis.reworkCapHits ?? 0),
    `Raising maxReworkPasses from 2 to 6 must reduce cap hits (${rHigher.kpis.reworkCapHits} < ${r.kpis.reworkCapHits})`
  );

  // Verify KPI PDF and CSV surface reworkCapHits
  const doc = await buildKpiPdfDocument(p, r, { orientation: 'landscape', paperSize: 'a4', isAr: false });
  const pdfTxt = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  assert.ok(/Rework Pass Limit Audit/i.test(pdfTxt), 'KPI PDF must report rework cap hits');
  const kpiCsv = buildKpiCsv(p, r, false);
  assert.ok(/Rework Pass Cap Hits/i.test(kpiCsv), 'KPI CSV must report rework pass cap hits');
  assert.ok(kpiCsv.includes('46'), 'KPI CSV must report exact reworkCapHits count (46)');
});

// ---------------------------------------------------------------------------
// T-21 (Finding 16): Reference mega-factory output is pinned at 24h and 168h
// ---------------------------------------------------------------------------
ratchetTest('T-21', 'reference-project-output-is-pinned', () => {
  const p24 = createMegaFactoryReferenceProject();
  p24.simulationConfig.durationSec = 24 * 3600;
  p24.simulationConfig.maxPlannedUnits = 50000;
  for (const prod of p24.products) prod.targetQuantity = 50000;
  const r24 = new DiscreteEventSimulationEngine(p24).runToCompletion();
  assert.equal(r24.kpis.goodUnits, 410, `Pinned 24h Reference Mega-Factory goodUnits (PR #137 retryBlockedUpstreamForStage)`);

  const p168 = createMegaFactoryReferenceProject();
  p168.simulationConfig.durationSec = 168 * 3600;
  p168.simulationConfig.maxPlannedUnits = 50000;
  for (const prod of p168.products) prod.targetQuantity = 50000;
  const r168 = new DiscreteEventSimulationEngine(p168).runToCompletion();
  assert.equal(r168.kpis.goodUnits, 3038, `Pinned 168h Reference Mega-Factory goodUnits (PR #137 retryBlockedUpstreamForStage)`);
});

// ---------------------------------------------------------------------------
// T-22 (Finding 28): Conveyor merge entry delay asserted directly for a known pitch conflict
// ---------------------------------------------------------------------------
ratchetTest('T-22', 'conveyor-merge-delay-is-pinned', () => {
  const p = createDesertAirCoolerProject();
  const conv = p.layoutObjects.find((o) => o.kind === 'conveyor')!;
  conv.operations.speedMps = 0.5;
  conv.operations.productSpacingM = 0.15;
  const prod = p.products[0]; // lengthM = 0.75m -> reqPitch = (0.75 + 0.75)/2 + 0.15 = 0.90m

  const eng = new DiscreteEventSimulationEngine(p);
  const convStartX = conv.geometry.position.x - conv.geometry.dimensions.length / 2;
  const convEndX = conv.geometry.position.x + conv.geometry.dimensions.length / 2;
  const convZ = conv.geometry.position.z;

  // Seed entity 1 currently traveling on the conveyor at sBelt = 0.20m from belt start at t = 10s
  const ent1: ProductEntityState = {
    id: 'ent_pitch_1',
    productId: prod.id,
    serialNumber: 1,
    createdAt: 0,
    scrapped: false,
    reworkCount: 0,
    locationKind: 'conveyor',
    worldPosition: { x: convStartX + 0.2, y: 0, z: convZ },
    rotationDeg: 0,
    waitingTimeSec: 0,
    processingTimeSec: 0,
    transportTimeSec: 0,
  };
  const ent2: ProductEntityState = {
    ...ent1,
    id: 'ent_pitch_2',
    serialNumber: 2,
    worldPosition: { x: convStartX, y: 0, z: convZ },
  };
  const internal = eng as unknown as {
    entities: Map<string, ProductEntityState>;
    conveyorTransits: Map<string, {
      entityId: string;
      conveyorId: string;
      startTime: number;
      endTime: number;
      waypoints: Array<{ x: number; y: number; z: number }>;
      cumLengths: number[];
      totalLength: number;
      paused: boolean;
    }>;
  };
  internal.entities.set(ent1.id, ent1);
  internal.entities.set(ent2.id, ent2);
  // Belt length 18m at 0.5 m/s -> 36s total travel; started at t=9.6s so at now=10.0s it is at s = 0.4 * 0.5 = 0.20m
  const L = conv.geometry.dimensions.length;
  internal.conveyorTransits.set(ent1.id, {
    entityId: ent1.id,
    conveyorId: conv.id,
    startTime: 9.6,
    endTime: 9.6 + L / 0.5,
    waypoints: [
      { x: convStartX, y: 0, z: convZ },
      { x: convEndX, y: 0, z: convZ },
    ],
    cumLengths: [0, L],
    totalLength: L,
    paused: false,
  });

  // Entity 2 wants to enter at sEnter = 0 at now = 10.0s.
  // Required clearance = (0.75 + 0.75)/2 + 0.15 = 0.90m; leader is at 0.20m -> must travel 0.70m more at 0.5 m/s => 1.40s!
  const delaySec = eng.computeConveyorEntryDelay(conv, 0, 0, ent2, 10.0);
  const expectedDelaySec = (0 + (prod.dimensions.length + 0.15) - 0.2) / 0.5;
  assert.ok(
    Math.abs(delaySec - expectedDelaySec) < 0.02,
    `Expected direct pitch-conflict merge delay ${expectedDelaySec.toFixed(3)}s, got ${delaySec.toFixed(3)}s`
  );
});

// ---------------------------------------------------------------------------
// T-23 (Finding 29): Two distinct findings with the same code on the same target both survive
// ---------------------------------------------------------------------------
ratchetTest('T-23', 'validation-findings-are-not-merged-by-code', () => {
  // 1. Direct behavioral check on mergeValidationIssues with identical code & targetId
  const f1: ValidationIssue = {
    id: 'val_overlap_a_b',
    severity: 'warning',
    code: 'EQUIPMENT_COLLISION',
    message: 'Machine A overlaps Machine B by 0.4m',
    messageAr: 'تداخل أ مع ب',
    targetId: 'obj_a',
    targetType: 'object',
  };
  const f2: ValidationIssue = {
    id: 'val_overlap_a_c',
    severity: 'warning',
    code: 'EQUIPMENT_COLLISION',
    message: 'Machine A overlaps Machine C by 0.6m',
    messageAr: 'تداخل أ مع ج',
    targetId: 'obj_a',
    targetType: 'object',
  };
  const merged = mergeValidationIssues([f1], [f2]);
  assert.equal(merged.length, 2, 'Two distinct findings with identical code and targetId must BOTH survive mergeValidationIssues');
  assert.ok(merged.some((i) => i.id === f1.id) && merged.some((i) => i.id === f2.id));

  // 2. End-to-end validateProject check: one machine overlapping TWO separate neighbors yields 2 EQUIPMENT_COLLISION findings on that target
  const p = createDesertAirCoolerProject();
  const m0 = p.layoutObjects.find((o) => o.kind === 'machine' || o.kind === 'workstation')!;
  const m1 = structuredClone(m0);
  m1.id = 'obj_overlap_neighbor_1';
  m1.name = 'Neighbor Overlap 1';
  const m2 = structuredClone(m0);
  m2.id = 'obj_overlap_neighbor_2';
  m2.name = 'Neighbor Overlap 2';
  p.layoutObjects.push(m1, m2);
  const issues = validateProject(p);
  const collisionsOnM0 = issues.filter((i) => i.code === 'EQUIPMENT_COLLISION' && i.targetId === m0.id);
  assert.ok(
    collisionsOnM0.length >= 2,
    `Expected >= 2 distinct EQUIPMENT_COLLISION findings on target ${m0.id}, got ${collisionsOnM0.length}`
  );
});

// ---------------------------------------------------------------------------
// T-24 (Finding 32): Stoppage metrics separate flow blocking/starving from breakdown stoppages
// ---------------------------------------------------------------------------
ratchetTest('T-24', 'stoppage-metrics-mean-what-they-say', () => {
  const p = createDesertAirCoolerProject();
  p.simulationConfig.durationSec = 168 * 3600;
  p.simulationConfig.maxPlannedUnits = 50000;
  p.products[0].targetQuantity = 50000;
  p.workers.forEach((w) => { w.shiftId = ''; });
  p.simulationConfig.shifts = [
    { id: 'sh_1', name: 'S1', startSec: 0, durationSec: 28800, breaks: [] },
    { id: 'sh_2', name: 'S2', startSec: 28800, durationSec: 28800, breaks: [] },
    { id: 'sh_3', name: 'S3', startSec: 57600, durationSec: 28800, breaks: [] },
  ];
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  const baseStage = r.stageAnalytics.find((s) => s.stageId === 'stg_1_base')!;
  assert.ok(baseStage.blockedPct > 40, `Expected Base Assembly heavily blocked (>40%), got ${baseStage.blockedPct}%`);
  // Flow-blocked stoppage MUST be tracked separately and strictly positive while breakdown stoppage is 0 (breakdowns off)
  assert.ok(
    (baseStage.flowBlockedOrStarvedStoppageSec ?? 0) > 100000,
    `Expected flowBlockedOrStarvedStoppageSec > 100,000s on heavily blocked Base Assembly, got ${baseStage.flowBlockedOrStarvedStoppageSec}`
  );
  assert.equal(
    baseStage.breakdownAndMaintenanceStoppageSec,
    0,
    'With breakdowns disabled, breakdownAndMaintenanceStoppageSec must be 0'
  );

  // Guard the actual assignment site in desEngine.ts (audit §5.3: desEngine.ts:6290)
  const desSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/simulation/desEngine.ts'), 'utf8');
  assert.ok(
    desSrc.includes('flowBlockedOrStarvedStoppageSec: stoppageStats.flowBlockedOrStarvedStoppageSec') &&
      desSrc.includes('breakdownAndMaintenanceStoppageSec: stoppageStats.breakdownAndMaintenanceStoppageSec'),
    'desEngine.ts must populate both breakdownAndMaintenanceStoppageSec and flowBlockedOrStarvedStoppageSec'
  );
});

// ---------------------------------------------------------------------------
// T-25 (Findings 21 & 26): One KPI, one number across Analytics card / CSV / PDF + accurate demand message
// ---------------------------------------------------------------------------
ratchetTest('T-25', 'one-kpi-one-number', async () => {
  const p = createDesertAirCoolerProject();
  const r = runReplicatedStudy(p, 20);
  const kpiCsv = buildKpiCsv(p, r, false);
  const doc = await buildKpiPdfDocument(p, r, { orientation: 'landscape', paperSize: 'a4', isAr: false });
  const pdfTxt = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');

  const meanStr = r.replicatedSummary!.goodUnitsMean.toFixed(1);
  assert.ok(
    kpiCsv.includes(`Good Units,${meanStr},`),
    `KPI CSV headline Good Units must match replicated headline (${meanStr}), got:\n${kpiCsv.split('\n').slice(0, 6).join('\n')}`
  );
  assert.ok(pdfTxt.includes(meanStr), `KPI PDF must contain the same headline good units (${meanStr})`);

  // Verify AnalyticsModule.tsx card uses the exact same replicatedSummary.goodUnitsMean headline source
  const analyticsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/modules/AnalyticsModule.tsx'), 'utf8');
  assert.ok(
    analyticsSrc.includes('replicatedSummary.goodUnitsMean'),
    'Analytics KPI card must read replicatedSummary.goodUnitsMean to match CSV & PDF'
  );

  // Finding 21: demand warning names binding limit and is not filed under layout geometry
  const issues = validateProject(p);
  const dem = issues.find((i) => i.code === 'DEMAND_EXCEEDS_CAPACITY');
  assert.ok(dem, 'Expected DEMAND_EXCEEDS_CAPACITY on sample project (600 vs 490 arrival limit)');
  assert.equal(/exceeds\s+theoretical\s+line\s+capacity\s*\([0-9,]+\s*units\)\s*and\/or/i.test(dem!.message), false, `Message must name the binding limit without claiming 600 exceeds a larger capacity: ${dem!.message}`);
  const aiAudit = auditProjectAndSimulationIntegrity(p, r);
  assert.equal(
    aiAudit.findings.some((i) => /layout geometry warning/i.test(i.titleEn) && /DEMAND_EXCEEDS_CAPACITY/i.test(i.detailEn)),
    false,
    'Capacity warning must not be filed under layout geometry warnings'
  );
});

// ---------------------------------------------------------------------------
// T-26 (Finding 34): Collect-batch capacity is labelled per batch across PDF & Analytics UI
// ---------------------------------------------------------------------------
ratchetTest('T-26', 'batch-capacity-is-labelled-per-batch', async () => {
  const p = createDesertAirCoolerProject();
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  const packingStage = r.stageAnalytics.find((s) => /pack/i.test(s.stageName))!;
  assert.ok(packingStage, 'Expected Packing stage in stageAnalytics');
  assert.equal(packingStage.batchSize, 4);
  assert.equal(packingStage.batchMode, 'collect_batch');

  const doc = await buildKpiPdfDocument(p, r, { orientation: 'landscape', paperSize: 'a4', isAr: false });
  const pdfTxt = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  assert.ok(
    /per batch of 4/i.test(pdfTxt),
    'KPI PDF must state batch capacity basis ("per batch of 4") for collect-batch Packing stage'
  );

  // Verify AnalyticsModule.tsx renders `(per batch of ${sa.batchSize})` on every collect-batch stage row
  const analyticsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/modules/AnalyticsModule.tsx'), 'utf8');
  assert.ok(
    analyticsSrc.includes('(per batch of ${sa.batchSize})'),
    'Analytics stage table must label every collect-batch stage row with "(per batch of N)"'
  );
});

// ---------------------------------------------------------------------------
// T-27 (Finding 33): Units per day is labelled as extrapolated on partial day (< 24h)
// ---------------------------------------------------------------------------
ratchetTest('T-27', 'units-per-day-is-labelled-when-extrapolated', async () => {
  const p = createDesertAirCoolerProject();
  p.simulationConfig.durationSec = 4 * 3600; // 4h run of a 3-shift pattern
  p.workers.forEach((w) => { w.shiftId = ''; });
  p.simulationConfig.shifts = [
    { id: 'sh_1', name: 'S1', startSec: 0, durationSec: 28800, breaks: [] },
    { id: 'sh_2', name: 'S2', startSec: 28800, durationSec: 28800, breaks: [] },
    { id: 'sh_3', name: 'S3', startSec: 57600, durationSec: 28800, breaks: [] },
  ];
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  const kpiCsv = buildKpiCsv(p, r, false);
  assert.ok(
    /extrapolat/i.test(kpiCsv),
    'On a 4h partial-day run, units/day must be explicitly labelled as extrapolated from 4h'
  );
});

// ---------------------------------------------------------------------------
// T-28 (Record correction §3): KPI PDF stays a text report with OEE & provenance
// ---------------------------------------------------------------------------
ratchetTest('T-28', 'kpi-pdf-stays-a-text-report', async () => {
  const p = createDesertAirCoolerProject();
  p.operatorName = 'Eng. Mina Khairat';
  const r = runReplicatedStudy(p, 5);
  const doc = await buildKpiPdfDocument(p, r, { orientation: 'landscape', paperSize: 'a4', isAr: false });
  const raw = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  assert.equal(raw.includes('/Subtype /Image'), false, 'KPI PDF must stay a pure text report (0 images)');
  assert.ok(raw.includes('OEE ='));
  assert.ok(raw.includes('Availability (A) ='));
  assert.ok(raw.includes('Performance (P) ='));
  assert.ok(raw.includes('Quality (Q) ='));
  assert.ok(raw.includes('95% CI'));
  assert.ok(raw.includes('Random Seed:'));
  assert.ok(raw.includes('Eng. Mina Khairat'));
});
