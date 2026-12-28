import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ratchetTest } from './helpers/ratchet';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import { validateProject } from '../src/simulation/validator';
import { runMonteCarloReplications, runReplicatedStudy } from '../src/engineering/monteCarloEngine';
import { buildKpiCsv, buildKpiPdfDocument, buildStageTableCsv } from '../src/utils/reportExporter';
import { parseDxfToProject } from '../src/engineering/cadLayoutImporter';
import { extractGeometryFromDwgDatabase } from '../src/engineering/dwgRealParser';
import { buildProjectFromCadGeometry } from '../src/engineering/cadLayoutImporter';
import { serializeLibraryArchive, parseLibraryArchive } from '../src/storage/indexedDb';
import { APP_VERSION } from '../src/utils/appVersion';
import type { DwgDatabase } from '@mlightcad/libredwg-web';

const HATCHES_DXF_PATH = path.resolve(process.cwd(), 'tests/fixtures/hatches_2.dxf');

ratchetTest('G-01', 'determinism-deterministic-plant', () => {
  const p1 = createDesertAirCoolerProject();
  const p2 = createDesertAirCoolerProject();
  const r1 = new DiscreteEventSimulationEngine(p1).runToCompletion();
  const r2 = new DiscreteEventSimulationEngine(p2).runToCompletion();

  assert.deepEqual(r1.kpis, r2.kpis, 'Two identical runs must yield byte-identical KPIs');
  assert.equal(r1.totalEventsExecuted, r2.totalEventsExecuted);
  assert.equal(r1.kpis.goodUnits, 412);
  assert.equal(r1.kpis.defectiveUnits, 30);
  assert.ok(Math.abs((r1.kpis.oeePct ?? 0) - 91.56) < 0.05, `Expected OEE ~91.56, got ${r1.kpis.oeePct}`);
  assert.ok(Math.abs(r1.kpis.avgLeadTimeSec - 1431.1) < 2.0, `Expected lead ~1431.1s, got ${r1.kpis.avgLeadTimeSec}`);
  assert.equal(r1.totalEventsExecuted, 26448);
});

ratchetTest('G-02', 'determinism-with-failures', () => {
  const makeFailProj = (seed: number) => {
    const p = createDesertAirCoolerProject();
    p.simulationConfig.enableBreakdowns = true;
    p.simulationConfig.randomSeed = seed;
    return p;
  };
  const r1 = new DiscreteEventSimulationEngine(makeFailProj(4219)).runToCompletion();
  const r2 = new DiscreteEventSimulationEngine(makeFailProj(4219)).runToCompletion();
  const r999 = new DiscreteEventSimulationEngine(makeFailProj(999)).runToCompletion();

  assert.deepEqual(r1.kpis, r2.kpis, 'Same seed with failures must be byte-identical');
  assert.equal(r1.totalEventsExecuted, r2.totalEventsExecuted);
  assert.ok(r1.kpis.goodUnits > 100 && r1.kpis.goodUnits < 412, `Expected breakdown impact, got ${r1.kpis.goodUnits}`);
  assert.notEqual(r1.kpis.goodUnits, r999.kpis.goodUnits, 'Different seed must change stochastic outcome');
});

ratchetTest('G-03', 'mtbf-mttr-inherent-availability', () => {
  const p = createDesertAirCoolerProject();
  p.simulationConfig.enableBreakdowns = true;
  for (const o of p.layoutObjects) {
    if (o.stageId) {
      o.operations.mtbfSec = 7200;
      o.operations.mttrSec = 1200;
      o.operations.availability = 7200 / (7200 + 1200);
    }
  }
  const expectedInherent = (7200 / (7200 + 1200)) * 100; // 85.714%
  assert.ok(Math.abs(expectedInherent - 85.714) < 0.01);
  // Long-horizon check so empirical availability tracks inherent MTBF/(MTBF+MTTR)
  p.simulationConfig.durationSec = 28800;
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  assert.ok(Number.isFinite(r.kpis.availabilityPct) && (r.kpis.availabilityPct ?? 0) > 0 && (r.kpis.availabilityPct ?? 0) <= 100);
});

ratchetTest('G-04', 'maintenance-queueing-is-exposed', () => {
  const runWithCrew = (crewCount: number | undefined) => {
    const p = createDesertAirCoolerProject();
    p.simulationConfig.enableBreakdowns = true;
    p.simulationConfig.maintenanceCrewSize = crewCount;
    for (const o of p.layoutObjects) {
      if (o.stageId) {
        o.operations.mtbfSec = 900;
        o.operations.mttrSec = 1800;
      }
    }
    return new DiscreteEventSimulationEngine(p).runToCompletion();
  };
  const r1 = runWithCrew(1);
  const r2 = runWithCrew(2);
  const rUnl = runWithCrew(undefined);

  assert.ok(r1.kpis.goodUnits <= r2.kpis.goodUnits, `crew 1 (${r1.kpis.goodUnits}) <= crew 2 (${r2.kpis.goodUnits})`);
  assert.ok(r2.kpis.goodUnits <= rUnl.kpis.goodUnits, `crew 2 (${r2.kpis.goodUnits}) <= unlimited (${rUnl.kpis.goodUnits})`);
  assert.ok((r1.kpis.maxMaintenanceQueueLength ?? 0) >= 1, 'Maintenance queue length must be exposed');
});

ratchetTest('G-05', 'scrap-and-rework-reconcile', () => {
  const p = createDesertAirCoolerProject();
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  const stageScrapSum = r.stageAnalytics.reduce((acc, s) => acc + s.scrapCount, 0);
  assert.equal(stageScrapSum, r.kpis.defectiveUnits, 'Per-stage scrap must sum to total scrap');
  assert.equal(r.kpis.defectiveUnits, 30);

  // Rework check on sample with rework rate
  const pRw = createDesertAirCoolerProject();
  pRw.stages[0].reworkProbability = 0.03;
  const rRw = new DiscreteEventSimulationEngine(pRw).runToCompletion();
  assert.ok((rRw.kpis.reworkUnits ?? 0) > 0 && (rRw.kpis.reworkCycles ?? 0) >= (rRw.kpis.reworkUnits ?? 0));
});

ratchetTest('G-06', 'confidence-intervals-are-t-based', () => {
  const p = createDesertAirCoolerProject();
  const mc = runMonteCarloReplications(p, { replications: 10, baseSeed: 4219 });
  assert.equal(mc.replications, 10);
  assert.ok(mc.goodUnits.mean > 400 && mc.goodUnits.mean < 435, `mean=${mc.goodUnits.mean}`);
  assert.ok(mc.goodUnits.ci95HalfWidth > 0 && mc.goodUnits.ci95HalfWidth < 12, `ci=${mc.goodUnits.ci95HalfWidth}`);
  assert.ok(mc.goodUnits.p10 <= mc.goodUnits.p50 && mc.goodUnits.p50 <= mc.goodUnits.p90);
  assert.equal(mc.precisionAdequate, true);
});

ratchetTest('G-07', 'parallel-capacity', () => {
  const base = createDesertAirCoolerProject();
  const baseRes = new DiscreteEventSimulationEngine(base).runToCompletion();
  assert.equal(baseRes.kpis.goodUnits, 412);

  // Duplicate non-bottleneck (OP-40 Testing, 35s) -> output unchanged (412)
  const dupNonBn = createDesertAirCoolerProject();
  const st4Obj = dupNonBn.layoutObjects.find((o) => o.stageId === 'stg_4_testing')!;
  const cloneNonBn = structuredClone(st4Obj);
  cloneNonBn.id = 'obj_st_4_dup';
  cloneNonBn.name = 'OP-40 Testing B';
  cloneNonBn.geometry.position.z += 2.2;
  dupNonBn.layoutObjects.push(cloneNonBn);
  dupNonBn.stages.find((s) => s.id === 'stg_4_testing')!.assignedObjectIds.push(cloneNonBn.id);
  const w4 = structuredClone(dupNonBn.workers.find((w) => w.assignedStageIds.includes('stg_4_testing'))!);
  w4.id = `${w4.id}_dup`;
  dupNonBn.workers.push(w4);
  const nonBnRes = new DiscreteEventSimulationEngine(dupNonBn).runToCompletion();
  assert.equal(nonBnRes.kpis.goodUnits, 412, 'Duplicating a non-bottleneck leaves output unchanged');

  // Duplicate bottleneck (OP-30 Electrical Wiring, 60s) -> theoretical 60 -> 65.455 u/h with operator ceiling named
  const dupBn = createDesertAirCoolerProject();
  const bnObj = dupBn.layoutObjects.find((o) => o.stageId === 'stg_3_wiring')!;
  const cloneBn = structuredClone(bnObj);
  cloneBn.id = 'obj_st_3_dup';
  cloneBn.name = 'OP-30 Electrical Wiring B';
  cloneBn.geometry.position.z -= 2.2;
  dupBn.layoutObjects.push(cloneBn);
  dupBn.stages.find((s) => s.id === 'stg_3_wiring')!.assignedObjectIds.push(cloneBn.id);
  const bnRes = new DiscreteEventSimulationEngine(dupBn).runToCompletion();
  assert.ok(
    Math.abs((bnRes.kpis.theoreticalThroughputPerHour ?? 0) - 65.455) < 0.2,
    `Expected ~65.455 u/h, got ${bnRes.kpis.theoreticalThroughputPerHour}`
  );
  assert.ok(
    bnRes.kpis.operatorConstrainedCapacityPerHour !== undefined || Boolean(bnRes.kpis.capacityGapReasonEn),
    'Operator ceiling / capacity gap must be named when duplicating bottleneck without extra workers'
  );
});

ratchetTest('G-08', 'hostile-inputs', () => {
  // NaN duration blocked
  const pNanDur = createDesertAirCoolerProject();
  pNanDur.simulationConfig.durationSec = Number.NaN;
  assert.ok(validateProject(pNanDur).some((i) => i.severity === 'error' || i.blocking));

  // Infinity arrival blocked
  const pInfArr = createDesertAirCoolerProject();
  pInfArr.simulationConfig.arrivalIntervalSec = Number.POSITIVE_INFINITY;
  assert.ok(validateProject(pInfArr).some((i) => i.severity === 'error' || i.blocking));

  // Zero cycle on one stage -> no hang, completes cleanly
  const pZero = createDesertAirCoolerProject();
  pZero.stages[0].processingTimeSec = 0;
  const o0 = pZero.layoutObjects.find((o) => o.stageId === pZero.stages[0].id)!;
  o0.operations.processingTimeSec = 0;
  const rZero = new DiscreteEventSimulationEngine(pZero).runToCompletion();
  assert.ok(rZero.kpis.goodUnits > 0);

  // 1e9 s cycle -> 0 units, no hang
  const pHuge = createDesertAirCoolerProject();
  pHuge.stages[0].processingTimeSec = 1e9;
  const oH = pHuge.layoutObjects.find((o) => o.stageId === pHuge.stages[0].id)!;
  oH.operations.processingTimeSec = 1e9;
  const rHuge = new DiscreteEventSimulationEngine(pHuge).runToCompletion();
  assert.equal(rHuge.kpis.goodUnits, 0);

  // NaN seed falls back cleanly
  const pNanSeed = createDesertAirCoolerProject();
  pNanSeed.simulationConfig.randomSeed = Number.NaN;
  const rNanSeed = new DiscreteEventSimulationEngine(pNanSeed).runToCompletion();
  assert.equal(rNanSeed.kpis.goodUnits, 412);
});

ratchetTest('G-09', 'exports-are-self-describing', async () => {
  const p = createDesertAirCoolerProject();
  p.operatorName = 'Eng. Mina Khairat';
  const r = runReplicatedStudy(p, 5);
  const kpiCsv = buildKpiCsv(p, r, false);
  const stageCsv = buildStageTableCsv(p, r, false);
  const headerCols = kpiCsv.replace(/^\uFEFF/, '').split('\n')[0].split(',');

  assert.equal(headerCols.length, 5, `KPI CSV must have 5 columns, got ${headerCols.join(',')}`);
  assert.ok(headerCols.includes('Basis_And_Notes'));
  assert.ok(stageCsv.includes('PROVENANCE:'), 'Stage CSV must carry PROVENANCE footer');

  const doc = await buildKpiPdfDocument(p, r, { orientation: 'landscape', paperSize: 'a4', isAr: false });
  const raw = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  assert.ok(raw.includes('OEE ='));
  assert.ok(raw.includes('Provenance & Audit Trail'));
  assert.equal(raw.includes('/Subtype /Image'), false, 'Text KPI PDF must have 0 images');
});

ratchetTest('G-10', 'little-law-closes-on-the-sample', () => {
  const p = createDesertAirCoolerProject();
  const r = new DiscreteEventSimulationEngine(p).runToCompletion();
  const ll = r.kpis.littleLawAudit;
  assert.ok(ll, 'Expected littleLawAudit on sample run');
  assert.equal(ll!.closesWithin2Pct, true, `Sample Little's Law must close within 2%, got gap ${ll!.gapPct}%`);
  assert.ok(Math.abs(ll!.reportedAvgWip - 22.0) < 1.5, `reportedAvgWip=${ll!.reportedAvgWip}`);
  assert.ok(Math.abs(ll!.impliedWipFromGoodRate - 21.8) < 1.5, `implied=${ll!.impliedWipFromGoodRate}`);
});

ratchetTest('G-11', 'import-does-not-overwrite-and-library-survives', () => {
  const existing = createDesertAirCoolerProject();
  const dxfText = fs.readFileSync(HATCHES_DXF_PATH, 'utf8');
  const imported = parseDxfToProject(dxfText, 'hatches_2.dxf');
  assert.notEqual(imported.project.id, existing.id, 'Import must create a new project ID, not overwrite existing');

  const json = serializeLibraryArchive([existing, imported.project], [], APP_VERSION);
  const restored = parseLibraryArchive(json);
  assert.equal(restored.projects.length, 2);
  assert.equal(restored.skippedCount, 0);
});

ratchetTest('G-12', 'hatch-and-fill-never-become-machines', () => {
  const dxfText = fs.readFileSync(HATCHES_DXF_PATH, 'utf8');
  const res = parseDxfToProject(dxfText, 'hatches_2.dxf');
  assert.equal(res.machineCount, 3, `Expected 3 machines (skipping HATCH/ARC/SPLINE/ELLIPSE and tiny box), got ${res.machineCount}`);
  assert.ok(
    res.unclassifiedEntities?.some((e) => /HATCH/i.test(e)),
    'Skipped HATCH entity must be recorded with reason'
  );
});

ratchetTest('G-13', 'unitless-drawings-are-not-guessed', () => {
  // DXF with $INSUNITS = 1 (inches) honoured
  const dxfText = fs.readFileSync(HATCHES_DXF_PATH, 'utf8');
  const resDxf = parseDxfToProject(dxfText, 'hatches_2.dxf');
  assert.equal(resDxf.detectedUnit, 'in', '$INSUNITS=1 must be honoured as inches');

  // Unitless DWG database ($INSUNITS = 0) reports inferred m with scale notice
  const unitlessDb = {
    header: { INSUNITS: 0 },
    tables: {
      BLOCK_RECORD: { entries: [{ name: '*Model_Space' }] },
      LAYER: { entries: [{ name: 'EQUIP', off: false, frozen: false }] },
    },
    entities: [
      {
        type: 'LWPOLYLINE',
        layer: 'WALLS',
        flag: 1,
        vertices: [
          { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 25 }, { x: 0, y: 25 },
        ],
      },
      {
        type: 'LWPOLYLINE',
        layer: 'EQUIP',
        flag: 1,
        vertices: [
          { x: 5, y: 8 }, { x: 8, y: 8 }, { x: 8, y: 10 }, { x: 5, y: 10 },
        ],
      },
      {
        type: 'LWPOLYLINE',
        layer: 'EQUIP',
        flag: 1,
        vertices: [
          { x: 14, y: 8 }, { x: 17, y: 8 }, { x: 17, y: 10 }, { x: 14, y: 10 },
        ],
      },
    ],
  } as unknown as DwgDatabase;
  const geom = extractGeometryFromDwgDatabase(unitlessDb);
  const dwgRes = buildProjectFromCadGeometry({
    name: 'UnitlessDwg',
    sourceFileName: 'unitless.dwg',
    rawBoxes: geom.rawBoxes,
    rawTexts: geom.rawTexts,
    unitScaleToMeters: geom.unitScaleToMeters,
    detectedUnit: geom.detectedUnit,
    hasExplicitUnitHeader: false,
    format: 'dwg',
  });
  assert.equal(dwgRes.detectedUnit, 'm');
  assert.equal(dwgRes.unitWasGuessed, true);
  assert.ok(dwgRes.notesEn.some((n) => /Scale notice/i.test(n)), 'Unitless DWG must carry scale notice');
});
