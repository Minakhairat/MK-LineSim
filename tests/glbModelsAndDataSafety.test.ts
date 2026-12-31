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
