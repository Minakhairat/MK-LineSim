import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDesertAirCoolerProject, localizeSampleProject } from '../src/data/sampleProject';
import { createMegaFactoryReferenceProject } from '../src/data/megaFactoryReferenceProject';
import { runReplicatedStudy } from '../src/engineering/monteCarloEngine';
import { APP_VERSION, buildRunProvenanceMetadata, sha256HexSync } from '../src/utils/appVersion';
import { parseDxfToProject } from '../src/engineering/cadLayoutImporter';
import { parseLibraryArchive, serializeLibraryArchive } from '../src/storage/indexedDb';
import { buildKpiCsv, buildKpiPdfDocument, buildStageTableCsv } from '../src/utils/reportExporter';

function buildSimpleDxf(label: string): string {
  const poly = (x: number, y: number, w: number, h: number, layer: string) =>
    [
      '0', 'LWPOLYLINE', '8', layer, '90', '4', '70', '1',
      '10', String(x), '20', String(y),
      '10', String(x + w), '20', String(y),
      '10', String(x + w), '20', String(y + h),
      '10', String(x), '20', String(y + h),
    ].join('\n');
  return [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    poly(0, 0, 30, 20, 'WALLS'),
    poly(5, 8, 3, 2, 'MACHINES'),
    poly(12, 8, 3, 2, 'MACHINES'),
    '0', 'TEXT', '8', 'TEXT', '10', '6', '20', '9', '1', label,
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');
}

test('Package 7 (Item 11): Default replicated study (N=20) produces reproducible mean & 95% CI inside interval', () => {
  const sample = createDesertAirCoolerProject();
  const res1 = runReplicatedStudy(sample, 20);
  const res2 = runReplicatedStudy(sample, 20);

  assert.ok(res1.replicatedSummary, 'Expected replicatedSummary on result');
  const rep = res1.replicatedSummary!;
  assert.equal(rep.replications, 20);
  assert.equal(rep.baseSeed, sample.simulationConfig.randomSeed);
  assert.ok(
    rep.goodUnitsMean > 400 && rep.goodUnitsMean < 440,
    `Expected replicated goodUnits mean in realistic band ~417.6, got ${rep.goodUnitsMean}`
  );
  assert.ok(
    rep.goodUnitsCi95HalfWidth >= 0 && rep.goodUnitsCi95HalfWidth < 15,
    `Expected tight 95% CI half-width, got ${rep.goodUnitsCi95HalfWidth}`
  );
  assert.ok(rep.goodUnitsP10 <= rep.goodUnitsP50 && rep.goodUnitsP50 <= rep.goodUnitsP90);
  // Deterministic reproducibility with identical seed
  assert.equal(res1.replicatedSummary!.goodUnitsMean, res2.replicatedSummary!.goodUnitsMean);
  assert.equal(res1.replicatedSummary!.goodUnitsCi95HalfWidth, res2.replicatedSummary!.goodUnitsCi95HalfWidth);
});

test('Package 7 (Item 17): SHA-256 hashing detects drawing revisions and provenance record captures seed, hash, version, operator & drops', () => {
  const revA = parseDxfToProject(buildSimpleDxf('Press Rev A'), 'ClientFloor.dxf');
  const revB = parseDxfToProject(buildSimpleDxf('Press Rev B'), 'ClientFloor.dxf');

  const hashA = revA.project.cadImportMeta?.sourceFileHash;
  const hashB = revB.project.cadImportMeta?.sourceFileHash;
  assert.ok(hashA && /^[0-9a-f]{64}$/.test(hashA), `Expected 64-char SHA-256 hex, got ${hashA}`);
  assert.ok(hashB && /^[0-9a-f]{64}$/.test(hashB));
  assert.notEqual(hashA, hashB, 'Different revisions of the same drawing must produce different SHA-256 hashes');
  assert.equal(hashA, sha256HexSync(buildSimpleDxf('Press Rev A')));

  revA.project.operatorName = 'Eng. Mina Khairat';
  revA.project.cadImportMeta!.droppedItemCount = 3;
  revA.project.cadImportMeta!.acceptedDropCount = 3;
  const prov = buildRunProvenanceMetadata(revA.project, null);
  assert.equal(prov.appVersion, APP_VERSION);
  assert.equal(prov.seed, revA.project.simulationConfig.randomSeed);
  assert.equal(prov.operatorName, 'Eng. Mina Khairat');
  assert.equal(prov.sourceFileName, 'ClientFloor.dxf');
  assert.equal(prov.sourceFileHash, hashA);
  assert.equal(prov.acceptedDropCount, 3);
});

test('Package 7 (Item 19): Full library archive exports and restores multiple projects intact', () => {
  const p1 = createDesertAirCoolerProject();
  const p2 = createMegaFactoryReferenceProject();
  const archiveJson = serializeLibraryArchive([p1, p2], [], APP_VERSION);
  const restored = parseLibraryArchive(archiveJson);

  assert.equal(restored.skippedCount, 0);
  assert.equal(restored.projects.length, 2);
  assert.equal(restored.projects[0].id, p1.id);
  assert.equal(restored.projects[1].id, p2.id);
  assert.equal(restored.projects[0].layoutObjects.length, p1.layoutObjects.length);
  assert.equal(restored.projects[1].layoutObjects.length, p2.layoutObjects.length);

  assert.throws(() => parseLibraryArchive('{"hello":"world"}'), /mk_linesim_library_archive/);
});

test('Package 7 (Items 20 & 21): Selectable-text KPI PDF carries OEE/A/P/Q, steady-state, 95% CI, provenance & stage table matching KPI/Stage CSVs', async () => {
  const sample = createDesertAirCoolerProject();
  sample.operatorName = 'Eng. Mina Khairat';
  sample.cadImportMeta = {
    sourceFileName: 'Plant_Rev3.dxf',
    sourceFileHash: sha256HexSync('Plant_Rev3_content'),
    format: 'dxf',
  };
  sample.simulationConfig.warmupSec = 1800;
  const result = runReplicatedStudy(sample, 10);

  const doc = await buildKpiPdfDocument(sample, result, {
    orientation: 'landscape',
    paperSize: 'a4',
    isAr: false,
  });
  const pdfRaw = doc.output().replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  // Native selectable text in PDF stream
  assert.ok(pdfRaw.includes('OEE ='), 'Selectable PDF must contain OEE');
  assert.ok(pdfRaw.includes('Availability (A) ='), 'Selectable PDF must contain Availability');
  assert.ok(pdfRaw.includes('Performance (P) ='), 'Selectable PDF must contain Performance');
  assert.ok(pdfRaw.includes('Quality (Q) ='), 'Selectable PDF must contain Quality');
  assert.ok(pdfRaw.includes('Warm-Up & Steady-State'), 'Selectable PDF must contain Steady-State warm-up section');
  assert.ok(pdfRaw.includes('Replicated Good Units (N=10'), 'Selectable PDF must contain Replicated 95% CI');
  assert.ok(pdfRaw.includes(`Random Seed: ${sample.simulationConfig.randomSeed}`), 'Selectable PDF must carry random seed');
  assert.ok(pdfRaw.includes('Plant_Rev3.dxf'), 'Selectable PDF must carry source drawing name');
  assert.ok(pdfRaw.includes(sample.cadImportMeta.sourceFileHash!), 'Selectable PDF must carry SHA-256 hash');
  assert.ok(pdfRaw.includes(APP_VERSION), 'Selectable PDF must carry app version');
  assert.ok(pdfRaw.includes('Eng. Mina Khairat'), 'Selectable PDF must carry operator name');
  assert.ok(pdfRaw.includes('Line Balance (Static'), 'Selectable PDF must label Line Balance as static');

  // KPI CSV & Stage-Table CSV parity
  const kpiCsv = buildKpiCsv(sample, result, false);
  const stageCsv = buildStageTableCsv(sample, result, false);
  assert.ok(kpiCsv.startsWith('\uFEFF'), 'KPI CSV must carry UTF-8 BOM for Excel');
  assert.ok(stageCsv.startsWith('\uFEFF'), 'Stage CSV must carry UTF-8 BOM for Excel');
  assert.ok(kpiCsv.includes(`Line OEE,${(result.kpis.oeePct ?? 0).toFixed(1)},%`));
  assert.ok(kpiCsv.includes(`Good Units,${result.kpis.goodUnits},units`));
  assert.ok(kpiCsv.includes(sample.cadImportMeta.sourceFileHash!));
  assert.ok(kpiCsv.includes(`Replications (N),10,runs`));

  for (const sa of result.stageAnalytics) {
    assert.ok(
      stageCsv.includes(`${sa.stageName},${sa.enteredCount},${sa.completedCount},${sa.scrapCount}`),
      `Stage CSV must include exact row for ${sa.stageName}`
    );
  }
});

test('Package 7 (Item 31) & Package 8 (Items 13, 28, 30): Session-only API key, 3D instancing/ceiling, select aria-labels, and Arabic sample localization', () => {
  // Item 31: Gemini API key is NEVER written to localStorage
  const aiModalSrc = fs.readFileSync(
    path.resolve('src/components/modals/AiLineArchitectModal.tsx'),
    'utf8'
  );
  assert.equal(
    aiModalSrc.includes('localStorage.setItem(GEMINI_KEY_STORAGE'),
    false,
    'API key must NEVER be persisted in localStorage'
  );
  assert.ok(
    aiModalSrc.includes('sessionStorage.setItem(GEMINI_KEY_STORAGE'),
    'API key must be stored in sessionStorage only'
  );

  // Item 13: 3D view uses InstancedMesh, disables per-frame shadowMap autoUpdate, and declares walkthrough ceiling
  const w3dSrc = fs.readFileSync(
    path.resolve('src/components/workspace/Workspace3D.tsx'),
    'utf8'
  );
  assert.ok(w3dSrc.includes('MAX_3D_WALKTHROUGH_OBJECTS = 600'));
  assert.ok(w3dSrc.includes('new THREE.InstancedMesh('));
  assert.ok(w3dSrc.includes('renderer.shadowMap.autoUpdate = false'));

  // Item 28: Building-type and simulation-speed selects have programmatic aria-labels
  assert.ok(w3dSrc.includes('aria-label={isAr ? \'نوع مبنى وبيئة المصنع ثلاثية الأبعاد\''));
  const bottomSrc = fs.readFileSync(
    path.resolve('src/components/panels/BottomSimPanel.tsx'),
    'utf8'
  );
  assert.ok(bottomSrc.includes('aria-label={isAr ? \'سرعة المحاكاة\''));
  assert.ok(bottomSrc.includes('aria-label={isAr ? \'تصفية نوع الحدث\''));

  // Item 30: Shipped sample localizes all object, stage, zone, and product names cleanly into Arabic & back
  const sampleEn = createDesertAirCoolerProject();
  const sampleAr = localizeSampleProject(sampleEn, 'ar');
  assert.ok(/[\u0600-\u06FF]/.test(sampleAr.name), `Expected Arabic project name, got ${sampleAr.name}`);
  for (const obj of sampleAr.layoutObjects) {
    assert.ok(
      /[\u0600-\u06FF]/.test(obj.name),
      `Sample object "${obj.name}" must be localized in Arabic mode (no raw English sample object names)`
    );
  }
  for (const st of sampleAr.stages) {
    assert.ok(/[\u0600-\u06FF]/.test(st.name), `Sample stage "${st.name}" must be localized in Arabic mode`);
  }
  const roundTripEn = localizeSampleProject(sampleAr, 'en');
  assert.equal(roundTripEn.name, sampleEn.name);
  assert.equal(roundTripEn.layoutObjects[0].name, sampleEn.layoutObjects[0].name);

  // Item 32: First paint HTML never preloads Three.js, jsPDF, PDF.js, Chart.js, or LibreDWG
  const distHtmlPath = path.resolve('dist/index.html');
  if (fs.existsSync(distHtmlPath)) {
    const html = fs.readFileSync(distHtmlPath, 'utf8');
    assert.equal(html.includes('vendor-three'), false, 'First paint must not load Three.js');
    assert.equal(html.includes('vendor-pdf'), false, 'First paint must not load jsPDF / PDF.js');
    assert.equal(html.includes('vendor-charts'), false, 'First paint must not load Chart.js');
    assert.equal(html.includes('vendor-cad'), false, 'First paint must not load LibreDWG');
  }
});
