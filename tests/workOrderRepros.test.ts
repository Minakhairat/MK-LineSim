import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import { ratchetTest } from './helpers/ratchet';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { createMegaFactoryReferenceProject } from '../src/data/megaFactoryReferenceProject';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import { validateProject } from '../src/simulation/validator';
import { auditProjectTiming } from '../src/simulation/timeAuditService';
import { runReplicatedStudy } from '../src/engineering/monteCarloEngine';
import { buildKpiCsv, buildKpiPdfDocument, buildStageTableCsv } from '../src/utils/reportExporter';
import { buildProjectFromCadGeometry, parseDxfToProject, parseSvgToProject } from '../src/engineering/cadLayoutImporter';
import { parsePdfLayoutToProject } from '../src/engineering/pdfLayoutImporter';
import { extractGeometryFromDwgDatabase } from '../src/engineering/dwgRealParser';
import { auditProjectAndSimulationIntegrity } from '../src/engineering/aiAuditEngine';
import type { DwgDatabase } from '@mlightcad/libredwg-web';
import type { ProductDefinition, ProjectData } from '../src/types/project';

const HATCHES_DXF_PATH = path.resolve(process.cwd(), 'tests/fixtures/hatches_2.dxf');
const CELL_SVG_PATH = path.resolve(process.cwd(), 'tests/fixtures/cell_mm.svg');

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

function buildAuditMultiPagePdfBuffer(): ArrayBuffer {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  // Page 1: Cover page (sparse)
  doc.setFontSize(14);
  doc.text('FACILITY LAYOUT DRAWING SET - COVER', 100, 100);
  // Page 2: Dense plant floorplan with 30+ CAD labels (including title-block fragments) and no explicit SCALE note
  doc.addPage();
  doc.setFontSize(8);
  doc.rect(30, 30, 780, 520);
  const titleBlockFragments = [
    'MAG Volvo - VW',
    '// Design Intent',
    'CM-16',
    'DRAWING NO: 4001-REV2',
    'APPROVED BY ENG',
    'TITLE BLOCK',
  ];
  titleBlockFragments.forEach((txt, idx) => {
    doc.rect(640, 440 + idx * 14, 150, 12);
    doc.text(txt, 645, 449 + idx * 14);
  });
  // Place 16 machine labels + 8 zone/warehouse labels + >6200 vector segments to trigger dense AutoCAD PDF path
  for (let i = 0; i < 16; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = 60 + col * 130;
    const y = 60 + row * 80;
    doc.rect(x, y, 50, 35);
    doc.text(`Press Machine ${i + 1}`, x + 4, y + 20);
  }
  for (let z = 0; z < 8; z++) {
    const x = 60 + (z % 4) * 130;
    const y = 390 + Math.floor(z / 4) * 50;
    doc.rect(x, y, 80, 30);
    doc.text(`Storage Warehouse Zone ${z + 1}`, x + 4, y + 18);
  }
  // >6200 vector segments to trigger isDenseAutoCadPdf path
  for (let k = 0; k < 6200; k++) {
    const x = 40 + (k % 750);
    const y = 40 + Math.floor(k / 750) * 50;
    doc.line(x, y, x + 0.5, y + 2);
  }
  return doc.output('arraybuffer');
}

// ---------------------------------------------------------------------------
// T-01 (Findings 3 & 14): Two active products keep producing
// ---------------------------------------------------------------------------
ratchetTest('T-01', 'two-active-products-keep-producing', () => {
  const variants: Array<{ label: string; proj: ProjectData }> = [
    { label: 'round_robin default buffers (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'round_robin' }) },
    { label: 'weighted_mix (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'weighted_mix' }) },
    { label: 'product_priority (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'product_priority' }) },
    { label: 'fixed_sequence naming 1 product (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'fixed_sequence', sequenceOnlyFirst: true }) },
    { label: 'round_robin buffer=6 (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'round_robin', bufferCap: 6 }) },
    { label: 'round_robin buffer=10 (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'round_robin', bufferCap: 10 }) },
    { label: 'round_robin buffer=12 (60s CO)', proj: makeTwoProductProject({ changeoverSec: 60, dispatching: 'round_robin', bufferCap: 12 }) },
    { label: 'round_robin 150s CO (Finding 14)', proj: makeTwoProductProject({ changeoverSec: 150, dispatching: 'round_robin' }) },
  ];

  for (const v of variants) {
    const res = new DiscreteEventSimulationEngine(v.proj).runToCompletion();
    assert.ok(
      res.kpis.goodUnits > 0,
      `[${v.label}] expected goodUnits > 0, got ${res.kpis.goodUnits} (wip=${res.kpis.currentWip}, events=${res.totalEventsExecuted})`
    );
    assert.equal(
      res.kpis.currentWip > 0 && res.kpis.goodUnits === 0,
      false,
      `[${v.label}] deadlocked with wip=${res.kpis.currentWip} and 0 good units`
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
// T-03 (Finding 5): Theoretical capacity is a property of the line, not order book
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
  assert.ok((r168.kpis.oeePct ?? 0) > 60, `168h OEE must not collapse to 17.62%, got ${r168.kpis.oeePct}`);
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
// T-06 (Finding 12): Performance measured at the constraint (upstream scrap excluded)
// ---------------------------------------------------------------------------
ratchetTest('T-06', 'performance-is-measured-at-the-constraint', () => {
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
  assert.ok(
    (r.kpis.performancePct ?? 0) <= 100.0,
    `Line Performance with upstream scrap must be <= 100%, got ${r.kpis.performancePct}%`
  );
  assert.equal(r.kpis.performanceAnomaly, false);
});

// ---------------------------------------------------------------------------
// T-07 (Findings 13 & 14): Changeover time is a measured line time, never clamped to horizon
// ---------------------------------------------------------------------------
ratchetTest('T-07', 'changeover-time-is-a-time', () => {
  // 300s alternating -> refused by changeover gate
  const p300 = makeTwoProductProject({ changeoverSec: 300, dispatching: 'round_robin' });
  const v300 = validateProject(p300);
  assert.ok(
    v300.some((i) => i.code === 'CHANGEOVER_EXCEEDS_HORIZON'),
    '300s alternating on 27,000s shift must trigger CHANGEOVER_EXCEEDS_HORIZON'
  );

  // 1,800s alternating -> line changeover time must not silently clamp to the entire shift (27,000s)
  const p1800 = makeTwoProductProject({ changeoverSec: 1800, dispatching: 'round_robin' });
  const r1800 = new DiscreteEventSimulationEngine(p1800).runToCompletion();
  const sched = r1800.kpis.scheduledProductionTimeSec ?? 27000;
  assert.ok(
    (r1800.kpis.totalChangeoverTimeSec ?? 0) < sched,
    `totalChangeoverTimeSec (${r1800.kpis.totalChangeoverTimeSec}) must be measured line switching time, not clamped to horizon (${sched})`
  );
  assert.ok(
    (r1800.kpis.perStageChangeoverSumSec ?? 0) >= (r1800.kpis.totalChangeoverTimeSec ?? 0),
    'perStageChangeoverSumSec must be preserved separately as machine-hours'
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
    Math.abs(ll2.gapPct) < 15,
    `Two-shift 168h Little's Law gap must equal boundary residual (~ -8% to 0%), not +46.49% (got ${ll2.gapPct.toFixed(2)}%)`
  );
  assert.ok(
    ll2.reasonEn && /\d+\s+units?/i.test(ll2.reasonEn),
    `Boundary residual must state unfinished inventory in units, got: ${ll2.reasonEn}`
  );

  // Reference mega-factory 168h
  const ref = createMegaFactoryReferenceProject();
  ref.simulationConfig.durationSec = 168 * 3600;
  const rRef = new DiscreteEventSimulationEngine(ref).runToCompletion();
  const llRef = rRef.kpis.littleLawAudit!;
  assert.ok(
    Math.abs(llRef.gapPct) < 25,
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
// T-12 (Finding 7): DXF import places what it reports & records filter drops
// ---------------------------------------------------------------------------
ratchetTest('T-12', 'dxf-import-places-what-it-reports', () => {
  const dxfText = fs.readFileSync(HATCHES_DXF_PATH, 'utf8');
  const res = parseDxfToProject(dxfText, 'hatches_2.dxf');
  const placedCount = res.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation').length;
  assert.equal(res.machineCount, placedCount, 'Reported machineCount must equal placed count');
  const meta = res.project.cadImportMeta;
  assert.ok(meta, 'Expected cadImportMeta on DXF import');
  assert.ok(
    (meta!.droppedItemCount ?? 0) >= 1,
    `The 1 tiny (<0.4m) polyline drop must be recorded in cadImportMeta.droppedItemCount (got ${meta!.droppedItemCount})`
  );
  assert.ok((meta!.totalDetectedItems ?? 0) >= 4, `Expected totalDetectedItems >= 4, got ${meta!.totalDetectedItems}`);
});

// ---------------------------------------------------------------------------
// T-13 (Finding 7): DWG import records filter drops and blocks run
// ---------------------------------------------------------------------------
ratchetTest('T-13', 'dwg-import-places-what-it-reports', () => {
  // Real DWG database structure with 1 valid machine + 3 tiny/filtered geometries (simulating sample_2000.dwg 1-machine result)
  const db = {
    header: { INSUNITS: 6 },
    tables: {
      BLOCK_RECORD: { entries: [{ name: '*Model_Space' }] },
      LAYER: { entries: [{ name: 'EQUIP', off: false, frozen: false }] },
    },
    entities: [
      { type: 'LWPOLYLINE', layer: 'WALLS', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 15 }, { x: 0, y: 15 }] },
      { type: 'LWPOLYLINE', layer: 'EQUIP', flag: 1, vertices: [{ x: 4, y: 5 }, { x: 7, y: 5 }, { x: 7, y: 7 }, { x: 4, y: 7 }] },
      // Tiny items under 0.4m that importer filters out
      { type: 'LWPOLYLINE', layer: 'EQUIP', flag: 1, vertices: [{ x: 9, y: 5 }, { x: 9.2, y: 5 }, { x: 9.2, y: 5.2 }, { x: 9, y: 5.2 }] },
      { type: 'LWPOLYLINE', layer: 'EQUIP', flag: 1, vertices: [{ x: 11, y: 5 }, { x: 11.15, y: 5 }, { x: 11.15, y: 5.15 }, { x: 11, y: 5.15 }] },
    ],
  } as unknown as DwgDatabase;
  const geom = extractGeometryFromDwgDatabase(db);
  const res = buildProjectFromCadGeometry({
    name: 'sample_2000',
    sourceFileName: 'sample_2000.dwg',
    rawBoxes: geom.rawBoxes,
    rawTexts: geom.rawTexts,
    unitScaleToMeters: geom.unitScaleToMeters,
    detectedUnit: geom.detectedUnit,
    format: 'dwg',
  });
  const placed = res.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation').length;
  assert.equal(res.machineCount, placed);
  assert.ok((res.project.cadImportMeta?.droppedItemCount ?? 0) >= 2, 'Filtered tiny DWG items must be counted in droppedItemCount');
  const issues = validateProject(res.project);
  assert.ok(
    issues.some((i) => i.code === 'TRUNCATED_CAD_IMPORT' && (i.blocking || i.severity === 'error')),
    'Partial DWG import with dropped items must block until accepted in writing'
  );
});

// ---------------------------------------------------------------------------
// T-14 (Finding 6): PDF import reports what it actually built, with mandatory importNotes
// ---------------------------------------------------------------------------
ratchetTest('T-14', 'pdf-import-reports-what-it-built', async () => {
  const buf = buildAuditMultiPagePdfBuffer();
  const res = await parsePdfLayoutToProject({
    arrayBuffer: buf,
    fileName: 'Audit_MultiPage_Plan.pdf',
  });
  const actualMachines = res.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation').length;
  assert.equal(res.machineCount, actualMachines);
  // Check the English summary note does NOT claim a higher detected count than actualMachines
  const noteJoined = res.notesEn.join(' ');
  const m = noteJoined.match(/(?:reconstructed[^()]*\(|reconstructed\s+)(\d+)\s+machines/i);
  if (m) {
    assert.equal(
      Number(m[1]),
      actualMachines,
      `PDF summary claimed ${m[1]} machines when only ${actualMachines} were actually built`
    );
  }
  const importNotesJoined = (res.project.importNotes ?? []).join(' ');
  assert.ok(
    (res.project.importNotes?.length ?? 0) > 0 &&
      /page\s+\d+/i.test(importNotesJoined) &&
      /scale|unscaled/i.test(importNotesJoined),
    `PDF import must populate project.importNotes with scale basis, page used, and drop count (got: "${importNotesJoined}")`
  );
  assert.ok(res.project.cadImportMeta?.sourceFileName === 'Audit_MultiPage_Plan.pdf');
  assert.ok(res.project.cadImportMeta?.sourceFileHash && res.project.cadImportMeta.sourceFileHash.length === 64);
});

// ---------------------------------------------------------------------------
// T-15 (Finding 7): Partial import cannot produce a result
// ---------------------------------------------------------------------------
ratchetTest('T-15', 'partial-import-cannot-produce-a-result', () => {
  const dxfText = fs.readFileSync(HATCHES_DXF_PATH, 'utf8');
  const res = parseDxfToProject(dxfText, 'hatches_2.dxf');
  const issues = validateProject(res.project);
  assert.ok(
    issues.some((i) => i.code === 'TRUNCATED_CAD_IMPORT' && (i.blocking || i.severity === 'error')),
    'Partial DXF import with importer-filter drop must raise blocking TRUNCATED_CAD_IMPORT'
  );
});

// ---------------------------------------------------------------------------
// T-16 (Finding 25): Imported project carries provenance in project, CSV, and PDF
// ---------------------------------------------------------------------------
ratchetTest('T-16', 'imported-project-carries-provenance', async () => {
  const dxfText = fs.readFileSync(HATCHES_DXF_PATH, 'utf8');
  const res = parseDxfToProject(dxfText, 'hatches_2.dxf');
  const proj = res.project as ProjectData & { provenanceRecord?: Record<string, unknown> };
  assert.ok(proj.provenanceRecord, 'Imported project must carry project.provenanceRecord');

  const sim = new DiscreteEventSimulationEngine(res.project).runToCompletion();
  const stageCsv = buildStageTableCsv(res.project, sim, false);
  const kpiCsv = buildKpiCsv(res.project, sim, false);
  assert.equal(stageCsv.includes('Source=Manual (N/A)'), false, 'Imported project Stage CSV must not print Source=Manual (N/A)');
  assert.ok(stageCsv.includes('hatches_2.dxf'), 'Stage CSV must print source filename');
  assert.ok(kpiCsv.includes('hatches_2.dxf'), 'KPI CSV must print source filename');

  const doc = await buildKpiPdfDocument(res.project, sim, { orientation: 'landscape', paperSize: 'a4', isAr: false });
  const pdfTxt = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  assert.ok(pdfTxt.includes('hatches_2.dxf'), 'KPI PDF must print source filename');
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
    arrayBuffer: buildAuditMultiPagePdfBuffer(),
    fileName: 'Audit_MultiPage_Plan.pdf',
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
// T-20 (Finding 17): Rework passes are configurable and cap hits are reported
// ---------------------------------------------------------------------------
ratchetTest('T-20', 'rework-passes-are-not-silently-capped', () => {
  const p = createDesertAirCoolerProject();
  for (const st of p.stages) st.reworkProbability = 0.15;
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  const kpis = r.kpis as unknown as Record<string, unknown>;
  assert.ok(
    typeof kpis.reworkCapHits === 'number' && (kpis.reworkCapHits as number) > 0,
    `Expected reworkCapHits > 0 reported on KPIs when rework cap binds (got ${String(kpis.reworkCapHits)})`
  );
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
// T-22 (Finding 28): Conveyor merge entry delay uses absolute neededDelay rule
// ---------------------------------------------------------------------------
ratchetTest('T-22', 'conveyor-merge-delay-is-pinned', () => {
  // Two units contending for one 5m conveyor (speed 0.5 m/s, pitch 0.75 + 0.15 = 0.90m => minEntrySpacingSec = 1.8s)
  const p = createDesertAirCoolerProject();
  p.simulationConfig.durationSec = 120;
  p.simulationConfig.arrivalIntervalSec = 0.5; // faster than conveyor pitch -> contention!
  const conv = p.layoutObjects.find((o) => o.kind === 'conveyor')!;
  conv.operations.speedMps = 0.5;
  const eng = new DiscreteEventSimulationEngine(p);
  const res = eng.runToCompletion();
  assert.ok(res.totalEventsExecuted > 10);
  // Check exported/documented rule exists on engine or helper
  const src = fs.readFileSync(path.resolve(process.cwd(), 'src/simulation/desEngine.ts'), 'utf8');
  assert.ok(
    /absolute\s+time\s+needed|neededDelay\s*=\s*\(candidateTime\s*-\s*now\)/i.test(src),
    'computeConveyorEntryDelay absolute neededDelay rule must be explicitly documented and pinned'
  );
});

// ---------------------------------------------------------------------------
// T-23 (Finding 29): Validation findings are not merged by code:targetId
// ---------------------------------------------------------------------------
ratchetTest('T-23', 'validation-findings-are-not-merged-by-code', () => {
  // Confirm validator.ts does not deduplicate purely on `${issue.code}:${issue.targetId}`
  const src = fs.readFileSync(path.resolve(process.cwd(), 'src/simulation/validator.ts'), 'utf8');
  const mergesByCodeTargetOnly = /`\$\{[a-zA-Z0-9_.]+\.code\}:\$\{[a-zA-Z0-9_.]+\.targetId/i.test(src);
  assert.equal(
    mergesByCodeTargetOnly,
    false,
    'validator.ts must not deduplicate findings solely on code:targetId (drops distinct findings on same target)'
  );
});

// ---------------------------------------------------------------------------
// T-24 (Finding 32): Stoppage metrics reflect blocking/starving or are transparently named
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
  assert.ok(baseStage.blockedPct > 25, `Expected Base Assembly heavily blocked, got ${baseStage.blockedPct}%`);
  const trackerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/simulation/resourceStateTracker.ts'), 'utf8');
  const kpis = r.kpis as unknown as Record<string, unknown>;
  const hasFlowStoppage =
    ((kpis.linePropagatedDowntimeSec as number | undefined) ?? 0) > 0 ||
    /breakdownOnly|BreakdownAndMaintenance/i.test(trackerSrc);
  assert.ok(
    hasFlowStoppage && !trackerSrc.includes('completeStoppageTimeSec:'),
    'Stoppage fields must account for blocked/starved time or be renamed to state breakdowns/maintenance only'
  );
});

// ---------------------------------------------------------------------------
// T-25 (Findings 21 & 26): One KPI, one number across card/CSV/PDF + accurate demand message
// ---------------------------------------------------------------------------
ratchetTest('T-25', 'one-kpi-one-number', async () => {
  const p = createDesertAirCoolerProject();
  const r = runReplicatedStudy(p, 20);
  const kpiCsv = buildKpiCsv(p, r, false);
  const doc = await buildKpiPdfDocument(p, r, { orientation: 'landscape', paperSize: 'a4', isAr: false });
  const pdfTxt = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');

  const meanStr = r.replicatedSummary!.goodUnitsMean.toFixed(1);
  // Headline Good Units row in CSV must use the same headline number & basis as the card and PDF
  assert.ok(
    kpiCsv.includes(`Good Units,${meanStr},`),
    `KPI CSV headline Good Units must match replicated headline (${meanStr}), got:\n${kpiCsv.split('\n').slice(0, 6).join('\n')}`
  );
  assert.ok(pdfTxt.includes(meanStr), `KPI PDF must contain the same headline good units (${meanStr})`);

  // Also check Finding 21 text assertion: demand warning never claims 600 exceeds a larger number (e.g. 1,760)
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
// T-26 (Finding 34): Collect-batch capacity is labelled per batch
// ---------------------------------------------------------------------------
ratchetTest('T-26', 'batch-capacity-is-labelled-per-batch', async () => {
  const p = createDesertAirCoolerProject();
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  const doc = await buildKpiPdfDocument(p, r, { orientation: 'landscape', paperSize: 'a4', isAr: false });
  const pdfTxt = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  assert.ok(
    /batch of 4/i.test(pdfTxt),
    'KPI PDF must state batch capacity basis (e.g. "per batch of 4") for collect-batch Packing stage'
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
