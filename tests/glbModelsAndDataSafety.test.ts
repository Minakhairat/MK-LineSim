import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_CURATED_GLB_FILES,
  EQUIPMENT_GLB_CATALOG,
  WORKER_GLB_CATALOG,
  computeUniformFloorFit,
  getGlbSpecForEquipment,
  getGlbSpecForWorkerIndex,
  resolveGlbModelUrl,
} from '../src/three/glbModelRegistry';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { createMegaFactoryReferenceProject } from '../src/data/megaFactoryReferenceProject';
import {
  migrateProjectSchema,
  parseLibraryArchive,
  serializeLibraryArchive,
} from '../src/storage/indexedDb';
import { getT } from '../src/i18n/translations';
import type { EquipmentCategory, LayoutObject, ProjectData } from '../src/types/project';

const REPO_ROOT = process.cwd();
const MODELS_DIR = path.join(REPO_ROOT, 'public', 'models');

const VALID_EQUIPMENT_CATEGORIES: ReadonlySet<EquipmentCategory> = new Set([
  'conveyor_belt',
  'roller_conveyor',
  'pallet_conveyor',
  'incline_conveyor',
  'assembly_table',
  'workstation',
  'injection_molding',
  'hydraulic_press',
  'cutting_machine',
  'laser_cutter',
  'cnc_machine',
  'welding_machine',
  'painting_equipment',
  'testing_machine',
  'checkweigher',
  'filling_machine',
  'labeling_machine',
  'packaging_machine',
  'stretch_wrapper_turntable',
  'stretch_wrapper_arm',
  'shrink_tunnel',
  'carton_sealer',
  'strapping_machine',
  'palletizer_robot',
  'material_handling',
  'storage_rack',
  'pallet_wood_euro',
  'pallet_wood_std',
  'pallet_wood_heavy',
  'pallet_plastic_euro',
  'pallet_plastic_heavy',
  'pallet_plastic_compact',
  'forklift',
  'pallet_jack',
  'agv_cart',
  'buffer',
]);

test('GLB Assets: all 21 curated CC0 .glb binaries exist and pass strict glTF 2.0 header & self-contained check', () => {
  assert.equal(ALL_CURATED_GLB_FILES.length, 21, 'Expected 21 curated CC0 GLB files');

  for (const filename of ALL_CURATED_GLB_FILES) {
    const absPath = path.join(MODELS_DIR, filename);
    assert.ok(fs.existsSync(absPath), `Missing GLB file on disk: public/models/${filename}`);

    const buf = fs.readFileSync(absPath);
    assert.ok(buf.length >= 20, `${filename} is truncated (< 20 bytes)`);

    // glTF 2.0 binary header: magic 'glTF' (0x46546C67), version 2, exact byte length
    const magic = buf.subarray(0, 4).toString('ascii');
    const version = buf.readUInt32LE(4);
    const totalLength = buf.readUInt32LE(8);
    assert.equal(magic, 'glTF', `${filename} invalid magic: ${magic}`);
    assert.equal(version, 2, `${filename} expected glTF v2, got v${version}`);
    assert.equal(totalLength, buf.length, `${filename} header length mismatch`);

    // Chunk 0 must be JSON (0x4E4F534A) and parse cleanly with zero external URIs
    const jsonChunkLen = buf.readUInt32LE(12);
    const jsonChunkType = buf.readUInt32LE(16);
    assert.equal(jsonChunkType, 0x4e4f534a, `${filename} first chunk is not JSON`);

    const jsonText = buf.subarray(20, 20 + jsonChunkLen).toString('utf8');
    const gltfJson = JSON.parse(jsonText) as {
      asset?: { version?: string };
      meshes?: unknown[];
      buffers?: Array<{ uri?: string }>;
      images?: Array<{ uri?: string }>;
      animations?: Array<{ name?: string }>;
    };
    assert.equal(gltfJson.asset?.version, '2.0', `${filename} asset.version != 2.0`);
    assert.ok((gltfJson.meshes?.length ?? 0) >= 1, `${filename} has no meshes`);

    // Verify fully self-contained binary (no external file URIs that could 404 on GitHub Pages)
    for (const b of gltfJson.buffers ?? []) {
      assert.ok(!b.uri || b.uri.startsWith('data:'), `${filename} has external buffer URI: ${b.uri}`);
    }
    for (const img of gltfJson.images ?? []) {
      assert.ok(!img.uri || img.uri.startsWith('data:'), `${filename} has external image URI: ${img.uri}`);
    }
  }
});

test('GLB Workers: all 4 realistic person-*.glb models carry PBR textures, baseYawDeg=180, and floor ring at y=0.02', () => {
  assert.equal(WORKER_GLB_CATALOG.length, 4);
  const expectedFiles = [
    'person-factory-worker.glb',
    'person-line-worker.glb',
    'person-warehouse-worker.glb',
    'person-engineer-character.glb',
  ];
  assert.deepEqual(
    WORKER_GLB_CATALOG.map((w) => w.file),
    expectedFiles
  );
  for (const w of WORKER_GLB_CATALOG) {
    assert.equal(w.baseYawDeg, 180, `${w.file} must set baseYawDeg=180 so workers face their machine at rotationDeg=0`);
    const buf = fs.readFileSync(path.join(MODELS_DIR, w.file));
    const jsonChunkLen = buf.readUInt32LE(12);
    const gltfJson = JSON.parse(buf.subarray(20, 20 + jsonChunkLen).toString('utf8')) as {
      images?: unknown[];
      materials?: Array<{ name?: string }>;
    };
    assert.ok((gltfJson.images?.length ?? 0) >= 1, `${w.file} must have embedded PBR textures (not untextured enamel)`);
  }

  // Verify Workspace3D puts worker status ring on floor (y=0.02), never floating above heads (y=1.92)
  const w3dSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'workspace', 'Workspace3D.tsx'),
    'utf8'
  );
  assert.ok(w3dSrc.includes('badgeMesh.position.y = 0.02'), 'Worker status ring must sit at y=0.02');
  assert.ok(!w3dSrc.includes('badgeMesh.position.y = 1.92'), 'Floating head halo y=1.92 must be removed');
});

test('DATA SAFETY Rules 1-4: every GLB catalog key is an existing EquipmentCategory and never mutates project objects', () => {
  for (const key of Object.keys(EQUIPMENT_GLB_CATALOG)) {
    assert.ok(
      VALID_EQUIPMENT_CATEGORIES.has(key as EquipmentCategory),
      `GLB catalog key "${key}" is not an existing EquipmentCategory`
    );
  }

  const projects: ProjectData[] = [
    createDesertAirCoolerProject(),
    createMegaFactoryReferenceProject(),
  ];

  for (const proj of projects) {
    const beforeSnapshot = JSON.stringify(proj);
    let mappedCount = 0;
    for (const obj of proj.layoutObjects) {
      const spec = getGlbSpecForEquipment(obj);
      if (spec) mappedCount++;
    }
    assert.ok(mappedCount > 0, `Expected mapped GLB equipment in ${proj.name}`);
    // Rendering registry lookup MUST NEVER mutate project data
    assert.equal(JSON.stringify(proj), beforeSnapshot, `${proj.name} was mutated by GLB lookup`);

    // Round-trip through schema migration & JSON backup archive preserves every object & setting verbatim
    const migrated = migrateProjectSchema(JSON.parse(beforeSnapshot));
    assert.equal(migrated.id, proj.id);
    assert.equal(migrated.name, proj.name);
    assert.equal(migrated.layoutObjects.length, proj.layoutObjects.length);
    assert.equal(migrated.workers.length, proj.workers.length);
    assert.equal(migrated.stages.length, proj.stages.length);
    assert.equal(migrated.products.length, proj.products.length);
    assert.equal(migrated.simulationConfig.durationSec, proj.simulationConfig.durationSec);
    assert.equal(migrated.simulationConfig.arrivalIntervalSec, proj.simulationConfig.arrivalIntervalSec);
    assert.equal(migrated.simulationConfig.maxPlannedUnits, proj.simulationConfig.maxPlannedUnits);
    assert.equal(migrated.simulationConfig.speedMultiplier, proj.simulationConfig.speedMultiplier);
    assert.equal(migrated.simulationConfig.enableBreakdowns, proj.simulationConfig.enableBreakdowns);
    assert.equal(migrated.simulationConfig.randomSeed, proj.simulationConfig.randomSeed);
    assert.deepEqual(migrated.simulationConfig.shifts, proj.simulationConfig.shifts);

    for (let i = 0; i < proj.layoutObjects.length; i++) {
      const a = proj.layoutObjects[i];
      const b = migrated.layoutObjects[i];
      assert.equal(b.id, a.id);
      assert.equal(b.category, a.category);
      assert.deepEqual(b.geometry.position, a.geometry.position);
      assert.equal(b.geometry.rotationDeg, a.geometry.rotationDeg);
      assert.deepEqual(b.geometry.dimensions, a.geometry.dimensions);
      assert.equal(b.stageId, a.stageId);
    }

    // Rule 8: Backup JSON archive roundtrip preserves the exact project
    const archiveJson = serializeLibraryArchive([proj], []);
    const parsed = parseLibraryArchive(archiveJson);
    assert.equal(parsed.projects.length, 1);
    assert.equal(parsed.projects[0].layoutObjects.length, proj.layoutObjects.length);
    assert.deepEqual(parsed.projects[0].layoutObjects[0].geometry, proj.layoutObjects[0].geometry);
  }
});

test('DATA SAFETY Rules 6-7: IndexedDB schema version stays at 1 without destructive store drops & Workbox does not precache .glb', () => {
  const idbSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'storage', 'indexedDb.ts'), 'utf8');
  assert.match(idbSrc, /const DB_NAME\s*=\s*'mk_linesim_db'/, 'IndexedDB name changed');
  assert.match(idbSrc, /const DB_VERSION\s*=\s*1;/, 'IndexedDB version must stay 1 unless migrated forward');
  assert.ok(!idbSrc.includes('deleteObjectStore'), 'IndexedDB must never drop an existing object store');

  const viteCfg = fs.readFileSync(path.join(REPO_ROOT, 'vite.config.ts'), 'utf8');
  const globMatch = viteCfg.match(/globPatterns:\s*\[([^\]]+)\]/);
  assert.ok(globMatch, 'Workbox globPatterns missing in vite.config.ts');
  assert.ok(!globMatch[1].includes('glb'), 'Workbox precache must NOT include .glb files');
});

test('GLB Math: uniform scaling, negative min_y floor lift to exact y=0.000m, axis alignment, and conveyor tiling', () => {
  // Mint.gg centered model with negative min_y = -0.947 must lift cleanly to y = 0.000m
  const pressFit = computeUniformFloorFit(
    { x: -0.6, y: -0.947, z: -0.5 },
    { x: 0.6, y: 0.947, z: 0.5 },
    { length: 2.4, width: 2.0, height: 2.8 }
  );
  assert.ok(pressFit.scale > 0);
  const bottomYAfterLift = -0.947 * pressFit.scale + pressFit.offsetY;
  assert.ok(Math.abs(bottomYAfterLift) < 1e-9, `Expected bottom y=0, got ${bottomYAfterLift}`);
  assert.ok(Math.abs(pressFit.offsetX) < 1e-9);
  assert.ok(Math.abs(pressFit.offsetZ) < 1e-9);
  assert.equal(pressFit.tileCount, 1);

  // Axis-swapped model (long along Z, target long along X) auto-rotates 90° around Y
  const rotatedFit = computeUniformFloorFit(
    { x: -0.5, y: 0, z: -2.0 },
    { x: 0.5, y: 1.5, z: 2.0 },
    { length: 8.0, width: 2.0, height: 2.6 }
  );
  assert.ok(Math.abs(rotatedFit.yawRad - Math.PI / 2) < 1e-9, 'Expected 90° Y alignment');
  assert.ok(Math.abs(rotatedFit.scale - 2.0) < 0.01, `Expected uniform scale ~2.0, got ${rotatedFit.scale}`);

  // Conveyor belt tiling repeats uniformly along length instead of stretching
  const beltFit = computeUniformFloorFit(
    { x: -1.0, y: -0.378, z: -0.4 },
    { x: 1.0, y: 0.422, z: 0.4 },
    { length: 10.0, width: 0.9, height: 0.9 },
    { tileAlongX: true, maxTiles: 8 }
  );
  assert.ok(beltFit.tileCount >= 3 && beltFit.tileCount <= 6, `Expected 3..6 conveyor tiles, got ${beltFit.tileCount}`);
  assert.ok(beltFit.tileStepX * beltFit.tileCount <= 10.0 + 1e-6, 'Tiles must stay inside conveyor length');
  assert.ok(Math.abs(-0.378 * beltFit.scale + beltFit.offsetY) < 1e-9, 'Conveyor must stand at y=0');
});

test('GLB Selection Rules: Photo-to-3D custom models & ultra-long >18m conveyors keep procedural/custom meshes', () => {
  const sample = createDesertAirCoolerProject();
  const baseObj: LayoutObject = JSON.parse(JSON.stringify(sample.layoutObjects[0]));

  // Custom Photo-to-3D object must NOT be overridden by generic GLB
  const customObj: LayoutObject = {
    ...baseObj,
    category: 'hydraulic_press',
    customModel: {
      archetype: 'press',
      primaryColor: '#1d4ed8',
      parts: [{ shape: 'box', x: 0, y: 0.5, z: 0, w: 1, h: 1, d: 1, color: '#1d4ed8' }],
    },
  };
  assert.equal(getGlbSpecForEquipment(customObj), null);

  // Ultra-long 42m conveyor stays procedural while 6m conveyor uses tiled GLB
  const longConv: LayoutObject = {
    ...baseObj,
    category: 'conveyor_belt',
    geometry: { ...baseObj.geometry, dimensions: { length: 42, width: 1.0, height: 0.85 } },
  };
  const shortConv: LayoutObject = {
    ...baseObj,
    category: 'conveyor_belt',
    geometry: { ...baseObj.geometry, dimensions: { length: 6, width: 1.0, height: 0.85 } },
  };
  assert.equal(getGlbSpecForEquipment(longConv), null);
  assert.equal(getGlbSpecForEquipment(shortConv)?.file, 'conveyor-belt.glb');

  // Base URL resolution works for both dev '/' and GitHub Pages '/MK-LineSim/'
  assert.equal(resolveGlbModelUrl('forklift.glb', '/'), '/models/forklift.glb');
  assert.equal(resolveGlbModelUrl('forklift.glb', '/MK-LineSim/'), '/MK-LineSim/models/forklift.glb');
  assert.equal(getGlbSpecForWorkerIndex(0).file, 'person-factory-worker.glb');
  assert.equal(getGlbSpecForWorkerIndex(5).file, 'person-line-worker.glb');
});

test('Footer & Export Copyright Year: updated to 2027 in EN, AR, PDF, and CAD exports', () => {
  const en = getT('en');
  const ar = getT('ar');
  assert.ok(en.copyright.includes('2027'), `EN copyright should include 2027: ${en.copyright}`);
  assert.ok(!en.copyright.includes('2026'), `EN copyright still includes 2026: ${en.copyright}`);
  assert.ok(ar.copyright.includes('2027'), `AR copyright should include 2027: ${ar.copyright}`);
  assert.ok(!ar.copyright.includes('2026'), `AR copyright still includes 2026: ${ar.copyright}`);

  const reportSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'utils', 'reportExporter.ts'), 'utf8');
  assert.ok(reportSrc.includes('© 2027 MK Tech'), 'reportExporter.ts missing 2027 copyright');
  assert.ok(!reportSrc.includes('© 2026 MK Tech'), 'reportExporter.ts still has 2026 copyright');

  const cadSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'utils', 'cadExporter.ts'), 'utf8');
  assert.ok(cadSrc.includes('Copyright (c) 2027'), 'cadExporter.ts missing 2027 copyright');
  assert.ok(!cadSrc.includes('Copyright (c) 2026'), 'cadExporter.ts still has 2026 copyright');
});

test('EquipmentTemplate.modelFile: manifest bindings, 14m injection moulder sizing, scale_factor/min_y lift & unmapped procedural fallback', async () => {
  const { BUILTIN_EQUIPMENT_TEMPLATES } = await import('../src/data/equipmentCatalog');
  const injTpl = BUILTIN_EQUIPMENT_TEMPLATES.find((t) => t.id === 'tpl_injection_molding');
  assert.ok(injTpl, 'tpl_injection_molding missing');
  assert.equal(injTpl.modelFile, 'injection-moulding-250t.glb');
  assert.equal(injTpl.modelManifest?.category, 'production-machines');
  assert.equal(injTpl.modelManifest?.subcategory, 'injection-moulding');

  const rackTpl = BUILTIN_EQUIPMENT_TEMPLATES.find((t) => t.id === 'tpl_storage_rack');
  assert.ok(rackTpl, 'tpl_storage_rack missing');
  assert.equal(rackTpl.modelFile, 'warehouse-pallet-rack.glb');
  assert.equal(rackTpl.modelManifest?.category, 'material-handling');
  assert.equal(rackTpl.modelManifest?.subcategory, 'pallets');
  assert.equal(rackTpl.modelManifest?.scaleFactor, 0.602);
  assert.equal(rackTpl.modelManifest?.minY, -0.968);

  // Templates with no model in the library MUST stay undefined and render procedurally unchanged
  const unmappedIds = ['tpl_packaging_machine', 'tpl_painting_equipment', 'tpl_filling_machine', 'tpl_checkweigher'];
  const sample = createDesertAirCoolerProject();
  const baseObj: LayoutObject = JSON.parse(JSON.stringify(sample.layoutObjects[0]));
  for (const id of unmappedIds) {
    const tpl = BUILTIN_EQUIPMENT_TEMPLATES.find((t) => t.id === id);
    assert.ok(tpl, `Missing template ${id}`);
    assert.equal(tpl.modelFile, undefined, `${id} should not declare a modelFile`);
    const obj: LayoutObject = { ...baseObj, templateId: tpl.id, category: tpl.category };
    assert.equal(getGlbSpecForEquipment(obj), null, `${id} must fall back to procedural mesh`);
  }

  // Acceptance: a 14 m injection moulding machine fits its full 14 m footprint & stands at y = 0.000 m
  const injObj: LayoutObject = {
    ...baseObj,
    templateId: 'tpl_injection_molding',
    category: 'injection_molding',
    geometry: {
      position: { x: 10, y: 0, z: 8 },
      dimensions: { length: 14.0, width: 4.5, height: 3.2 },
      rotationDeg: 0,
      clearanceM: 0.8,
    },
  };
  const injSpec = getGlbSpecForEquipment(injObj);
  assert.equal(injSpec?.file, 'injection-moulding-250t.glb');
  const fit14m = computeUniformFloorFit(
    { x: -4.35, y: 0, z: -1.351 },
    { x: 4.35, y: 3.61, z: 1.351 },
    injObj.geometry.dimensions,
    { manifestScaleFactor: injSpec?.scaleFactor, manifestMinY: injSpec?.manifestMinY }
  );
  assert.ok(Math.abs(fit14m.fittedLengthM - 14.0) < 0.05, `Expected ~14.0m length, got ${fit14m.fittedLengthM}`);
  assert.ok(fit14m.fittedWidthM <= 4.5 + 1e-6, `Width ${fit14m.fittedWidthM} exceeded 4.5m footprint`);
  assert.ok(Math.abs(0 * fit14m.scale + fit14m.offsetY) < 1e-9, 'Injection moulder must stand at y=0');
  // Footprint & clearance on the data object are never mutated
  assert.deepEqual(injObj.geometry.dimensions, { length: 14.0, width: 4.5, height: 3.2 });
  assert.equal(injObj.geometry.clearanceM, 0.8);

  // Manifest scale_factor (0.602) & negative min_y (-0.968) on storage rack lift lowest vertex cleanly to y = 0
  const rackFit = computeUniformFloorFit(
    { x: -0.6445, y: -0.968, z: -0.2805 },
    { x: 0.6445, y: 0.944, z: 0.2805 },
    rackTpl.defaultDimensions,
    { manifestScaleFactor: rackTpl.modelManifest?.scaleFactor, manifestMinY: rackTpl.modelManifest?.minY }
  );
  assert.ok(Math.abs(-0.968 * rackFit.scale + rackFit.offsetY) < 1e-9, 'Storage rack must stand at y=0');
  assert.ok(rackFit.fittedLengthM <= rackTpl.defaultDimensions.length + 1e-6);
  assert.ok(rackFit.fittedWidthM <= rackTpl.defaultDimensions.width + 1e-6);

  // Every template with a modelFile/modelManifest points to an existing verified GLB via manifest.json path (zero 404s)
  const publicManifestPath = path.join(MODELS_DIR, 'manifest.json');
  const srcManifestPath = path.join(REPO_ROOT, 'src', 'data', 'modelsManifest.json');
  assert.ok(fs.existsSync(publicManifestPath), 'public/models/manifest.json must exist');
  assert.equal(
    fs.readFileSync(publicManifestPath, 'utf8'),
    fs.readFileSync(srcManifestPath, 'utf8'),
    'public/models/manifest.json and src/data/modelsManifest.json must stay identical'
  );
  const manifestData = JSON.parse(fs.readFileSync(publicManifestPath, 'utf8')) as {
    models: Array<{ id: string; path: string }>;
  };
  for (const entry of manifestData.models) {
    assert.ok(
      entry.path.startsWith('models/') && !entry.path.includes('01-production-machines'),
      `Manifest path must be deployed relative path under models/, got: ${entry.path}`
    );
    const onDisk = path.join(REPO_ROOT, 'public', entry.path);
    assert.ok(fs.existsSync(onDisk), `Manifest entry points to missing file (would 404): ${entry.path}`);
    assert.equal(resolveGlbModelUrl(entry.path, '/MK-LineSim/'), `/MK-LineSim/${entry.path}`);
  }

  for (const tpl of BUILTIN_EQUIPMENT_TEMPLATES) {
    if (!tpl.modelFile) continue;
    assert.ok(tpl.modelManifest?.manifestPath, `${tpl.id} must have modelManifest.manifestPath`);
    const resolvedDisk = path.join(REPO_ROOT, 'public', tpl.modelManifest.manifestPath);
    assert.ok(
      fs.existsSync(resolvedDisk),
      `Template ${tpl.id} manifestPath would 404 on deploy: ${tpl.modelManifest.manifestPath}`
    );
  }

  // Real-size machine fit: a 250t injection moulder (8.70 × 2.702 × 3.61m, scale_status='real')
  // inside a narrow 14m × 1.8m slot MUST keep its real 8.70m footprint & 3.61m height (NEVER shrink to 5.8m)
  const narrowSlotFit = computeUniformFloorFit(
    { x: -4.35, y: 0, z: -1.351 },
    { x: 4.35, y: 3.61, z: 1.351 },
    { length: 14.0, width: 1.8, height: 2.1 },
    {
      scaleStatus: injSpec?.scaleStatus,
      manifestScaleFactor: injSpec?.scaleFactor,
      manifestMinY: injSpec?.manifestMinY,
    }
  );
  assert.ok(
    narrowSlotFit.fittedLengthM >= 8.69 && narrowSlotFit.fittedHeightM >= 3.6,
    `Real-scale 250t machine must never shrink to fit a narrow slot (got ${narrowSlotFit.fittedLengthM.toFixed(2)}m × ${narrowSlotFit.fittedHeightM.toFixed(2)}m)`
  );
  assert.ok(Math.abs(0 * narrowSlotFit.scale + narrowSlotFit.offsetY) < 1e-9, 'Machine must anchor to y=0');

  // Verify Workspace3D logs GLB errors and attaches visible fallback markers instead of swallowing errors
  const w3dSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'workspace', 'Workspace3D.tsx'),
    'utf8'
  );
  assert.ok(w3dSrc.includes('resolveGlbModelUrl(glbSpec.manifestPath)'), 'Equipment loader must use manifestPath');
  assert.ok(w3dSrc.includes('resolveGlbModelUrl(wSpec.manifestPath)'), 'Worker loader must use manifestPath');
  assert.ok(w3dSrc.includes('buildGlbFallbackMarker'), 'Failed GLB loads must attach visible fallback marker');
  assert.ok(w3dSrc.includes('glb-load-failure-badge'), 'Failed GLB loads must surface visible warning badge');
});

test('Template GLB Coverage Report & Walk Collision Escape: explicit per-template reporting and unstuck walk recovery', async () => {
  const { getTemplateModelCoverageReport } = await import('../src/three/glbModelRegistry');
  const { BUILTIN_EQUIPMENT_TEMPLATES } = await import('../src/data/equipmentCatalog');
  const { resolveWalkCollision, findSafeWalkSpawn } = await import('../src/three/walkCollision');

  const report = getTemplateModelCoverageReport();
  assert.equal(report.length, BUILTIN_EQUIPMENT_TEMPLATES.length);
  const withGlb = report.filter((r) => r.hasGlbModel);
  const proceduralOnly = report.filter((r) => !r.hasGlbModel);
  assert.ok(withGlb.length >= 10, `Expected at least 10 GLB-backed templates, got ${withGlb.length}`);
  assert.ok(proceduralOnly.length >= 1, 'Expected explicit report of procedural-only templates');
  for (const row of proceduralOnly) {
    assert.equal(row.modelFile, null);
    assert.equal(row.status, 'unmapped_procedural_fallback');
    assert.ok(row.note.length > 5, `Procedural template ${row.templateId} must include explicit note`);
  }

  // If a walker starts overlapping an obstacle, resolveWalkCollision must allow moving outward instead of freezing
  const sample = createDesertAirCoolerProject();
  const m0 = sample.layoutObjects[0];
  const insideX = m0.geometry.position.x + m0.geometry.dimensions.length * 0.5;
  const insideZ = m0.geometry.position.z + m0.geometry.dimensions.width * 0.5;
  const stepOut = resolveWalkCollision({
    prevX: insideX,
    prevZ: insideZ,
    targetX: insideX,
    targetZ: insideZ + 0.35,
    currentFloor: 0,
    factory: sample.factory,
    layoutObjects: sample.layoutObjects,
  });
  const movedDist = Math.hypot(stepOut.x - insideX, stepOut.z - insideZ);
  assert.ok(movedDist > 0.1, `Walker starting inside obstacle must be able to escape, moved=${movedDist}`);

  // findSafeWalkSpawn near a large 14m machine must return a collision-free point
  const safe = findSafeWalkSpawn(insideX, insideZ, sample.factory, sample.layoutObjects);
  const verify = resolveWalkCollision({
    prevX: safe.x,
    prevZ: safe.z,
    targetX: safe.x + 0.05,
    targetZ: safe.z,
    currentFloor: 0,
    factory: sample.factory,
    layoutObjects: sample.layoutObjects,
  });
  assert.equal(verify.collided, false, 'findSafeWalkSpawn must return a walkable collision-free point');
});

