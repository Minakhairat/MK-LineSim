import test from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import type { DwgDatabase } from '@mlightcad/libredwg-web';
import {
  buildProjectFromCadGeometry,
  buildSemanticBoxesFromCadTexts,
  cleanAndFixCadLabel,
  decodeAutocadText,
  inspectDwgBinaryToProject,
  mergeNearbyCadTexts,
  parseDxfToProject,
  parsePossiblyTruncatedLayoutJson,
  parseSvgToProject,
} from '../src/engineering/cadLayoutImporter';
import {
  extractGeometryFromDwgDatabase,
  normalizeDwgSvgForVision,
  parseDwgBinaryToProject,
} from '../src/engineering/dwgRealParser';
import {
  estimateMetersPerPointFromDimensionTexts,
  parsePdfLayoutToProject,
} from '../src/engineering/pdfLayoutImporter';
import {
  createLayoutObjectFromPhotoSpec,
  generateCustomMachineFromPhoto,
} from '../src/engineering/photoTo3dMachine';
import {
  parsePossiblyTruncatedConsultantJson,
  tryParseLargeMultiDeptPromptOffline,
} from '../src/engineering/aiLineArchitect';
import { executeAiCommands } from '../src/engineering/aiAgentController';
import { migrateProjectSchema } from '../src/storage/indexedDb';
import { validateProject } from '../src/simulation/validator';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import { createMegaFactoryReferenceProject } from '../src/data/megaFactoryReferenceProject';
import { getAdminBuildingsForFactory } from '../src/three/proceduralModels';

function makeRectLwpolyline(layer: string, x1: number, y1: number, x2: number, y2: number): string {
  return [
    '0', 'LWPOLYLINE',
    '8', layer,
    '90', '4',
    '70', '1',
    '10', String(x1), '20', String(y1),
    '10', String(x2), '20', String(y1),
    '10', String(x2), '20', String(y2),
    '10', String(x1), '20', String(y2),
  ].join('\n');
}

function makeTextEntity(layer: string, x: number, y: number, text: string): string {
  return ['0', 'TEXT', '8', layer, '10', String(x), '20', String(y), '1', text].join('\n');
}

test('DXF CAD importer parses millimeter AutoCAD floorplan with walls, machines, conveyors, zones & labels into a 0-error simulatable 2D+3D factory', () => {
  const sampleDxf = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$INSUNITS', '70', '4', // millimeters!
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    // Outer factory building boundary: 30m x 18m (in mm)
    makeRectLwpolyline('WALLS', 0, 0, 30000, 18000),
    // Supermarket storage zone
    makeRectLwpolyline('ZONE_RAW_STORAGE', 1000, 2000, 5000, 14000),
    makeTextEntity('LABELS', 3000, 8000, 'Raw Supermarket'),
    // Machine 1: Hydraulic Press
    makeRectLwpolyline('MACHINES', 7000, 7000, 9200, 8800),
    makeTextEntity('LABELS', 8100, 7900, 'Hydraulic Press 200T'),
    // Conveyor 1 (3.2m x 0.85m)
    makeRectLwpolyline('CONVEYOR', 9400, 7500, 12600, 8350),
    // Machine 2: Spot Welder
    makeRectLwpolyline('MACHINES', 13000, 7000, 15000, 8600),
    makeTextEntity('LABELS', 14000, 7800, 'Spot Welder 1'),
    // Conveyor 2 (3.2m x 0.85m)
    makeRectLwpolyline('CONVEYOR', 15200, 7500, 18400, 8350),
    // Machine 3: CNC Machining
    makeRectLwpolyline('MACHINES', 18800, 7000, 21200, 8800),
    makeTextEntity('LABELS', 20000, 7900, 'CNC Milling Cell'),
    '0', 'ENDSEC',
    '0', 'EOF',
  ].join('\n');

  const summary = parseDxfToProject(sampleDxf, 'MyPlant_Layout.dxf');
  assert.equal(summary.format, 'dxf');
  assert.equal(summary.detectedUnit, 'mm');
  assert.equal(summary.machineCount, 3, `Expected 3 machines, got ${summary.machineCount}`);
  assert.equal(summary.conveyorCount, 2, `Expected 2 conveyors, got ${summary.conveyorCount}`);
  assert.ok(summary.zoneCount >= 1, 'Supermarket zone should be detected');

  // Verify CAD labels attached to real machines
  const names = summary.project.layoutObjects.map((o) => o.name);
  assert.ok(names.some((n) => /Hydraulic Press/i.test(n)), `Missing Press label in ${names.join(', ')}`);
  assert.ok(names.some((n) => /Spot Welder/i.test(n)), `Missing Welder label in ${names.join(', ')}`);
  assert.ok(names.some((n) => /CNC Milling/i.test(n)), `Missing CNC label in ${names.join(', ')}`);

  // 0 validation errors and runnable in DES!
  const errors = validateProject(summary.project).filter((i) => i.severity === 'error');
  assert.equal(errors.length, 0, `DXF imported project must have 0 errors, got: ${JSON.stringify(errors)}`);
  const sim = new DiscreteEventSimulationEngine(summary.project).runToCompletion();
  assert.ok(sim.kpis.goodUnits > 100, `Imported DXF factory should simulate cleanly, got ${sim.kpis.goodUnits} units`);
});

test('SVG & binary DWG CAD importers produce clean 0-error 2D+3D factories', () => {
  const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="500">
    <rect id="building_wall" x="10" y="10" width="880" height="480" />
    <rect id="press_station" x="120" y="180" width="90" height="70" />
    <text x="165" y="215">Press 100T</text>
    <rect id="belt_conveyor_1" x="230" y="200" width="140" height="30" />
    <rect id="welder_station" x="390" y="180" width="90" height="70" />
    <text x="435" y="215">Welder 1</text>
  </svg>`;
  const svgRes = parseSvgToProject(sampleSvg, 'ShopFloor.svg');
  assert.equal(svgRes.format, 'svg');
  assert.ok(svgRes.machineCount >= 2);
  assert.equal(validateProject(svgRes.project).filter((i) => i.severity === 'error').length, 0);

  // Legacy synchronous binary DWG inspector backwards compatibility
  const dwgBytes = new TextEncoder().encode(
    'AC1032\x00\x00\x01\x02PRESS_250T\x00WELDER_CELL_1\x00CNC_ROUTER_01\x00PACKING_LINE\x00'
  );
  const dwgRes = inspectDwgBinaryToProject(dwgBytes, 'Factory_Main.dwg');
  assert.equal(dwgRes.format, 'dwg');
  assert.equal(dwgRes.dwgVersion, 'AutoCAD 2018–2025');
  assert.ok(dwgRes.machineCount >= 4);
  assert.equal(validateProject(dwgRes.project).filter((i) => i.severity === 'error').length, 0);
});

test('Photo-to-3D Machine engine converts a machine photo & description into a multi-part textured 3D LayoutObject', async () => {
  const spec = await generateCustomMachineFromPhoto({
    fileName: 'hydraulic_press_photo.jpg',
    userNote: 'مكبس هيدروليكي 250 طن',
    imageFeatures: {
      primaryColor: '#1E40AF',
      secondaryColor: '#0F172A',
      accentColor: '#EF4444',
      aspectRatio: 1.3,
      photoDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    },
  });

  assert.equal(spec.customModel.archetype, 'press');
  assert.equal(spec.customModel.primaryColor, '#1E40AF');
  assert.ok((spec.customModel.parts?.length ?? 0) >= 6, 'Hydraulic press must have detailed multi-part 3D geometry');
  assert.equal(spec.customModel.referencePhotoDataUrl, 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');

  const obj = createLayoutObjectFromPhotoSpec(spec, { x: 10, z: 6 });
  assert.equal(obj.kind, 'machine');
  assert.equal(obj.customModel?.archetype, 'press');
  assert.equal(obj.geometry.position.x, 10);
});

test('Real LibreDWG database extractor decodes millimeter blocks, LINE rectangles, nested deduplication, columns & Arabic Unicode MTEXT', () => {
  assert.equal(decodeAutocadText('{\\fArial;\\U+0645\\U+0643\\U+0628\\U+0633 100T}'), 'مكبس 100T');

  const mockDb = {
    header: { INSUNITS: 4 }, // mm
    tables: {
      BLOCK_RECORD: {
        entries: [
          {
            name: 'BLK_HYDRAULIC_PRESS',
            entities: [
              {
                type: 'LWPOLYLINE',
                layer: 'MACHINES',
                vertices: [
                  { x: -1200, y: -900 },
                  { x: 1200, y: -900 },
                  { x: 1200, y: 900 },
                  { x: -1200, y: 900 },
                ],
              },
            ],
          },
        ],
      },
    },
    entities: [
      // Outer hall wall 28m x 16m
      {
        type: 'LWPOLYLINE',
        layer: 'WALLS',
        vertices: [
          { x: 0, y: 0 },
          { x: 28000, y: 0 },
          { x: 28000, y: 16000 },
          { x: 0, y: 16000 },
        ],
      },
      // Machine 1 via INSERT block with ATTRIB
      {
        type: 'INSERT',
        layer: 'EQUIPMENT',
        name: 'BLK_HYDRAULIC_PRESS',
        insertionPoint: { x: 6000, y: 8000, z: 0 },
        xScale: 1,
        yScale: 1,
        zScale: 1,
        rotation: 0,
        attribs: [{ text: '\\U+0645\\U+0643\\U+0628\\U+0633 100T' }],
      },
      // Conveyor via LWPOLYLINE
      {
        type: 'LWPOLYLINE',
        layer: 'CONVEYOR',
        vertices: [
          { x: 8000, y: 7600 },
          { x: 11500, y: 7600 },
          { x: 11500, y: 8400 },
          { x: 8000, y: 8400 },
        ],
      },
      // Machine 2 drawn strictly out of 4 separate LINE segments (common in AutoCAD!)
      { type: 'LINE', layer: 'WELDING', startPoint: { x: 12000, y: 7000, z: 0 }, endPoint: { x: 14200, y: 7000, z: 0 } },
      { type: 'LINE', layer: 'WELDING', startPoint: { x: 14200, y: 7000, z: 0 }, endPoint: { x: 14200, y: 9000, z: 0 } },
      { type: 'LINE', layer: 'WELDING', startPoint: { x: 14200, y: 9000, z: 0 }, endPoint: { x: 12000, y: 9000, z: 0 } },
      { type: 'LINE', layer: 'WELDING', startPoint: { x: 12000, y: 9000, z: 0 }, endPoint: { x: 12000, y: 7000, z: 0 } },
      // Nested inner detail box inside Machine 2 (must be deduplicated, NOT spawned as a 3rd machine!)
      {
        type: 'LWPOLYLINE',
        layer: 'WELDING',
        vertices: [
          { x: 12500, y: 7500 },
          { x: 13500, y: 7500 },
          { x: 13500, y: 8500 },
          { x: 12500, y: 8500 },
        ],
      },
      { type: 'MTEXT', layer: 'TEXT', insertionPoint: { x: 13100, y: 8000, z: 0 }, text: 'Spot Welder A1' },
      // Structural column
      {
        type: 'LWPOLYLINE',
        layer: 'COLUMNS',
        vertices: [
          { x: 10000, y: 2000 },
          { x: 10500, y: 2000 },
          { x: 10500, y: 2500 },
          { x: 10000, y: 2500 },
        ],
      },
    ],
  } as unknown as DwgDatabase;

  const extracted = extractGeometryFromDwgDatabase(mockDb);
  assert.equal(extracted.detectedUnit, 'mm');
  assert.equal(extracted.blockCount, 1);

  const summary = buildProjectFromCadGeometry({
    name: 'RealDwgPlant',
    rawBoxes: extracted.rawBoxes,
    rawTexts: extracted.rawTexts,
    unitScaleToMeters: extracted.unitScaleToMeters,
    detectedUnit: extracted.detectedUnit,
    format: 'dwg',
    invertY: true,
  });

  assert.equal(summary.machineCount, 2, `Expected exactly 2 deduplicated machines, got ${summary.machineCount}`);
  assert.equal(summary.conveyorCount, 1, `Expected 1 conveyor, got ${summary.conveyorCount}`);
  assert.equal(summary.project.factory.columns.length, 1, 'Expected 1 structural column');
  const names = summary.project.layoutObjects.map((o) => o.name);
  assert.ok(names.includes('مكبس 100T'), `Expected decoded Arabic label "مكبس 100T", got ${names.join(', ')}`);
  assert.ok(names.includes('Spot Welder A1'), `Expected "Spot Welder A1", got ${names.join(', ')}`);
  assert.equal(validateProject(summary.project).filter((i) => i.severity === 'error').length, 0);
});

test('Real binary DWG parser rejects invalid/corrupt DWG files honestly instead of fabricating fake layouts', async () => {
  const garbage = new TextEncoder().encode('NOT_A_DWG_FILE_12345').buffer;
  await assert.rejects(
    () => parseDwgBinaryToProject({ arrayBuffer: garbage, fileName: 'bad.dwg' }),
    /AutoCAD DWG/i
  );

  // Truncated AC1032 header with corrupted binary body should fail cleanly in LibreDWG
  const corruptDwg = new TextEncoder().encode('AC1032\x00\x00corrupt_payload').buffer;
  await assert.rejects(
    () => parseDwgBinaryToProject({ arrayBuffer: corruptDwg, fileName: 'corrupt.dwg' }),
    /تعذّر فك تشفير|DWG/i
  );
});

test('Real PDF layout importer parses an actual vector CAD PDF via PDF.js into a 0-error simulatable 2D+3D factory', async () => {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' }); // 842 x 595 pt
  doc.setFontSize(10);
  doc.text('Scale 1:100', 30, 30);
  // Outer hall wall
  doc.rect(40, 50, 760, 480);
  // Machine 1: Hydraulic Press
  doc.rect(120, 220, 90, 65);
  doc.text('Hydraulic Press 1', 128, 255);
  // Belt Conveyor between machines
  doc.rect(225, 238, 120, 28);
  doc.text('Belt Conveyor 1', 240, 255);
  // Machine 2: Spot Welder
  doc.rect(360, 220, 90, 65);
  doc.text('Spot Welder 2', 368, 255);
  // Machine 3: Packing Station
  doc.rect(500, 220, 90, 65);
  doc.text('Packing Machine 3', 506, 255);

  const pdfArrayBuffer = doc.output('arraybuffer');
  const summary = await parsePdfLayoutToProject({
    arrayBuffer: pdfArrayBuffer,
    fileName: 'Factory_Floorplan.pdf',
  });

  assert.equal(summary.format, 'pdf');
  assert.ok(summary.machineCount >= 3, `Expected >= 3 machines from vector PDF, got ${summary.machineCount}`);
  assert.ok(summary.conveyorCount >= 1, `Expected >= 1 conveyor from vector PDF, got ${summary.conveyorCount}`);
  const names = summary.project.layoutObjects.map((o) => o.name);
  assert.ok(names.some((n) => /Press/i.test(n)), `Expected Press from PDF, got ${names.join(', ')}`);
  assert.ok(names.some((n) => /Welder/i.test(n)), `Expected Welder from PDF, got ${names.join(', ')}`);
  assert.equal(validateProject(summary.project).filter((i) => i.severity === 'error').length, 0);

  const sim = new DiscreteEventSimulationEngine(summary.project).runToCompletion();
  assert.ok(sim.kpis.goodUnits > 50, `PDF imported factory should simulate cleanly, got ${sim.kpis.goodUnits}`);
});

test('PDF layout importer gives an honest guidance error for blank/scanned PDFs when Gemini API is offline', async () => {
  const blankDoc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const blankBuf = blankDoc.output('arraybuffer');
  await assert.rejects(
    () => parsePdfLayoutToProject({ arrayBuffer: blankBuf, fileName: 'Scanned_Drawing.pdf' }),
    /Scanned PDF|Gemini API/i
  );
});

test('DWG extractor isolates *Model_Space from *Paper_Space and skips off/frozen and annotation layers', () => {
  const mockDb = {
    header: { INSUNITS: 4 }, // mm
    tables: {
      LAYER: {
        entries: [
          { name: 'MACHINES', off: false, frozen: false },
          { name: 'OLD_REF_LAYOUT', off: true, frozen: false },
          { name: 'FROZEN_GRID', off: false, frozen: true },
          { name: 'DEFPOINTS', off: false, frozen: false },
        ],
      },
      BLOCK_RECORD: {
        entries: [
          {
            name: '*Model_Space',
            entities: [
              // Real machine 1 in Model Space at (50m, 20m)
              {
                type: 'LWPOLYLINE',
                layer: 'MACHINES',
                vertices: [
                  { x: 50000, y: 20000 },
                  { x: 52500, y: 20000 },
                  { x: 52500, y: 21800 },
                  { x: 50000, y: 21800 },
                ],
              },
              { type: 'TEXT', layer: 'MACHINES', startPoint: { x: 51200, y: 20900 }, text: 'Laser Cutter 1' },
              // Real machine 2 in Model Space at (55m, 20m)
              {
                type: 'LWPOLYLINE',
                layer: 'MACHINES',
                vertices: [
                  { x: 55000, y: 20000 },
                  { x: 57200, y: 20000 },
                  { x: 57200, y: 21800 },
                  { x: 55000, y: 21800 },
                ],
              },
              { type: 'TEXT', layer: 'MACHINES', startPoint: { x: 56100, y: 20900 }, text: 'Press Brake 2' },
              // Off layer entity (MUST be ignored!)
              {
                type: 'LWPOLYLINE',
                layer: 'OLD_REF_LAYOUT',
                vertices: [
                  { x: 1000, y: 1000 },
                  { x: 3000, y: 1000 },
                  { x: 3000, y: 3000 },
                  { x: 1000, y: 3000 },
                ],
              },
              // DEFPOINTS annotation entity (MUST be ignored!)
              {
                type: 'LWPOLYLINE',
                layer: 'DEFPOINTS',
                vertices: [
                  { x: 51000, y: 24000 },
                  { x: 53000, y: 24000 },
                  { x: 53000, y: 25500 },
                  { x: 51000, y: 25500 },
                ],
              },
            ],
          },
          {
            name: '*Paper_Space',
            entities: [
              // Paper Space title block near origin (0,0) — MUST NOT mix with Model Space!
              {
                type: 'LWPOLYLINE',
                layer: 'TITLE',
                vertices: [
                  { x: 0, y: 0 },
                  { x: 420, y: 0 },
                  { x: 420, y: 297 },
                  { x: 0, y: 297 },
                ],
              },
            ],
          },
        ],
      },
    },
    // LibreDWG mixes both spaces into db.entities — extractor must prefer *Model_Space!
    entities: [
      {
        type: 'LWPOLYLINE',
        layer: 'TITLE',
        vertices: [
          { x: 0, y: 0 },
          { x: 420, y: 0 },
          { x: 420, y: 297 },
          { x: 0, y: 297 },
        ],
      },
    ],
  } as unknown as DwgDatabase;

  const extracted = extractGeometryFromDwgDatabase(mockDb);
  assert.equal(extracted.rawBoxes.length, 2, `Expected strictly 2 Model Space boxes, got ${extracted.rawBoxes.length}`);

  const summary = buildProjectFromCadGeometry({
    name: 'IsolatedModelSpace',
    rawBoxes: extracted.rawBoxes,
    rawTexts: extracted.rawTexts,
    unitScaleToMeters: extracted.unitScaleToMeters,
    detectedUnit: extracted.detectedUnit,
    format: 'dwg',
  });
  assert.equal(summary.machineCount, 2);
  assert.ok(summary.project.factory.lengthM <= 25, `Hall length should stay compact (~16m), got ${summary.project.factory.lengthM}m`);
});

test('normalizeDwgSvgForVision converts invisible AutoCAD white strokes to dark ink and computes viewBox aspect dimensions', () => {
  const rawSvg = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -10000 20000 10000" width="100%" height="100%">
  <g stroke="#000000" stroke-width="0.1%" fill="none">
    <g id="1" stroke="#ffffff" fill="none"><line x1="0" y1="0" x2="20000" y2="0"/></g>
    <g id="2" stroke="rgb(255,255,255)" fill="none"><rect x="100" y="100" width="500" height="400"/></g>
    <g id="3" stroke="#ffff00" fill="none"><circle cx="500" cy="500" r="100"/></g>
  </g>
</svg>`;
  const res = normalizeDwgSvgForVision(rawSvg, 1800);
  assert.equal(res.width, 1800);
  assert.equal(res.height, 900);
  assert.ok(res.svg.includes('width="1800" height="900"'));
  assert.ok(!res.svg.includes('stroke="#ffffff"'), 'White strokes must be remapped so lines are visible on white canvas');
  assert.ok(!res.svg.includes('rgb(255,255,255)'), 'RGB white strokes must be remapped');
  assert.ok(res.svg.includes('stroke="#0f172a"'));
  assert.ok(res.svg.includes('stroke="#b45309"'));
  assert.ok(res.svg.includes('stroke-width="0.22%"'));
});

test('CAD geometry builder rejects extreme stray outlier boxes and selects best floorplan page in multi-page PDF without Promise.withResolvers', async () => {
  // 1. Outlier rejection test: 6 machines in 0..24m plus 1 stray CAD mark at x=900m
  const boxes = [
    { cx: 4, cy: 6, w: 2.2, h: 1.5, rotationDeg: 0, layer: 'M', label: 'Press 1', source: 'polyline' as const },
    { cx: 8, cy: 6, w: 2.2, h: 1.5, rotationDeg: 0, layer: 'M', label: 'Welder 2', source: 'polyline' as const },
    { cx: 12, cy: 6, w: 2.2, h: 1.5, rotationDeg: 0, layer: 'M', label: 'CNC 3', source: 'polyline' as const },
    { cx: 16, cy: 6, w: 2.2, h: 1.5, rotationDeg: 0, layer: 'M', label: 'Paint 4', source: 'polyline' as const },
    { cx: 20, cy: 6, w: 2.2, h: 1.5, rotationDeg: 0, layer: 'M', label: 'Test 5', source: 'polyline' as const },
    { cx: 24, cy: 6, w: 2.2, h: 1.5, rotationDeg: 0, layer: 'M', label: 'Pack 6', source: 'polyline' as const },
    { cx: 900, cy: 900, w: 2.0, h: 2.0, rotationDeg: 0, layer: 'STRAY', label: 'Stray Mark', source: 'polyline' as const },
  ];
  const res = buildProjectFromCadGeometry({
    name: 'OutlierSafePlant',
    rawBoxes: boxes,
    rawTexts: [],
    unitScaleToMeters: 1,
    detectedUnit: 'm',
    format: 'dwg',
  });
  assert.equal(res.machineCount, 6);
  assert.ok(res.project.factory.lengthM <= 35, `Stray box must not blow up hall length, got ${res.project.factory.lengthM}m`);

  // 2. Multi-page PDF (cover page 1 + factory drawing page 2) with Promise.withResolvers temporarily removed (Node 20 simulation)
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(18);
  doc.text('Factory Project Cover Sheet', 100, 120);
  doc.addPage('a4', 'landscape');
  doc.setFontSize(10);
  doc.text('Scale 1:100', 30, 30);
  doc.rect(40, 50, 760, 480);
  doc.rect(120, 220, 90, 65);
  doc.text('Hydraulic Press A', 125, 255);
  doc.rect(260, 220, 90, 65);
  doc.text('Spot Welder B', 265, 255);
  doc.rect(400, 220, 90, 65);
  doc.text('CNC Router C', 405, 255);

  const P = Promise as unknown as Record<string, unknown>;
  const origWithResolvers = P.withResolvers;
  try {
    delete P.withResolvers;
    const pdfSummary = await parsePdfLayoutToProject({
      arrayBuffer: doc.output('arraybuffer'),
      fileName: 'MultiPage_Factory.pdf',
    });
    assert.ok(pdfSummary.machineCount >= 3, `Expected >= 3 machines from page 2 of multi-page PDF, got ${pdfSummary.machineCount}`);
  } finally {
    P.withResolvers = origWithResolvers;
  }
});

test('Dense AutoCAD master-plan pipeline repairs SHX Arabic, detects true meter scale from dimensions, merges labels & classifies injection/conveyor/warehouse layout accurately', () => {
  assert.equal(cleanAndFixCadLabel('بزنم بينرزيم'), 'مخزن ميزانين');
  assert.equal(cleanAndFixCadLabel('بتاكم ريرادا و بمابم'), 'مكاتب إدارية ومعامل');
  assert.equal(cleanAndFixCadLabel('بمعم ةويج'), 'معمل جودة');

  const rawTexts = [
    // Outer site dimension annotations (430.83m x 154.37m)
    { x: 557, y: 175, text: '430.8300', layer: 'PDF_TEXT' },
    { x: 28, y: 437, text: '151.0106', layer: 'PDF_TEXT' },
    { x: 1146, y: 441, text: '154.3700', layer: 'PDF_TEXT' },
    { x: 572, y: 668, text: '426.39', layer: 'PDF_TEXT' },
    // Real factory labels
    { x: 103, y: 608, text: 'Mc 1400T(120KW)/Heaters(104KW)', layer: 'PDF_TEXT' },
    { x: 165, y: 608, text: 'Mc 800T(90KW)/heaters(70KW)', layer: 'PDF_TEXT' },
    { x: 346, y: 247, text: 'Microwave line 2', layer: 'PDF_TEXT' },
    { x: 346, y: 274, text: 'Microwave line 1', layer: 'PDF_TEXT' },
    { x: 613, y: 544, text: 'Air cooler line 1', layer: 'PDF_TEXT' },
    { x: 613, y: 594, text: 'Air cooler line 2', layer: 'PDF_TEXT' },
    { x: 396, y: 385, text: 'بزنم بينرزيم', layer: 'PDF_TEXT' },
    { x: 530, y: 397, text: 'CkD', layer: 'PDF_TEXT' },
    { x: 473, y: 508, text: 'Air cooler', layer: 'PDF_TEXT' },
    { x: 459, y: 508, text: 'supermarket', layer: 'PDF_TEXT' },
    { x: 222, y: 618, text: '3 Compressors', layer: 'PDF_TEXT' },
    { x: 226, y: 622, text: '(255 KW)', layer: 'PDF_TEXT' },
  ];

  const ptToM = estimateMetersPerPointFromDimensionTexts(1191, 842, rawTexts);
  assert.ok(ptToM && ptToM > 0.25 && ptToM < 0.5, `Expected ~0.35 m/pt from 430m x 154m dims, got ${ptToM}`);

  const merged = mergeNearbyCadTexts(rawTexts, 16, 12);
  assert.ok(merged.some((t) => /Air cooler supermarket/i.test(t.text)), 'Should merge adjacent Air cooler + supermarket');
  assert.ok(merged.some((t) => t.text === 'مخزن ميزانين'), 'Should repair SHX Arabic mezzanine label');
  assert.ok(!merged.some((t) => t.text === '(255 KW)'), 'Should filter standalone KW rating');

  const boxes = buildSemanticBoxesFromCadTexts(merged, ptToM!);
  const summary = buildProjectFromCadGeometry({
    name: 'MasterPlan',
    rawBoxes: boxes,
    rawTexts: [],
    unitScaleToMeters: ptToM!,
    detectedUnit: 'm',
    format: 'pdf',
    invertY: false,
  });

  assert.ok(summary.project.factory.lengthM >= 180, `Mega factory hall length should preserve real scale (>=180m), got ${summary.project.factory.lengthM}`);
  assert.ok(summary.conveyorCount >= 4, `Expected >=4 production line conveyors, got ${summary.conveyorCount}`);
  assert.ok(summary.zoneCount >= 3, `Expected >=3 zones (Mezzanine, CKD, Supermarket), got ${summary.zoneCount}`);
  assert.ok(
    summary.project.layoutObjects.some((o) => o.category === 'injection_molding' && /1400T/.test(o.name)),
    'Should classify Mc 1400T as injection_molding'
  );
  assert.ok(
    !summary.project.layoutObjects.some((o) => o.category === 'hydraulic_press' && /Compressors/i.test(o.name)),
    '3 Compressors must NOT be misclassified as hydraulic_press'
  );
  assert.equal(validateProject(summary.project).filter((i) => i.severity === 'error').length, 0);
});

test('Reference Mega-Factory project (247m x 151m) includes Epoxy Oven, Presses, Spot Welders, Injection Hall, Assembly Lines, 3-story walkable Admin Buildings & runs DES cleanly', () => {
  const mega = createMegaFactoryReferenceProject();
  assert.equal(mega.factory.lengthM, 247);
  assert.equal(mega.factory.widthM, 151);
  assert.equal(mega.factory.heightM, 11);

  const errors = validateProject(mega).filter((i) => i.severity === 'error');
  assert.equal(errors.length, 0, `Expected 0 validation errors, got: ${errors.map((e) => e.message).join('; ')}`);

  assert.ok(
    mega.layoutObjects.some((o) => o.category === 'painting_equipment' && /الإيبوكسي|Epoxy/i.test(o.name)),
    'Must include Epoxy Curing Oven (painting_equipment)'
  );
  assert.ok(
    mega.layoutObjects.filter((o) => o.category === 'injection_molding').length >= 20,
    'Must include full Injection Molding Hall (>=20 machines)'
  );
  assert.ok(
    mega.layoutObjects.filter((o) => o.category === 'hydraulic_press').length >= 5,
    'Must include Press Brakes & Hydraulic Presses'
  );
  assert.ok(
    mega.layoutObjects.filter((o) => o.category === 'welding_machine').length >= 6,
    'Must include Spot Welders'
  );
  assert.ok(
    mega.layoutObjects.filter((o) => o.kind === 'conveyor').length >= 10,
    'Must include Epoxy, Microwave, SDA, and 6 Air Cooler assembly conveyor lines'
  );

  // Verify 3-story walkable Administrative Buildings are generated from employee office zones
  const admins = getAdminBuildingsForFactory(
    mega.factory.lengthM,
    mega.factory.widthM,
    mega.factory.heightM,
    mega.factory.zones
  );
  assert.ok(admins.length >= 2, `Expected >=2 walkable Admin Buildings, got ${admins.length}`);
  for (const adm of admins) {
    assert.equal(adm.floors, 3, '11m hangar must support 3 walkable admin floors');
    assert.ok(adm.stairMinX >= adm.minX && adm.stairMaxX <= adm.maxX, 'Staircase X must stay inside Admin Building');
    assert.ok(adm.stairMinZ >= adm.minZ && adm.stairMaxZ <= adm.maxZ, 'Staircase Z must stay inside Admin Building');
  }

  // Verify DES simulation runs smoothly with high good unit throughput
  const engine = new DiscreteEventSimulationEngine(mega);
  const res = engine.runToCompletion();
  assert.ok(res.kpis.goodUnits >= 200, `Expected >= 200 good units on 8h shift, got ${res.kpis.goodUnits}`);
});

test('CAD semantic importer classifies Epoxy line as 3D painting_equipment (Epoxy Curing Oven)', () => {
  const merged = mergeNearbyCadTexts([{ x: 100, y: 120, text: 'Epoxy line', layer: 'PDF_TEXT' }], 16, 12);
  const boxes = buildSemanticBoxesFromCadTexts(merged, 0.35);
  const summary = buildProjectFromCadGeometry({
    name: 'EpoxyTest',
    rawBoxes: boxes,
    rawTexts: [],
    unitScaleToMeters: 0.35,
    detectedUnit: 'm',
    format: 'pdf',
    invertY: false,
  });
  assert.ok(
    summary.project.layoutObjects.some((o) => o.category === 'painting_equipment'),
    'Epoxy line must classify as painting_equipment so 3D Epoxy Curing Oven renders'
  );
});

test('migrateProjectSchema preserves factory.blueprintUnderlay across JSON import and IndexedDB reload', () => {
  const mega = createMegaFactoryReferenceProject();
  mega.factory.blueprintUnderlay = {
    dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    opacity: 0.4,
    visible: true,
  };
  const migrated = migrateProjectSchema(JSON.parse(JSON.stringify(mega)));
  assert.ok(migrated.factory.blueprintUnderlay, 'blueprintUnderlay must survive migrateProjectSchema');
  assert.equal(migrated.factory.blueprintUnderlay?.dataUrl, 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');
  assert.equal(migrated.factory.blueprintUnderlay?.opacity, 0.4);
  assert.equal(migrated.factory.blueprintUnderlay?.visible, true);
});

test('Truncated Gemini Vision & Consultant JSON salvage recovers all completed items on massive factories instead of failing JSON.parse', () => {
  const truncatedVision = `{
    "factoryName": "Mega Plant 250m",
    "lengthM": 250,
    "widthM": 150,
    "items": [
      {"label":"Raw Warehouse","layer":"zone_raw","cx":25,"cy":75,"w":34,"h":50},
      {"label":"Mc 1400T","layer":"injection","cx":70,"cy":40,"w":3.4,"h":9.5},
      {"label":"Air cooler line 1","layer":"conveyor","cx":150,"cy":60,"w":36,"h":2.4},
      {"label":"Truncated Machi`;
  const recVision = parsePossiblyTruncatedLayoutJson(truncatedVision);
  assert.ok(recVision, 'Should salvage truncated Vision JSON');
  assert.equal(recVision?.factoryName, 'Mega Plant 250m');
  assert.equal(recVision?.lengthM, 250);
  assert.equal(recVision?.items?.length, 3, 'Must recover all 3 completed items');

  const truncatedConsultant = `{
    "reply": "تم بناء مخطط المصنع الكبير بالكامل",
    "actions": [
      {
        "type": "build_master_plan",
        "factoryName": "Plant 200m",
        "lengthM": 200,
        "widthM": 120,
        "items": [
          {"label":"Press 1","layer":"press","cx":40,"cy":50,"w":2.8,"h":2.0},
          {"label":"Epoxy Oven","layer":"paint","cx":100,"cy":50,"w":24,"h":3.4},
          {"label":"Cut Off`;
  const recCons = parsePossiblyTruncatedConsultantJson(truncatedConsultant);
  assert.ok(recCons, 'Should salvage truncated build_master_plan Consultant JSON');
  assert.equal(recCons?.reply, 'تم بناء مخطط المصنع الكبير بالكامل');
  assert.ok(Array.isArray(recCons?.actions) && recCons!.actions!.length >= 1);
  const mpAction = recCons!.actions![0] as { type: string; items: unknown[] };
  assert.equal(mpAction.type, 'build_master_plan');
  assert.equal(mpAction.items.length, 2);
});

test('Large multi-department CAD factory clamps long edge conveyors & warehouses by rotated half-extents (0 perimeter errors)', () => {
  const boxes = [
    // 36m conveyor near left wall & 34m warehouse near right wall + 30 machines (>24 triggers isLargeMultiDept)
    { cx: 4, cy: 10, w: 36, h: 2.4, rotationDeg: 0, layer: 'conveyor', label: 'Assembly Line 1', source: 'vision_ai' as const },
    { cx: 198, cy: 118, w: 34, h: 24, rotationDeg: 0, layer: 'zone_fg', label: 'Finished Goods WH', source: 'vision_ai' as const },
    ...Array.from({ length: 28 }, (_, i) => ({
      cx: 20 + (i % 7) * 22,
      cy: 30 + Math.floor(i / 7) * 20,
      w: 3.0,
      h: 7.5,
      rotationDeg: 90,
      layer: 'injection',
      label: `Mc ${400 + (i % 4) * 200}T #${i + 1}`,
      source: 'vision_ai' as const,
    })),
  ];
  const summary = buildProjectFromCadGeometry({
    name: 'HugeEdgeClampTest',
    rawBoxes: boxes,
    rawTexts: [],
    unitScaleToMeters: 1,
    detectedUnit: 'm',
    format: 'blueprint_image',
    invertY: false,
    explicitHallDims: { lengthM: 200, widthM: 120 },
  });
  const errors = validateProject(summary.project).filter((i) => i.severity === 'error');
  assert.equal(
    errors.length,
    0,
    `Mega multi-department factory must have 0 perimeter/validation errors, got: ${errors.map((e) => e.message).join('; ')}`
  );
  assert.equal(summary.machineCount, 28);
});

test('AI Mega-Factory offline parser + build_master_plan executor builds an entire 180x110m Arabic multi-department plant with 0 errors', async () => {
  const prompt =
    'عاوز ابني مخطط مصنع كبير 180×110 متر فيه عنبر حقن 8 ماكينات، 4 مكابس، 6 ماكينات لحام، خط دهان إيبوكسي، 3 خطوط تجميع، مخزن خامات، مخزن منتج تام، ومبنى إداري';
  const parsed = tryParseLargeMultiDeptPromptOffline(prompt, true);
  assert.ok(parsed, 'Offline mega-factory parser must recognize large multi-department Arabic prompt');
  assert.equal(parsed!.actions[0].type, 'build_master_plan');

  let activeProj = createMegaFactoryReferenceProject();
  const res = await executeAiCommands(parsed!.actions, {
    getProject: () => activeProj,
    getLanguage: () => 'ar',
    setActiveModule: () => {},
    setViewportMode: () => {},
    setDecisionLabTab: () => {},
    setLatestMonteCarloReport: () => {},
    setLatestTocReport: () => {},
    setGuidedModeOpen: () => {},
    setLanguage: () => {},
    commitProjectEdit: (updater) => updater(activeProj),
    importProjectJson: async (raw) => {
      activeProj = migrateProjectSchema(JSON.parse(raw));
      return true;
    },
    runFullShiftSimulation: async () => {
      const sim = new DiscreteEventSimulationEngine(activeProj).runToCompletion();
      activeProj.lastSimulationResult = sim;
      return sim;
    },
    addScenario: () => {},
  });

  assert.ok(res.builtProject, 'executeAiCommands must populate builtProject for build_master_plan');
  assert.equal(res.builtProject?.validationErrors, 0, 'Mega-factory master plan must have 0 validation errors');
  assert.equal(activeProj.factory.lengthM, 180);
  assert.equal(activeProj.factory.widthM, 110);
  assert.ok(activeProj.layoutObjects.length >= 20, `Expected >=20 objects, got ${activeProj.layoutObjects.length}`);
  assert.ok(activeProj.factory.zones.length >= 3, `Expected >=3 zones, got ${activeProj.factory.zones.length}`);
  assert.ok((res.latestSimResult?.kpis.goodUnits ?? 0) > 100, 'Mega-factory DES simulation should succeed cleanly');
});





