import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProjectFromCadGeometry,
  formatCadErrorMessage,
  parseDxfToProject,
} from '../src/engineering/cadLayoutImporter';
import { computePdfPointsToMetersScale } from '../src/engineering/pdfLayoutImporter';
import { auditProjectAndSimulationIntegrity } from '../src/engineering/aiAuditEngine';
import { tryParseLargeMultiDeptPromptOffline } from '../src/engineering/aiLineArchitect';
import { executeAiCommands } from '../src/engineering/aiAgentController';
import { createMegaFactoryReferenceProject } from '../src/data/megaFactoryReferenceProject';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { validateProject } from '../src/simulation/validator';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import {
  HUMAN_SPRINT_SPEED_MPS,
  HUMAN_WALK_SPEED_MPS,
  findSafeWalkSpawn,
  getResolvedWallOpenings,
  getSiteFenceOffset,
  resolveWalkCollision,
} from '../src/three/walkCollision';
import { ProjectData } from '../src/types/project';

function buildGridDxf(cols: number, rows: number, pitchX: number, pitchY: number, boxW: number, boxH: number): string {
  const lines: string[] = ['0', 'SECTION', '2', 'HEADER', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = 5 + c * pitchX;
      const y0 = 5 + r * pitchY;
      lines.push(
        '0',
        'LWPOLYLINE',
        '8',
        'MACHINES',
        '90',
        '4',
        '70',
        '1',
        '10',
        String(x0),
        '20',
        String(y0),
        '10',
        String(x0 + boxW),
        '20',
        String(y0),
        '10',
        String(x0 + boxW),
        '20',
        String(y0 + boxH),
        '10',
        String(x0),
        '20',
        String(y0 + boxH)
      );
    }
  }
  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}

test('QA #1/#2/#3: 300x200m DXF with 400 machines and NO unit header imports all 400 machines in meters with scale notice', () => {
  // 25 cols x 16 rows = 400 machines spanning ~295m x 195m, each machine 4m x 3m, NO $INSUNITS and NO unit text
  const dxf = buildGridDxf(25, 16, 11.8, 12.2, 4.0, 3.0);
  const res = parseDxfToProject(dxf, 'mega_400_no_units.dxf', { language: 'en' });

  assert.equal(res.detectedUnit, 'm', 'Must infer meters from realistic 4x3 machine footprints, not cm!');
  assert.equal(res.unitWasGuessed, true, 'Must flag that unit was inferred without a header');
  assert.ok(res.project.factory.lengthM >= 285 && res.project.factory.lengthM <= 320, `Expected ~300m hall length, got ${res.project.factory.lengthM}`);
  assert.ok(res.project.factory.widthM >= 185 && res.project.factory.widthM <= 220, `Expected ~200m hall width, got ${res.project.factory.widthM}`);
  assert.equal(res.machineCount, 400, `Expected all 400 machines placed, got ${res.machineCount}`);
  assert.equal(res.hasSevereDrop, false);
  assert.ok((res.warningsEn || []).some((w) => /inferred/i.test(w)), 'Should include scale notice warning');

  // If user explicitly overrides unit to cm, the 4x3 boxes become 0.04x0.03m and are rejected honestly (not silent 1-machine success!)
  assert.throws(() => parseDxfToProject(dxf, 'mega_400_no_units.dxf', { unitOverride: 'cm', language: 'en' }));
});

test('QA #15: Bad DXF produces localized English error in English UI and Arabic error in Arabic UI', () => {
  let enMsg = '';
  let arMsg = '';
  try {
    parseDxfToProject('NOT A VALID DXF', 'broken.dxf', { language: 'en' });
  } catch (err) {
    enMsg = formatCadErrorMessage(err, false);
  }
  try {
    parseDxfToProject('NOT A VALID DXF', 'broken.dxf', { language: 'ar' });
  } catch (err) {
    arMsg = formatCadErrorMessage(err, true);
  }
  assert.ok(enMsg.length > 0 && !/[\u0600-\u06FF]/.test(enMsg), `English error must not contain Arabic: ${enMsg}`);
  assert.ok(arMsg.length > 0 && /[\u0600-\u06FF]/.test(arMsg), `Arabic error must contain Arabic: ${arMsg}`);
});

test('QA #5: Engineering audit rejects incomplete 1-machine CAD import and flags long unconnected gaps', () => {
  const proj = createDesertAirCoolerProject();
  proj.description = 'Imported from DXF layout (1 machines, 0 conveyors, 0 zones).';
  proj.stages = proj.stages.slice(0, 1);
  proj.products[0].routeStageIds = [proj.stages[0].id];
  const audit = auditProjectAndSimulationIntegrity(proj, null);
  assert.equal(audit.passed, false, 'Single-machine CAD import must NOT pass audit 100%');
  assert.ok(audit.findings.some((f) => f.code === 'INCOMPLETE_CAD_IMPORT'));
});

test('QA #6/#7: Built-in AI honors 180x90m, 4 lines, 25 stages/line, 120 workers, 3 shifts, 12,000 units/shift with zero contradictions', async () => {
  const promptAr =
    'عاوز أبني مصنع 180×90 متر فيه 4 خطوط إنتاج، 25 مرحلة في كل خط، 120 عامل، 3 ورديات، 12,000 وحدة في الوردية';
  const parsed = tryParseLargeMultiDeptPromptOffline(promptAr, true);
  assert.ok(parsed, 'Must recognize large multi-line prompt offline');

  let activeProj: ProjectData = createDesertAirCoolerProject();
  const res = await executeAiCommands(parsed.actions.filter((a) => a.type === 'build_master_plan'), {
    getProject: () => activeProj,
    getLanguage: () => 'ar',
    setActiveModule: () => {},
    setViewportMode: () => {},
    setDecisionLabTab: () => {},
    setGuidedModeOpen: () => {},
    setSpaghettiOverlayEnabled: () => {},
    setWalkMode3D: () => {},
    setLanguage: () => {},
    setLatestMonteCarloReport: () => {},
    setLatestTocReport: () => {},
    importProjectJson: async (raw) => {
      activeProj = JSON.parse(raw) as ProjectData;
      return true;
    },
    runFullShiftSimulation: async () => null,
    addScenario: () => {},
    autoFixIssues: () => {},
    commitProjectEdit: (fn) => fn(activeProj),
  });

  assert.equal(activeProj.factory.lengthM, 180);
  assert.equal(activeProj.factory.widthM, 90);
  const machines = activeProj.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation');
  const conveyors = activeProj.layoutObjects.filter((o) => o.kind === 'conveyor');
  assert.equal(machines.length, 100, `Expected 4 x 25 = 100 stations, got ${machines.length}`);
  assert.equal(conveyors.length, 4, `Expected 4 conveyors, got ${conveyors.length}`);
  assert.equal(activeProj.factory.zones.length, 2, 'Expected 2 zones (Raw + FG)');
  assert.equal(activeProj.workers.length, 120, `Expected 120 workers, got ${activeProj.workers.length}`);
  assert.equal(activeProj.simulationConfig.shifts.length, 3, 'Expected 3 shifts');
  assert.equal(activeProj.products[0].targetQuantity, 36000, '3 shifts x 12,000/shift = 36,000 total');
  assert.ok(
    !(res.builtProject?.highlightsEn || []).some((h) => /BLUEPRINT_IMAGE/i.test(h)),
    'Must NEVER mislabel a text prompt as BLUEPRINT_IMAGE'
  );
  assert.equal(validateProject(activeProj).filter((i) => i.severity === 'error').length, 0);
});

test('QA #8/#9: 3D walk uses human speed (1.45 m/s) and resolves collisions against machines and walls while allowing gate pass-through', () => {
  assert.ok(HUMAN_WALK_SPEED_MPS >= 1.2 && HUMAN_WALK_SPEED_MPS <= 1.7, `Walk speed must be human: ${HUMAN_WALK_SPEED_MPS}`);
  assert.ok(HUMAN_SPRINT_SPEED_MPS >= 2.5 && HUMAN_SPRINT_SPEED_MPS <= 3.8, `Sprint speed must be human: ${HUMAN_SPRINT_SPEED_MPS}`);

  const proj = createDesertAirCoolerProject();
  const machine = proj.layoutObjects.find((o) => o.kind === 'machine' || o.kind === 'workstation')!;
  const mx = machine.geometry.position.x;
  const mz = machine.geometry.position.z;

  // Trying to walk straight into the center of a machine must push the engineer outside its footprint
  const hitMachine = resolveWalkCollision({
    prevX: mx - 3,
    prevZ: mz,
    targetX: mx,
    targetZ: mz,
    currentFloor: 1,
    factory: proj.factory,
    layoutObjects: proj.layoutObjects,
  });
  assert.equal(hitMachine.collided, true);
  assert.ok(
    Math.abs(hitMachine.x - mx) >= machine.geometry.dimensions.length / 2 - 0.05 ||
      Math.abs(hitMachine.z - mz) >= machine.geometry.dimensions.width / 2 - 0.05,
    'Player must not penetrate inside machine body'
  );

  // Trying to walk through solid North wall away from any door must be blocked
  const hitNorthWall = resolveWalkCollision({
    prevX: 4,
    prevZ: 1.0,
    targetX: 4,
    targetZ: -1.0,
    currentFloor: 1,
    factory: proj.factory,
    layoutObjects: proj.layoutObjects,
  });
  assert.equal(hitNorthWall.collided, true);
  assert.ok(hitNorthWall.z > 0, 'Solid North wall must block walking straight through it');
});

test('QA #13: Shipped Reference Mega-Factory (247m x 151m) passes validation with 0 errors and 0 warnings', () => {
  const mega = createMegaFactoryReferenceProject();
  const issues = validateProject(mega);
  assert.equal(
    issues.length,
    0,
    `Reference mega-factory must have 0 validation issues, got: ${issues.map((i) => `${i.code}: ${i.message}`).join(' | ')}`
  );

  // Also ensure DES runs cleanly on it
  const engine = new DiscreteEventSimulationEngine(mega);
  const res = engine.runToCompletion();
  assert.ok(res.kpis.goodUnits > 100, `Reference mega-factory should produce >100 good units, got ${res.kpis.goodUnits}`);
});

test('QA #11: Product with no route is rejected by validator with MISSING_PRODUCTION_ROUTE error', () => {
  const mega = createMegaFactoryReferenceProject();
  mega.products.push({
    ...structuredClone(mega.products[0]),
    id: 'prod_no_route',
    name: 'Unrouted Product',
    routingMode: 'auto',
    routeStageIds: [],
    entryStageIds: [],
  });
  const errors = validateProject(mega).filter((i) => i.severity === 'error');
  assert.ok(
    errors.some((e) => e.code === 'MISSING_PRODUCTION_ROUTE' && e.targetId === 'prod_no_route'),
    'Must emit MISSING_PRODUCTION_ROUTE error for a product with no stages'
  );
});

test('QA R2 #1: Vector PDF with SCALE 1:200 preserves ptToM scale (~75x47m, 2.5x1.5m presses) instead of 10x overscaling to 600x400m', () => {
  const ptToM = computePdfPointsToMetersScale(1191, 842, ['FACTORY FLOOR PLAN', 'SCALE 1:200']);
  assert.ok(Math.abs(ptToM - 0.0705556) < 0.001, `Expected 1:200 ptToM ~0.0706, got ${ptToM}`);

  // 80 presses (2.5m x 1.5m in real world -> ~35.4pt x 21.3pt on 1:200 sheet) spanning ~72m x 44m (~1020pt x 624pt)
  const rawBoxes = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 10; c++) {
      rawBoxes.push({
        cx: 80 + c * 105,
        cy: 80 + r * 80,
        w: 2.5 / ptToM,
        h: 1.5 / ptToM,
        rotationDeg: 0,
        layer: 'PDF_VECTOR',
        label: `Press ${r * 10 + c + 1}`,
        source: 'pdf_vector' as const,
      });
    }
  }

  const res = buildProjectFromCadGeometry({
    name: 'plan_200x120',
    rawBoxes,
    rawTexts: [],
    unitScaleToMeters: ptToM,
    detectedUnit: 'm',
    hasExplicitUnitHeader: true,
    preserveBaseScale: true,
    format: 'pdf',
    invertY: false,
  });

  assert.ok(
    res.project.factory.lengthM >= 68 && res.project.factory.lengthM <= 84,
    `PDF 1:200 hall length should be ~75m, not clamped 600m; got ${res.project.factory.lengthM}m`
  );
  assert.ok(
    res.project.factory.widthM >= 40 && res.project.factory.widthM <= 54,
    `PDF 1:200 hall width should be ~47m, not clamped 400m; got ${res.project.factory.widthM}m`
  );
  assert.equal(res.unitWasGuessed, false, 'Explicit SCALE 1:200 should not be flagged as auto-inferred');
  const firstPress = res.project.layoutObjects.find((o) => o.kind === 'machine' || o.kind === 'workstation')!;
  assert.ok(
    Math.abs(firstPress.geometry.dimensions.length - 2.5) < 0.25 &&
      Math.abs(firstPress.geometry.dimensions.width - 1.5) < 0.25,
    `Press footprint should stay ~2.5x1.5m, got ${firstPress.geometry.dimensions.length}x${firstPress.geometry.dimensions.width}m`
  );

  // Oversized drawing exceeding 600x400m ceiling MUST surface an explicit clamp warning (never hide silently)
  const hugeBoxes = [
    { cx: 10, cy: 10, w: 4, h: 3, rotationDeg: 0, layer: 'M', label: 'M1', source: 'polyline' as const },
    { cx: 950, cy: 650, w: 4, h: 3, rotationDeg: 0, layer: 'M', label: 'M2', source: 'polyline' as const },
  ];
  const clampedRes = buildProjectFromCadGeometry({
    name: 'oversized',
    rawBoxes: hugeBoxes,
    rawTexts: [],
    unitScaleToMeters: 1,
    detectedUnit: 'm',
    hasExplicitUnitHeader: true,
    format: 'dxf',
  });
  assert.ok(
    (clampedRes.warningsEn || []).some((w) => /exceeded the 600m × 400m/i.test(w)),
    'Must emit explicit scale/clamp warning when raw span exceeds 600x400m'
  );
});

test('QA R2 #2: Shared wall openings align 100% with [offsetM, offsetM+widthM], site fence matches getSiteFenceOffset, and conveyor contact slides smoothly', () => {
  const dac = createDesertAirCoolerProject();
  const dacGates = getResolvedWallOpenings(dac.factory);
  // Desert Air Cooler has only windows on North -> 0 walkable doors on North, South Main Entrance [14.0, 16.4]
  assert.equal(dacGates.north.length, 0, 'North wall has only windows so it must have 0 walkable gates');
  assert.equal(dacGates.south.length, 1);
  assert.ok(Math.abs(dacGates.south[0].start - 14.0) < 0.05 && Math.abs(dacGates.south[0].end - 16.4) < 0.05);

  // Entire South doorway [14.0, 16.4] must be passable (both left side x=14.2 and right side x=16.0!)
  const passLeft = resolveWalkCollision({
    prevX: 14.2,
    prevZ: 19.5,
    targetX: 14.2,
    targetZ: 20.6,
    currentFloor: 1,
    factory: dac.factory,
    layoutObjects: dac.layoutObjects,
  });
  assert.ok(passLeft.z > 20.2, `Left side of South door (x=14.2) must pass outside, got z=${passLeft.z}`);

  const passRight = resolveWalkCollision({
    prevX: 16.0,
    prevZ: 19.5,
    targetX: 16.0,
    targetZ: 20.6,
    currentFloor: 1,
    factory: dac.factory,
    layoutObjects: dac.layoutObjects,
  });
  assert.ok(passRight.z > 20.2, `Right side of South door (x=16.0) must pass outside, got z=${passRight.z}`);

  // Blank South wall outside [14.0, 16.4] (e.g. x=13.0 or x=17.2) must block
  const blockBlank = resolveWalkCollision({
    prevX: 13.0,
    prevZ: 19.4,
    targetX: 13.0,
    targetZ: 20.6,
    currentFloor: 1,
    factory: dac.factory,
    layoutObjects: dac.layoutObjects,
  });
  assert.ok(blockBlank.z < 20.0, `Blank South wall at x=13.0 must block, got z=${blockBlank.z}`);

  // Reference Mega-Factory South loading bay [75, 84] must pass at BOTH x=76 and x=83
  const mega = createMegaFactoryReferenceProject();
  const megaRightDoor = resolveWalkCollision({
    prevX: 83.0,
    prevZ: 150.5,
    targetX: 83.0,
    targetZ: 151.8,
    currentFloor: 1,
    factory: mega.factory,
    layoutObjects: mega.layoutObjects,
  });
  assert.ok(megaRightDoor.z > 151.2, `Mega south bay right half (x=83) must pass outside, got z=${megaRightDoor.z}`);

  // Outdoor clamp must match visible site fence offset
  const fenceOff = getSiteFenceOffset(dac.factory.lengthM, dac.factory.widthM);
  const hitFence = resolveWalkCollision({
    prevX: 15,
    prevZ: dac.factory.widthM + fenceOff - 2,
    targetX: 15,
    targetZ: dac.factory.widthM + fenceOff + 10,
    currentFloor: 1,
    factory: dac.factory,
    layoutObjects: dac.layoutObjects,
  });
  assert.ok(
    hitFence.z <= dac.factory.widthM + fenceOff && hitFence.z >= dac.factory.widthM + fenceOff - 1.0,
    `Outdoor walker should stop cleanly at visible site fence (${dac.factory.widthM + fenceOff}m), got z=${hitFence.z}`
  );

  // Smooth sliding along the Desert Air Cooler conveyor (walking diagonally into it must slide along X, not pin)
  let px = 10.0;
  let pz = 10.8;
  for (let step = 0; step < 20; step++) {
    const res = resolveWalkCollision({
      prevX: px,
      prevZ: pz,
      targetX: px + 0.14,
      targetZ: pz - 0.1,
      currentFloor: 1,
      factory: dac.factory,
      layoutObjects: dac.layoutObjects,
    });
    px = res.x;
    pz = res.z;
  }
  assert.ok(px > 11.5, `Walking diagonally into conveyor should slide smoothly along +X, ended at x=${px.toFixed(2)}`);

  // Safe spawn check
  const spawn = findSafeWalkSpawn(6.2, 8.6, dac.factory, dac.layoutObjects);
  const spawnCheck = resolveWalkCollision({
    prevX: spawn.x,
    prevZ: spawn.z,
    targetX: spawn.x,
    targetZ: spawn.z,
    currentFloor: 1,
    factory: dac.factory,
    layoutObjects: dac.layoutObjects,
  });
  assert.equal(spawnCheck.collided, false, 'findSafeWalkSpawn must return a collision-free point');
});

test('QA R2 #6: Built-in AI builds exactly 100 stations (not 106) for 4 lines x 25 stages even when prompt mentions plastic/sheet words', async () => {
  const promptWithExtraKeywords =
    'صمم مصنع أجهزة بلاستيك وصاج 180×90 متر فيه 4 خطوط إنتاج، 25 مرحلة في كل خط، 120 عامل، 3 ورديات، 12,000 وحدة في الوردية';
  const parsed = tryParseLargeMultiDeptPromptOffline(promptWithExtraKeywords, true);
  assert.ok(parsed, 'Must parse 4x25 prompt offline');

  let activeProj: ProjectData = createDesertAirCoolerProject();
  await executeAiCommands(parsed.actions.filter((a) => a.type === 'build_master_plan'), {
    getProject: () => activeProj,
    getLanguage: () => 'ar',
    setActiveModule: () => {},
    setViewportMode: () => {},
    setDecisionLabTab: () => {},
    setGuidedModeOpen: () => {},
    setSpaghettiOverlayEnabled: () => {},
    setWalkMode3D: () => {},
    setLanguage: () => {},
    setLatestMonteCarloReport: () => {},
    setLatestTocReport: () => {},
    importProjectJson: async (raw) => {
      activeProj = JSON.parse(raw) as ProjectData;
      return true;
    },
    runFullShiftSimulation: async () => null,
    addScenario: () => {},
    autoFixIssues: () => {},
    commitProjectEdit: (fn) => fn(activeProj),
  });

  const machines = activeProj.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation');
  assert.equal(machines.length, 100, `Expected exactly 4 x 25 = 100 stations (no extra 6 default machines), got ${machines.length}`);
});

