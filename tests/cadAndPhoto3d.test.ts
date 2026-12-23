import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectDwgBinaryToProject,
  parseDxfToProject,
  parseSvgToProject,
} from '../src/engineering/cadLayoutImporter';
import {
  createLayoutObjectFromPhotoSpec,
  generateCustomMachineFromPhoto,
} from '../src/engineering/photoTo3dMachine';
import { validateProject } from '../src/simulation/validator';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';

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

  // Simulated binary AutoCAD 2018-2025 DWG header + embedded industrial block names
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
