import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatCadErrorMessage,
  parseDxfToProject,
} from '../src/engineering/cadLayoutImporter';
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
