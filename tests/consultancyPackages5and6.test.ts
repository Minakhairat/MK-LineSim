import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDxfToProject, parseSvgToProject } from '../src/engineering/cadLayoutImporter';
import { computePdfScaleWithSource } from '../src/engineering/pdfLayoutImporter';
import {
  chatWithIndustrialConsultant,
  isAmbiguousFactoryBuildRequest,
  tryParseLargeMultiDeptPromptOffline,
} from '../src/engineering/aiLineArchitect';
import { validateSimulationPreconditions } from '../src/simulation/validator';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';

function buildRectPolyline(x0: number, y0: number, w: number, h: number, layer = 'EQUIP'): string {
  return [
    '0', 'LWPOLYLINE',
    '8', layer,
    '90', '4',
    '70', '1',
    '10', String(x0), '20', String(y0),
    '10', String(x0 + w), '20', String(y0),
    '10', String(x0 + w), '20', String(y0 + h),
    '10', String(x0), '20', String(y0 + h),
  ].join('\n');
}

// ───────────────────────────────────────────────────────────────────────────
// PACKAGE 5: Imported geometry (Items 3, 4, 5, 14, 15, 18)
// ───────────────────────────────────────────────────────────────────────────

test('Package 5 (Item 3): SVG import honours declared units & viewBox and explicitly flags unscaled unitless fallbacks', () => {
  // Explicit physical dimensions + viewBox: 12m x 8m with four 1,200 x 800 mm machines
  const svgWithUnits = `<svg xmlns="http://www.w3.org/2000/svg" width="12m" height="8m" viewBox="0 0 12000 8000">
    <rect id="wall_border" x="0" y="0" width="12000" height="8000" />
    <rect id="press_1" x="1000" y="2000" width="1200" height="800" />
    <rect id="press_2" x="3500" y="2000" width="1200" height="800" />
    <rect id="press_3" x="6000" y="2000" width="1200" height="800" />
    <rect id="press_4" x="8500" y="2000" width="1200" height="800" />
  </svg>`;
  const resUnits = parseSvgToProject(svgWithUnits, 'Cell_12x8.svg');
  assert.equal(resUnits.unscaledLayout, false);
  assert.equal(resUnits.machineCount, 4);
  const machines = resUnits.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation');
  assert.equal(machines.length, 4);
  for (const m of machines) {
    assert.ok(Math.abs(m.geometry.dimensions.length - 1.2) < 0.08, `Expected 1.2m length, got ${m.geometry.dimensions.length}`);
    assert.ok(Math.abs(m.geometry.dimensions.width - 0.8) < 0.08, `Expected 0.8m width, got ${m.geometry.dimensions.width}`);
  }

  // Unitless 12,000 x 8,000 SVG: infers mm (1.2x0.8m machines, NOT 3.6x2.4m!) AND explicitly flags unscaled fallback
  const svgUnitlessMm = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12000 8000">
    <rect id="wall_border" x="0" y="0" width="12000" height="8000" />
    <rect id="cnc_1" x="1000" y="2000" width="1200" height="800" />
    <rect id="cnc_2" x="4000" y="2000" width="1200" height="800" />
    <rect id="cnc_3" x="7000" y="2000" width="1200" height="800" />
    <rect id="cnc_4" x="9500" y="2000" width="1200" height="800" />
  </svg>`;
  const resUnitless = parseSvgToProject(svgUnitlessMm, 'Unitless_12k.svg');
  assert.equal(resUnitless.unscaledLayout, true, 'Unitless SVG must be marked UNSCALED');
  assert.ok(resUnitless.assumedScaleDescEn && resUnitless.assumedScaleDescEn.includes('Assumed'));
  const m0 = resUnitless.project.layoutObjects.find((o) => o.kind === 'machine' || o.kind === 'workstation')!;
  assert.ok(Math.abs(m0.geometry.dimensions.length - 1.2) < 0.1, `Expected 1.2m machine, got ${m0.geometry.dimensions.length}`);

  // 50,000 x 30,000 mm SVG with explicit wall boundary imports at true 50 x 30 m (no +2m/side inflation)
  const svg50k = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50000 30000">
    <rect id="wall" x="0" y="0" width="50000" height="30000" />
    <rect id="m1" x="5000" y="5000" width="4000" height="2500" />
    <rect id="m2" x="15000" y="5000" width="4000" height="2500" />
  </svg>`;
  const res50k = parseSvgToProject(svg50k, 'Plant_50k.svg');
  assert.equal(res50k.project.factory.lengthM, 50);
  assert.equal(res50k.project.factory.widthM, 30);
});

test('Package 5 (Item 4): PDF scale resolution distinguishes explicit SCALE 1:500, user override, and UNSCALED fallback', () => {
  const withScale = computePdfScaleWithSource(842, 595, ['FACTORY FLOOR PLAN', 'SCALE 1:500']);
  assert.equal(withScale.source, 'scale_note');
  assert.equal(withScale.unscaledLayout, false);
  assert.equal(withScale.scaleDenominator, 500);
  assert.ok(Math.abs(withScale.scale - 0.000352778 * 500) < 1e-6);

  const noScale = computePdfScaleWithSource(842, 595, ['PLANT LAYOUT', 'PRESS BAY']);
  assert.equal(noScale.source, 'assumed_fallback');
  assert.equal(noScale.unscaledLayout, true, 'PDF without scale note or dimensions must be marked UNSCALED');
  assert.ok(noScale.assumedDescEn && noScale.assumedDescEn.includes('UNSCALED'));
  assert.ok(noScale.assumedDescAr && noScale.assumedDescAr.includes('UNSCALED'));

  const userOverride = computePdfScaleWithSource(842, 595, ['PLANT LAYOUT'], undefined, 500);
  assert.equal(userOverride.source, 'override');
  assert.equal(userOverride.unscaledLayout, false);
  assert.ok(Math.abs(userOverride.scale - 0.000352778 * 500) < 1e-6);
});

test('Package 5 (Item 5): DXF parses BLOCKS section for INSERT footprints (scale & rotation) and blocks unresolved block refs', () => {
  const inserts: string[] = [];
  for (let i = 0; i < 12; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = 10 + col * 12;
    const y = 10 + row * 10;
    const rot = i === 1 ? 90 : 0;
    const sx = i === 2 ? 1.5 : 1;
    inserts.push(
      ['0', 'INSERT', '8', 'MACHINES', '2', 'PRESS_6X3', '10', String(x), '20', String(y), '41', String(sx), '42', '1', '50', String(rot)].join('\n')
    );
  }
  const dxfWithBlocks = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'BLOCKS',
    '0', 'BLOCK', '2', 'PRESS_6X3', '10', '0', '20', '0',
    buildRectPolyline(-3, -1.5, 6, 3, '0'),
    '0', 'ENDBLK',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    buildRectPolyline(0, 0, 70, 45, 'WALLS'),
    ...inserts,
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');

  const res = parseDxfToProject(dxfWithBlocks, 'Blocks_12x.dxf');
  assert.equal(res.machineCount, 12);
  assert.equal(res.unresolvedBlockRefs, undefined);
  const machines = res.project.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation');
  // Standard inserts must be 6.0 x 3.0m (NOT fake 1.8 x 1.3m!)
  const stdMachines = machines.filter(
    (m) => Math.abs(m.geometry.dimensions.length - 6.0) < 0.15 && Math.abs(m.geometry.dimensions.width - 3.0) < 0.15
  );
  assert.ok(stdMachines.length >= 10, `Expected >=10 machines at 6.0x3.0m, got ${stdMachines.length}`);
  // Scaled insert (sx = 1.5) must be ~9.0 x 3.0m
  assert.ok(
    machines.some((m) => Math.abs(m.geometry.dimensions.length - 9.0) < 0.2),
    'Scaled insert (1.5x) must produce ~9.0m footprint'
  );
  // Rotated 90° insert must carry 90° orientation (swapped footprint)
  assert.ok(
    machines.some((m) => m.geometry.rotationDeg === 90 || m.geometry.rotationDeg === 270),
    'Rotated 90° insert must preserve rotated orientation'
  );

  // Unresolved block reference must be recorded and block simulation!
  const dxfUnresolved = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'BLOCKS', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    buildRectPolyline(0, 0, 30, 20, 'WALLS'),
    buildRectPolyline(4, 5, 3, 2, 'MACHINES'),
    '0', 'INSERT', '8', 'MACHINES', '2', 'GHOST_PRESS_BLOCK', '10', '12', '20', '8',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');
  const resBad = parseDxfToProject(dxfUnresolved, 'MissingBlock.dxf');
  assert.ok(resBad.unresolvedBlockRefs?.includes('GHOST_PRESS_BLOCK'));
  const pre = validateSimulationPreconditions(resBad.project);
  assert.equal(pre.runnable, false, 'Unresolved DXF block must block simulation');
  assert.ok(pre.blockingIssues.some((i) => i.code === 'UNRESOLVED_CAD_BLOCKS'));
});

test('Package 5 (Items 14, 15, 18): 3,000-machine DXF imports without 500-cap, HATCH layers never become machines, and unitless inches import accurately', () => {
  // Item 15: 50x30m DXF with 12 machines + 8x6m closed polyline on HATCH layer + HATCH entity -> strictly 12 machines
  const twelveMachines: string[] = [];
  for (let i = 0; i < 12; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    twelveMachines.push(buildRectPolyline(5 + col * 10, 5 + row * 8, 3, 2, 'MACHINES'));
  }
  const dxfWithHatch = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    buildRectPolyline(0, 0, 50, 30, 'WALLS'),
    ...twelveMachines,
    buildRectPolyline(20, 12, 8, 6, 'HATCH'),
    '0', 'HATCH', '8', '0', '2', 'ANSI31',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');
  const resHatch = parseDxfToProject(dxfWithHatch, 'Plan_With_Hatch.dxf');
  assert.equal(resHatch.machineCount, 12, `HATCH boundary must not add a 13th machine (got ${resHatch.machineCount})`);
  assert.ok(
    resHatch.unclassifiedEntities?.some((e) => /HATCH/i.test(e)),
    'Import notes must record skipped HATCH entity/layer'
  );

  // Item 18: Unitless imperial DXF (600x400 in, six 36x24 in machines)
  const sixImperial: string[] = [];
  for (let i = 0; i < 6; i++) {
    sixImperial.push(buildRectPolyline(60 + (i % 3) * 160, 80 + Math.floor(i / 3) * 160, 36, 24, 'EQUIP'));
  }
  const dxfImperial = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '0', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    buildRectPolyline(0, 0, 600, 400, 'WALLS'),
    ...sixImperial,
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');

  // Auto import must flag requiresUnitConfirmation and NEVER reclassify machines as zones!
  const autoImp = parseDxfToProject(dxfImperial, 'Imperial_Unitless.dxf');
  assert.equal(autoImp.requiresUnitConfirmation, true);
  assert.equal(autoImp.zoneCount, 0, 'Unitless machines must never be reclassified as zones');
  assert.equal(autoImp.machineCount, 6);

  // Re-import with unitOverride = 'in' -> 50 x 33 ft (~15.2 x 10.2m + margin) with six 0.91 x 0.61m machines
  const inchImp = parseDxfToProject(dxfImperial, 'Imperial_Unitless.dxf', { unitOverride: 'in' });
  assert.equal(inchImp.detectedUnit, 'in');
  assert.equal(inchImp.requiresUnitConfirmation, false);
  assert.equal(inchImp.machineCount, 6);
  assert.equal(inchImp.zoneCount, 0);
  assert.ok(inchImp.project.factory.lengthM <= 22 && inchImp.project.factory.widthM <= 16);
  const impM = inchImp.project.layoutObjects.find((o) => o.kind === 'machine' || o.kind === 'workstation')!;
  assert.ok(Math.abs(impM.geometry.dimensions.length - 0.91) < 0.08, `Expected ~0.91m (36 in), got ${impM.geometry.dimensions.length}`);

  // Item 14a: Real 3,000-machine DXF imports in full (no 500-object cap!)
  const threeThousand: string[] = [];
  for (let i = 0; i < 3000; i++) {
    const col = i % 60;
    const row = Math.floor(i / 60);
    threeThousand.push(buildRectPolyline(5 + col * 8, 5 + row * 6, 2.4, 1.6, 'MACHINES'));
  }
  const dxf3000 = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    buildRectPolyline(0, 0, 500, 320, 'WALLS'),
    ...threeThousand,
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');
  const res3000 = parseDxfToProject(dxf3000, 'Mega_3000_Machines.dxf');
  assert.ok(
    res3000.machineCount >= 2950,
    `3,000-machine DXF must not truncate at 500 (got ${res3000.machineCount})`
  );
  assert.equal(res3000.dropReport?.cappedCount ?? 0, 0, '3,000-machine DXF must have 0 capped drops');

  // Item 14b: Partial/truncated CAD import blocks simulation until accepted in writing
  const truncatedProj = createDesertAirCoolerProject();
  truncatedProj.cadImportMeta = {
    sourceFileName: 'Huge_3000.dxf',
    format: 'dxf',
    totalDetectedItems: 4500,
    droppedItemCount: 500,
  };
  const preBlocked = validateSimulationPreconditions(truncatedProj);
  assert.equal(preBlocked.runnable, false, 'Truncated CAD import must block simulation');
  assert.ok(preBlocked.blockingIssues.some((i) => i.code === 'TRUNCATED_CAD_IMPORT'));

  // Written acceptance unblocks simulation and keeps record on project
  truncatedProj.cadImportMeta.acceptedDropCount = 500;
  truncatedProj.cadImportMeta.acceptedDropAt = new Date().toISOString();
  const preAccepted = validateSimulationPreconditions(truncatedProj);
  assert.equal(preAccepted.blockingIssues.some((i) => i.code === 'TRUNCATED_CAD_IMPORT'), false);
});

// ───────────────────────────────────────────────────────────────────────────
// PACKAGE 6: AI Assistant (Items 6 & 16)
// ───────────────────────────────────────────────────────────────────────────

test('Package 6 (Item 6): AI assistant parses unitless target 12000 per shift, reports clamped 100 stages honestly, and suppresses Audit Passed badge when clamped', async () => {
  const sample = createDesertAirCoolerProject();

  // Case A: "target 12000 per shift" (NO unit noun!) on multi-line prompt
  const mega = tryParseLargeMultiDeptPromptOffline(
    'Build a 180x90m factory with 4 lines, 25 stages per line, 120 workers, 3 shifts, target 12000 per shift',
    false
  );
  assert.ok(mega, 'Expected multi-department master plan');
  const buildCmd = mega!.actions.find((a) => a.type === 'build_master_plan') as Extract<
    (typeof mega)['actions'][number],
    { type: 'build_master_plan' }
  >;
  assert.equal(buildCmd.targetUnitsPerShift, 12000, 'Must parse "target 12000 per shift" without requiring unit noun');
  assert.equal(mega!.suppressAuditPassedBadge, false);
  assert.ok(mega!.replyText.includes('12,000 units/shift'), `Reply must include period: ${mega!.replyText}`);

  // Case B: "100 stages" on a single-line prompt -> parsed (NOT silently falling back to 5!), clamped to 40 with parameterAudit & suppressed badge
  const clampedTurn = await chatWithIndustrialConsultant({
    userMessage: 'Build a production line with 100 stages and target 12000 per shift',
    history: [],
    project: sample,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: false,
  });
  assert.equal(clampedTurn.suppressAuditPassedBadge, true, 'Clamped stage count must suppress Audit Passed badge');
  const stageAudit = clampedTurn.parameterAudit?.find((p) => /stages/i.test(p.param));
  assert.ok(stageAudit, 'Expected stage parameterAudit record');
  assert.equal(stageAudit!.requested, '100');
  assert.equal(stageAudit!.status, 'clamped');
  assert.ok(clampedTurn.generated && clampedTurn.generated.project.stages.length >= 40, '100 stages must clamp to 40, not silently drop to 5');
  assert.equal(clampedTurn.generated?.blueprint.targetDailyUnits, 12000);
});

test('Package 6 (Item 16): Ambiguous request like "عايز مصنع" or "build a factory" asks for missing parameters instead of printing open project KPIs', async () => {
  const sample = createDesertAirCoolerProject();
  sample.lastSimulationResult = new DiscreteEventSimulationEngine(sample).runToCompletion();

  assert.equal(isAmbiguousFactoryBuildRequest('عايز مصنع'), true);
  assert.equal(isAmbiguousFactoryBuildRequest('build a factory'), true);
  assert.equal(isAmbiguousFactoryBuildRequest('Build a 120x60m factory with 2 lines'), false);

  const arTurn = await chatWithIndustrialConsultant({
    userMessage: 'عايز مصنع',
    history: [],
    project: sample,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: true,
  });
  assert.equal(arTurn.actions, undefined, 'Ambiguous request must not execute actions');
  assert.equal(arTurn.replyText.includes(sample.name), false, 'Must not return open project name');
  assert.equal(arTurn.replyText.includes('OEE'), false, 'Must not return open project KPIs');
  assert.ok(arTurn.replyText.includes('أبعاد الصالة'), 'Must ask for missing factory parameters in Arabic');

  const enTurn = await chatWithIndustrialConsultant({
    userMessage: 'build a factory',
    history: [],
    project: sample,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: false,
  });
  assert.equal(enTurn.actions, undefined);
  assert.equal(enTurn.replyText.includes('Live Report Summary'), false, 'Must not print open project report');
  assert.ok(enTurn.replyText.includes('Hall dimensions'), 'Must ask for missing parameters in English');
});
