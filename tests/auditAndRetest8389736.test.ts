import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ProjectData, SimulationResult } from '../src/types/project';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { createMegaFactoryReferenceProject } from '../src/data/megaFactoryReferenceProject';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import { validateProject } from '../src/simulation/validator';
import { finalizeSimulationResult } from '../src/simulation/resultFinalizer';
import { auditProjectAndSimulationIntegrity } from '../src/engineering/aiAuditEngine';
import {
  chatWithIndustrialConsultant,
  isAmbiguousFactoryBuildRequest,
  parsePromptOfflineToBlueprint,
  tryParseLargeMultiDeptPromptOffline,
} from '../src/engineering/aiLineArchitect';
import { compileBlueprintToProject } from '../src/engineering/aiBlueprintCompiler';
import { executeAiCommands, type AiExecutorBridge } from '../src/engineering/aiAgentController';
import { parseDxfToProject, isLikelyTitleBlockText } from '../src/engineering/cadLayoutImporter';
import { parseDwgBinaryToProject } from '../src/engineering/dwgRealParser';
import { parsePdfLayoutToProject } from '../src/engineering/pdfLayoutImporter';
import { buildKpiCsv, buildKpiPdfDocument } from '../src/utils/reportExporter';
import { shapeTextForPdf } from '../src/utils/pdfArabicShaper';
import { migrateProjectSchema } from '../src/storage/indexedDb';
import { dedupeProjectName } from '../src/utils/units';
import { ResourceStateTracker, type StateIntervalRecord } from '../src/simulation/resourceStateTracker';
import { ResourceCalendarEngine } from '../src/simulation/resourceCalendar';
import type { MachineRuntimeStatus } from '../src/types/project';

const FIXTURES_DIR = path.resolve(process.cwd(), 'tests/fixtures');

function makeTestBridge(initialProject: ProjectData): {
  bridge: AiExecutorBridge;
  getProject: () => ProjectData;
  getSimResult: () => SimulationResult | null;
} {
  let current = structuredClone(initialProject);
  let lastSim: SimulationResult | null = current.lastSimulationResult || null;
  let lang: 'en' | 'ar' = 'en';
  const bridge: AiExecutorBridge = {
    getProject: () => current,
    getLanguage: () => lang,
    setLanguage: (l) => {
      lang = l;
    },
    commitProjectEdit: (mutator) => {
      const next = structuredClone(current);
      mutator(next);
      current = next;
    },
    importProjectJson: async (rawJson) => {
      current = JSON.parse(rawJson) as ProjectData;
      lastSim = current.lastSimulationResult || null;
      return true;
    },
    runFullShiftSimulation: async () => {
      const res = new DiscreteEventSimulationEngine(current).runToCompletion();
      lastSim = res;
      current = { ...current, lastSimulationResult: res };
      return res;
    },
    addScenario: (scen) => {
      current = { ...current, scenarios: [...current.scenarios, scen] };
    },
    setActiveModule: () => {},
    setViewportMode: () => {},
    setDecisionLabTab: () => {},
    setLatestMonteCarloReport: () => {},
    setLatestTocReport: () => {},
    setGuidedModeOpen: () => {},
  };
  return {
    bridge,
    getProject: () => current,
    getSimResult: () => lastSim,
  };
}

async function extractPdfText(pdfBytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfDoc = await pdfjs.getDocument({ data: pdfBytes, useWorkerFetch: false, isEvalSupported: false }).promise;
  let fullText = '';
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const tc = await page.getTextContent();
    fullText += tc.items.map((it) => ('str' in it ? it.str : '')).join(' ') + '\n';
  }
  await pdfDoc.destroy();
  return fullText;
}

// ---------------------------------------------------------------------------
// Blocker #1: Constrained 60m / 10-station / 12s / 2-operator / 2000-target prompt
// ---------------------------------------------------------------------------
test('Blocker #1: constrained 60m 10-station 12s 2-operator prompt honored without silent drops', () => {
  const prompt =
    'Build a straight assembly line 60 m long with 10 stations, 12 s cycle time per stage, 2 operators, target 2000 units per 8-hour shift';
  const bp = parsePromptOfflineToBlueprint(prompt);
  assert.equal(bp.stations.length, 10, `expected 10 stations, got ${bp.stations.length}`);
  assert.equal(bp.totalWorkers, 2, `expected 2 workers, got ${bp.totalWorkers}`);
  assert.equal(bp.sharedConveyorLengthM, 60, `expected 60m shared conveyor length, got ${bp.sharedConveyorLengthM}`);
  assert.equal(bp.targetDailyUnits, 2000, `expected target 2000, got ${bp.targetDailyUnits}`);
  assert.ok(Math.abs(bp.stations[0].cycleTimeSec - 12) < 0.5, `expected ~12s cycle time, got ${bp.stations[0].cycleTimeSec}`);

  const proj = compileBlueprintToProject(bp);
  assert.equal(proj.stages.length, 10);
  assert.equal(proj.workers.length, 2, '2 operators must be honored without upscaling to 10');
  assert.equal(proj.productionLines[0]?.totalLengthM, 60);
  assert.ok(proj.factory.lengthM >= 60, `hall length (${proj.factory.lengthM}m) must fit 60m line`);

  // Every stage must be covered by the 2 roaming operators so the line produces output
  const coveredStageIds = new Set(proj.workers.flatMap((w) => w.assignedStageIds));
  assert.equal(coveredStageIds.size, 10, 'all 10 stages must be assigned across the 2 operators');

  const eng = new DiscreteEventSimulationEngine(proj);
  const res = eng.runToCompletion();
  assert.ok(res.kpis.goodUnits > 0, `expected goodUnits > 0, got ${res.kpis.goodUnits}`);

  const audit = auditProjectAndSimulationIntegrity(proj, res);
  const mcIssues = audit.findings.filter((i) => i.code === 'MASS_CONSERVATION_MISMATCH');
  assert.equal(mcIssues.length, 0, `unexpected mass conservation mismatch: ${mcIssues.map((i) => i.titleEn).join('; ')}`);
});

// ---------------------------------------------------------------------------
// Blocker #2 + R1: Large 200m x 80m / 3 lines / 45 stations / 60 machines / 8 ops/line / 25s
// ---------------------------------------------------------------------------
test('Blocker #2 + R1: large 200x80m 3-line 45-stage 60-machine 24-op 25s plant models ALL 45 stages & 60 machines', async () => {
  const prompt =
    'Build a large plant 200 m long and 80 m wide with 3 parallel assembly lines, 45 stations total, 60 machines, 8 operators per line, 25 s cycle time';
  const parsed = tryParseLargeMultiDeptPromptOffline(prompt, false);
  assert.ok(parsed, 'large multi-line prompt must parse cleanly');
  const buildAction = parsed.actions.find((a) => a.type === 'build_master_plan');
  assert.ok(buildAction, 'must emit build_master_plan action');

  const base = createDesertAirCoolerProject();
  const { bridge, getProject, getSimResult } = makeTestBridge(base);
  await executeAiCommands(parsed.actions, bridge);
  const proj = getProject();

  assert.equal(proj.factory.lengthM, 200, `expected hall length 200m, got ${proj.factory.lengthM}`);
  assert.equal(proj.factory.widthM, 80, `expected hall width 80m, got ${proj.factory.widthM}`);
  assert.equal(proj.workers.length, 24, `expected 24 operators (8 per line x 3), got ${proj.workers.length}`);

  // R1: ALL 45 stations must be active ProductionStages (no silent 20-stage cap!) AND all 60 machines wired
  assert.equal(proj.stages.length, 45, `R1: expected ALL 45 stages simulated (not capped at 20), got ${proj.stages.length}`);
  const machineObjs = proj.layoutObjects.filter(
    (o) => o.kind === 'machine' || o.kind === 'workstation'
  );
  const lineStationObjs = machineObjs.filter((o) => /^L[1-3]\s+(?:Stage|S)\s*\d+/i.test(o.name));
  const conveyorObjs = proj.layoutObjects.filter((o) => o.kind === 'conveyor');
  const unassignedMachines = machineObjs.filter((o) => !o.stageId);
  assert.equal(machineObjs.length, 60, `expected exact 60 machines, got ${machineObjs.length}`);
  assert.equal(unassignedMachines.length, 0, `R1: every built machine must have a stageId, found ${unassignedMachines.length} unassigned`);
  assert.equal(lineStationObjs.length, 45, `expected 45 assembly line stations across 3 lines, got ${lineStationObjs.length}`);
  assert.ok(conveyorObjs.length >= 3, `expected >= 3 parallel assembly conveyors, got ${conveyorObjs.length}`);

  const st0 = proj.stages[0];
  const st0TotalCycle = st0.processingTimeSec + st0.loadingTimeSec + st0.unloadingTimeSec;
  assert.ok(Math.abs(st0TotalCycle - 25) < 0.5, `expected ~25s total stage cycle time, got ${st0TotalCycle}`);

  const res = getSimResult() ?? new DiscreteEventSimulationEngine(proj).runToCompletion();
  assert.equal(res.stageAnalytics.length, 45, `DES must simulate all 45 stages, got ${res.stageAnalytics.length}`);
  assert.ok(res.kpis.goodUnits > 0, `expected goodUnits > 0, got ${res.kpis.goodUnits}`);
  const audit = auditProjectAndSimulationIntegrity(proj, res);
  const mcIssues = audit.findings.filter((i) => i.code === 'MASS_CONSERVATION_MISMATCH');
  assert.equal(mcIssues.length, 0, `unexpected mass conservation mismatch on large plant: ${mcIssues.map((i) => i.titleEn).join('; ')}`);
});

// ---------------------------------------------------------------------------
// Blocker #3: Ambiguous line prompt asks clarifying questions without replacing project
// ---------------------------------------------------------------------------
test('Blocker #3: ambiguous "build me a line for my factory" asks questions without replacing project', async () => {
  const prompt = 'build me a line for my factory';
  assert.equal(isAmbiguousFactoryBuildRequest(prompt), true);

  const base = createDesertAirCoolerProject();
  const outcome = await chatWithIndustrialConsultant({
    userMessage: prompt,
    history: [],
    project: base,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: false,
  });

  assert.equal((outcome.actions || []).length, 0, 'ambiguous request must emit 0 mutating actions');
  assert.match(outcome.replyText, /question|product|dimensions|shift|specify|clarif/i);
});

// ---------------------------------------------------------------------------
// Blocker #4: Warm-up accounting does not trigger false MASS_CONSERVATION_MISMATCH
// ---------------------------------------------------------------------------
test('Blocker #4: warm-up window preserves whole-run counts so material conservation reconciles', () => {
  const proj = createDesertAirCoolerProject();
  proj.simulationConfig.warmupSec = 1800;

  const eng = new DiscreteEventSimulationEngine(proj);
  const res = eng.runToCompletion();

  assert.ok(typeof res.kpis.wholeRunGoodUnits === 'number', 'wholeRunGoodUnits must be populated');
  assert.ok(typeof res.kpis.wholeRunDefectiveUnits === 'number', 'wholeRunDefectiveUnits must be populated');
  assert.ok(
    res.kpis.wholeRunGoodUnits! >= res.kpis.goodUnits,
    'whole-run good units must be >= post-warmup good units'
  );

  const audit = auditProjectAndSimulationIntegrity(proj, res);
  const mcIssues = audit.findings.filter((i) => i.code === 'MASS_CONSERVATION_MISMATCH');
  assert.equal(mcIssues.length, 0, `false mass conservation mismatch with warmup: ${mcIssues.map((i) => i.detailEn).join(' | ')}`);
});

// ---------------------------------------------------------------------------
// Serious #5: CAD hall sizing matches drawing boundary without +2m/side inflation
// ---------------------------------------------------------------------------
test('Serious #5: DXF with explicit boundary wall preserves exact hall dimensions (no +2m/side inflation)', () => {
  const rawDxf = fs.readFileSync(path.join(FIXTURES_DIR, 'plant_12_machines.dxf'), 'utf8');
  const parsed = parseDxfToProject(rawDxf, 'plant_12_machines.dxf');

  assert.equal(parsed.project.factory.lengthM, 60, `expected exact 60m length, got ${parsed.project.factory.lengthM}`);
  assert.equal(parsed.project.factory.widthM, 36, `expected exact 36m width, got ${parsed.project.factory.widthM}`);

  const demandWarnings = validateProject(parsed.project).filter((i) => i.code === 'DEMAND_EXCEEDS_CAPACITY');
  assert.equal(demandWarnings.length, 0, 'fresh CAD import should not trigger DEMAND_EXCEEDS_CAPACITY');
  assert.equal(parsed.project.factoryName, 'plant_12_machines', 'factoryName should match imported drawing name');
});

// ---------------------------------------------------------------------------
// Serious #6: DWG prose text filtered & single consistent hall dimension reported
// ---------------------------------------------------------------------------
test('Serious #6: sample_2000.dwg filters Esperanto prose and reports consistent hall dimensions', async () => {
  const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'sample_2000.dwg'));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const parsed = await parseDwgBinaryToProject({ arrayBuffer: ab, fileName: 'sample_2000.dwg', language: 'en' });

  assert.equal(isLikelyTitleBlockText('Jen teksto simpla, cxu ne?'), true, 'prose question must be filtered');
  for (const obj of parsed.project.layoutObjects) {
    assert.ok(
      !/Jen teksto|cxu ne|\?/i.test(obj.name),
      `prose text leaked into object name: "${obj.name}"`
    );
  }
  for (const st of parsed.project.stages) {
    assert.ok(!/Jen teksto|cxu ne|\?/i.test(st.name), `prose text leaked into stage name: "${st.name}"`);
  }

  // Scale notice hall dimensions must match project.factory.lengthM x widthM (no 30x20 vs 7x6 conflict)
  const expectedHall = `${parsed.project.factory.lengthM}m × ${parsed.project.factory.widthM}m`;
  const scaleNote = parsed.notesEn.find((n) => /Scale notice/i.test(n));
  if (scaleNote) {
    assert.ok(
      scaleNote.includes(expectedHall),
      `scale notice "${scaleNote}" must match actual hall "${expectedHall}"`
    );
  }

  assert.equal(parsed.project.factoryName, 'sample_2000');
  const demandWarnings = validateProject(parsed.project).filter((i) => i.code === 'DEMAND_EXCEEDS_CAPACITY');
  assert.equal(demandWarnings.length, 0, 'fresh DWG import should not raise DEMAND_EXCEEDS_CAPACITY');
});

// ---------------------------------------------------------------------------
// Serious #7: Arabic KPI PDF renders real Unicode Arabic (no Latin-1 garbage) & wraps stage table
// ---------------------------------------------------------------------------
test('Serious #7: Arabic Reference Mega-Factory KPI PDF embeds Unicode Arabic without Latin-1 garbage', async () => {
  const mega = createMegaFactoryReferenceProject();
  const eng = new DiscreteEventSimulationEngine(mega);
  const res = finalizeSimulationResult(mega, eng.runToCompletion(), {
    skipReplications: true,
    skipReason: 'Unit test single-seed check',
  });

  const doc = await buildKpiPdfDocument(mega, res, { isAr: true, orientation: 'landscape', paperSize: 'a4' });
  const fullText = await extractPdfText(new Uint8Array(doc.output('arraybuffer')));

  const hasRealArabic = /[\u0600-\u06FF\uFE70-\uFEFF]/.test(fullText);
  const hasLatin1Garbage = /[þÞÃÐÑ]/.test(fullText);
  assert.equal(hasRealArabic, true, 'KPI PDF must contain real Unicode Arabic glyphs');
  assert.equal(hasLatin1Garbage, false, `KPI PDF must not contain Latin-1 Mojibake garbage: "${fullText.slice(0, 300)}"`);
  assert.match(fullText, /MK LineSim/i, 'English report header must remain intact');
  assert.match(fullText, /Stage Performance Breakdown/i, 'Stage Performance Breakdown section must render cleanly');
});

// ---------------------------------------------------------------------------
// Serious #9 & #10: PDF import defaults & no fabricated $10.2M default-economics dollars
// ---------------------------------------------------------------------------
test('Serious #9 & #10: PDF import avoids DEMAND_EXCEEDS_CAPACITY and unconfigured economics prints Not Configured', async () => {
  const buf = fs.readFileSync(path.join(FIXTURES_DIR, 'plant_floorplan.pdf'));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const parsed = await parsePdfLayoutToProject({ arrayBuffer: ab, fileName: 'plant_floorplan.pdf', language: 'en' });

  assert.equal(parsed.project.factoryName, 'plant_floorplan');
  const demandWarnings = validateProject(parsed.project).filter((i) => i.code === 'DEMAND_EXCEEDS_CAPACITY');
  assert.equal(demandWarnings.length, 0, 'fresh PDF import should not raise DEMAND_EXCEEDS_CAPACITY');

  // Unconfigured economics on sample project must NOT print fabricated $10.2M default-economics figures
  const sample = createDesertAirCoolerProject();
  sample.economics = undefined;
  const eng = new DiscreteEventSimulationEngine(sample);
  const res = finalizeSimulationResult(sample, eng.runToCompletion(), {
    skipReplications: true,
    skipReason: 'Unit test single-seed check',
  });

  const csv = buildKpiCsv(sample, res);
  assert.match(csv, /Not Configured/i, 'CSV must explicitly label unconfigured economics as Not Configured');
  assert.ok(!/\$10,\d{3},\d{3}/.test(csv), 'CSV must not print fabricated $10M+ default-economics profit');
  assert.match(csv, /Replications \(N\),1,run,Unit test single-seed check/, 'CSV must include single-seed disclosure when replications skipped');

  const doc = await buildKpiPdfDocument(sample, res, { isAr: false, orientation: 'landscape', paperSize: 'a4' });
  const pdfText = await extractPdfText(new Uint8Array(doc.output('arraybuffer')));

  assert.match(pdfText, /Not Configured/i, 'PDF must label unconfigured economics as Not Configured');
  assert.ok(!/\$10,\d{3},\d{3}/.test(pdfText), 'PDF must not print fabricated $10M+ default-economics profit');
  assert.match(pdfText, /Single-Seed Basis Disclosure.*Unit test single-seed check/i, 'PDF must disclose single-seed basis when replications skipped');
});

// ---------------------------------------------------------------------------
// Code-Health §5.1–§5.3: non-blocking finalizer, >150k disclosure, DEV crash gate
// ---------------------------------------------------------------------------
test('Code-Health §5.1–§5.3: fast skipReplications, >150k event disclosure, and DEV-only crash probe', () => {
  const sample = createDesertAirCoolerProject();
  const eng = new DiscreteEventSimulationEngine(sample);
  const raw = eng.runToCompletion();

  // §5.1: stopSimulation / tickSimulation fast path completes without 20-rep UI freeze
  const t0 = performance.now();
  const fastRes = finalizeSimulationResult(sample, structuredClone(raw), {
    skipReplications: true,
    skipReason: 'Stopped early on UI thread',
  });
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 250, `skipReplications path should be fast (<250ms), took ${elapsedMs.toFixed(1)}ms`);
  assert.equal(fastRes.replicatedSummary, undefined);
  assert.equal(fastRes.replicatedSummarySkippedReason, 'Stopped early on UI thread');
  assert.ok(fastRes.provenanceRecord, 'provenanceRecord must still be stamped');

  // §5.2: > 150,000 events sets explicit replicatedSummarySkippedReason instead of silently omitting CI
  const bigRun = structuredClone(raw);
  bigRun.totalEventsExecuted = 175_000;
  const bigRes = finalizeSimulationResult(sample, bigRun);
  assert.equal(bigRes.replicatedSummary, undefined);
  assert.ok(
    bigRes.replicatedSummarySkippedReason && /150,000|175,000|single-seed/i.test(bigRes.replicatedSummarySkippedReason),
    `expected >150k skip disclosure, got: "${bigRes.replicatedSummarySkippedReason}"`
  );

  // §5.3: ForceCrashProbe is gated behind import.meta.env.DEV in src/main.tsx
  const mainSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/main.tsx'), 'utf8');
  assert.match(
    mainSrc,
    /import\.meta\.env\.DEV\s*(?:\?|&&)\s*<ForceCrashProbe\s*\/>/,
    'ForceCrashProbe must be DEV-only'
  );
});

// ---------------------------------------------------------------------------
// R2: Arabic PDF BiDi visual ordering preserves mixed English, dimensions & parentheses
// ---------------------------------------------------------------------------
test('R2: shapeTextForPdf preserves exact LTR order of labels, dimensions (247م × 151م), and parentheses', () => {
  const projLine =
    'Project: المصنع الاسترشادي المتكامل (247م × 151م)   |   Factory: مجمع تصنيع الأجهزة المنزلية — هنجر رئيسي + ساحة المرافق (247m x 151m x 11m)';
  const shapedProj = shapeTextForPdf(projLine);
  assert.ok(shapedProj.startsWith('Project: '), `Project label must stay on left: "${shapedProj}"`);
  assert.ok(shapedProj.includes('(247\uFEE1 × 151\uFEE1)'), `Dimension (247م × 151م) must NOT scramble: "${shapedProj}"`);
  assert.ok(shapedProj.includes('(247m x 151m x 11m)'), `English dimensions must stay intact: "${shapedProj}"`);
  assert.ok(!shapedProj.includes('151م247') && !shapedProj.includes('151\uFEE1247'), 'Digits must never concatenate backwards');

  const stageLine = 'حقن البلاستيك الثقيل (1400T–800T)';
  const shapedStage = shapeTextForPdf(stageLine);
  assert.ok(shapedStage.endsWith(' (1400T–800T)'), `Parenthesized tonnage must stay paired on right: "${shapedStage}"`);

  const ovenLine = 'الرش وفرن الإيبوكسي (Epoxy Oven)';
  const shapedOven = shapeTextForPdf(ovenLine);
  assert.ok(shapedOven.endsWith(' (Epoxy Oven)'), `English label in parens must stay intact: "${shapedOven}"`);

  // Verify reportExporter passes isInputVisual + isOutputVisual so jsPDF never double-reverses Arabic runs
  const exporterSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/reportExporter.ts'), 'utf8');
  assert.ok(
    exporterSrc.includes('isInputVisual: true') && exporterSrc.includes('isOutputVisual: true'),
    'reportExporter.ts must pass visual-LTR BiDi options to jsPDF doc.text'
  );
});

// ---------------------------------------------------------------------------
// R3: Target feasibility check discloses unreachable targets instead of green check
// ---------------------------------------------------------------------------
test('R3: AI constraint echo flags unreachable target 2000/shift with 2 operators & suppresses green badge', async () => {
  const base = createDesertAirCoolerProject();
  const infeasiblePrompt =
    'Build a straight assembly line 60 m long with 10 stations, 12 s cycle time per stage, 2 operators, target 2000 units per 8-hour shift';
  const infeasibleOutcome = await chatWithIndustrialConsultant({
    userMessage: infeasiblePrompt,
    history: [],
    project: base,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: false,
  });

  const targetRow = (infeasibleOutcome.parameterAudit || []).find((p) => /target/i.test(p.param));
  assert.ok(targetRow, 'parameterAudit must include Target row');
  assert.equal(targetRow!.status, 'clamped', 'Unreachable target (2000 vs ~450 cap with 2 ops) must NOT be marked honoured');
  assert.ok(
    targetRow!.reason && /capacity|450|operator/i.test(targetRow!.reason),
    `Target reason must explain physical capacity limit, got: "${targetRow!.reason}"`
  );
  assert.equal(infeasibleOutcome.suppressAuditPassedBadge, true, 'Green Audit Passed badge must be suppressed for unreachable target');

  // Contrast: same line with 10 operators and feasible target 1500/shift (cap ~2250) -> honoured!
  const feasiblePrompt =
    'Build a straight assembly line 60 m long with 10 stations, 12 s cycle time per stage, 10 operators, target 1500 units per 8-hour shift';
  const feasibleOutcome = await chatWithIndustrialConsultant({
    userMessage: feasiblePrompt,
    history: [],
    project: base,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: false,
  });
  const okTarget = (feasibleOutcome.parameterAudit || []).find((p) => /target/i.test(p.param));
  assert.ok(okTarget, 'feasible parameterAudit must include Target row');
  assert.equal(okTarget!.status, 'honoured', `Feasible target 1500 with 10 ops should be honoured, got: ${JSON.stringify(okTarget)}`);
  assert.equal(feasibleOutcome.suppressAuditPassedBadge, false);
});

// ---------------------------------------------------------------------------
// U14: Legacy cached Reference Mega-Factory stranded shift break is safely migrated on load
// ---------------------------------------------------------------------------
test('U14: migrateProjectSchema repairs legacy cached proj_mega_factory_ref out-of-bounds break without masking user projects', () => {
  const megaLegacy = createMegaFactoryReferenceProject();
  megaLegacy.simulationConfig.shifts[0].breaks = [
    { id: 'brk_legacy', name: 'Shift 2 Break', startSec: 50000, durationSec: 1800 },
  ];
  const migratedMega = migrateProjectSchema(megaLegacy);
  const megaBreakErrors = validateProject(migratedMega).filter((i) => /BREAK|SHIFT/i.test(i.code));
  assert.equal(megaBreakErrors.length, 0, `Legacy cached reference break should be repaired on load, got: ${megaBreakErrors.map((e) => e.message).join('; ')}`);

  // User project with an intentionally invalid break must NOT be silently altered
  const userProj = createDesertAirCoolerProject();
  userProj.id = 'proj_user_custom_123';
  userProj.simulationConfig.shifts[0].breaks = [
    { id: 'brk_bad', name: 'Invalid User Break', startSec: 50000, durationSec: 1800 },
  ];
  const migratedUser = migrateProjectSchema(userProj);
  const userBreakErrors = validateProject(migratedUser).filter((i) => /BREAK/i.test(i.code));
  assert.ok(userBreakErrors.length > 0, 'User project invalid break must remain visible to validateProject');
});

// ---------------------------------------------------------------------------
// R4 Finding #1: Single-line prompt >40 stations must NOT be hijacked into 2-line mega-plan with Good 0
// ---------------------------------------------------------------------------
test('R4 #1: 80m straight line with 60 stations, 30s cycle, 20 operators builds 1x60-stage line with Good > 0', async () => {
  const sample = createDesertAirCoolerProject();
  const prompt =
    'Build a straight assembly line 80 m long with 60 stations, 30 s cycle time per stage, 20 operators, target 5000 units per shift';

  // Must NOT be hijacked by mega-plan parser
  assert.equal(
    tryParseLargeMultiDeptPromptOffline(prompt, false),
    null,
    'Single straight 80m assembly line must not be hijacked by mega-plan parser'
  );

  const turn = await chatWithIndustrialConsultant({
    userMessage: prompt,
    history: [],
    project: sample,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: false,
  });

  assert.ok(turn.actions?.some((a) => a.type === 'build_factory'), 'Expected single-line build_factory action');
  assert.ok(turn.generated?.project, 'Expected compiled single-line project');
  const proj = turn.generated!.project;
  assert.equal(proj.stages.length, 60, `Expected exactly 60 stages, got ${proj.stages.length}`);
  assert.equal(proj.workers.length, 20, `Expected exactly 20 operators, got ${proj.workers.length}`);
  assert.equal(proj.productionLines.length, 1, 'Expected 1 straight line');
  assert.equal(proj.productionLines[0].totalLengthM, 80, `Expected exact 80m line length, got ${proj.productionLines[0].totalLengthM}`);

  const blocking = validateProject(proj).filter((i) => i.severity === 'error');
  assert.equal(blocking.length, 0, `Expected zero validation errors, got: ${blocking.map((b) => b.code).join(', ')}`);

  const simRes = new DiscreteEventSimulationEngine(proj).runToCompletion();
  assert.ok(simRes.kpis.goodUnits > 50, `Expected productive shift output (>50 good units), got ${simRes.kpis.goodUnits}`);

  const audit = turn.parameterAudit || [];
  const ctRow = audit.find((p) => /cycle\s*time/i.test(p.param));
  assert.ok(ctRow && ctRow.status === 'honoured' && ctRow.applied === '30s', `Expected Cycle Time 30s honoured, got ${JSON.stringify(ctRow)}`);
  const targetRow = audit.find((p) => /target/i.test(p.param));
  assert.ok(targetRow && targetRow.status === 'clamped', 'Unreachable 5,000/shift target with 20 operators must be flagged');
  assert.equal(turn.suppressAuditPassedBadge, true);
});

// ---------------------------------------------------------------------------
// R4 Finding #2: CAD/AI imports rebuild productionLines instead of inheriting sample "Cooler Line 01"
// ---------------------------------------------------------------------------
test('R4 #2: AI master-plan and CAD imports rebuild productionLines from actual plant (zero Cooler Line 01 leakage)', async () => {
  const sample = createDesertAirCoolerProject();
  const prompt =
    'Build a 200 m long and 80 m wide master factory with 3 parallel assembly lines, 45 stations total, 60 machines, 25 s cycle time, 24 operators, 2 shifts, target 8000 per shift';
  const parsed = tryParseLargeMultiDeptPromptOffline(prompt, false);
  assert.ok(parsed, 'Expected master plan parse');

  const { bridge, getProject } = makeTestBridge(sample);
  const execRes = await executeAiCommands(parsed!.actions, bridge);
  assert.ok(execRes.logs.length > 0);
  const built = getProject();

  assert.equal(built.productionLines.length, 3, `Expected 3 rebuilt parallel productionLines, got ${built.productionLines.length}`);
  for (const line of built.productionLines) {
    assert.ok(!/cooler\s*line/i.test(line.name), `Sample line name leaked: "${line.name}"`);
    assert.equal(line.productId, 'prod_cad_1', `Line must reference built product prod_cad_1, got ${line.productId}`);
    assert.equal(line.workstationCount, 15, `Each of 3 lines should report 15 workstations, got ${line.workstationCount}`);
    assert.equal(line.type, 'parallel');
  }
  const totalLineWorkers = built.productionLines.reduce((sum, l) => sum + l.workerCount, 0);
  assert.equal(totalLineWorkers, 24, `Sum of line workerCount should match 24 operators, got ${totalLineWorkers}`);

  // Also verify DXF import does NOT leak sample productionLines
  const dxfPath = path.join(FIXTURES_DIR, 'hatches_2.dxf');
  const dxfText = fs.readFileSync(dxfPath, 'utf8');
  const dxfOut = parseDxfToProject(dxfText, 'hatches_2.dxf', { unitOverride: 'in' });
  assert.ok(dxfOut.project.productionLines.length <= 1);
  for (const line of dxfOut.project.productionLines) {
    assert.ok(!/cooler\s*line/i.test(line.name), `DXF import leaked sample line name: "${line.name}"`);
    assert.equal(line.productId, dxfOut.project.products[0].id);
  }
});

// ---------------------------------------------------------------------------
// R4 Finding #3: Repeated identical project names are deduplicated with (2), (3), ...
// ---------------------------------------------------------------------------
test('R4 #3: dedupeProjectName appends numbered suffixes on duplicate library names', () => {
  const existing: string[] = [];
  const first = dedupeProjectName('Manufactured Unit (60m · 10 Stages · 2 Workers)', existing);
  assert.equal(first, 'Manufactured Unit (60m · 10 Stages · 2 Workers)');
  existing.push(first);

  const second = dedupeProjectName('Manufactured Unit (60m · 10 Stages · 2 Workers)', existing);
  assert.equal(second, 'Manufactured Unit (60m · 10 Stages · 2 Workers) (2)');
  existing.push(second);

  const third = dedupeProjectName('Manufactured Unit (60m · 10 Stages · 2 Workers)', existing);
  assert.equal(third, 'Manufactured Unit (60m · 10 Stages · 2 Workers) (3)');
  existing.push(third);

  const fromSecond = dedupeProjectName(second, existing);
  assert.equal(fromSecond, 'Manufactured Unit (60m · 10 Stages · 2 Workers) (4)');
});

// ---------------------------------------------------------------------------
// R4 Finding #4: Single-line echo includes Cycle Time & highlights honour /shift vs /day
// ---------------------------------------------------------------------------
test('R4 #4: Single-line build echoes Cycle Time 12s and prints /shift (not /day) in highlights', async () => {
  const sample = createDesertAirCoolerProject();
  const prompt =
    'Build a straight assembly line 60 m long with 10 stations, 12 s cycle time per stage, 2 operators, target 2000 units per 8-hour shift';
  const turn = await chatWithIndustrialConsultant({
    userMessage: prompt,
    history: [],
    project: sample,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: false,
  });

  const ctRow = (turn.parameterAudit || []).find((p) => /cycle\s*time/i.test(p.param));
  assert.ok(ctRow, 'Single-line parameterAudit must include Cycle Time row');
  assert.equal(ctRow!.requested, '12s');
  assert.equal(ctRow!.applied, '12s');
  assert.equal(ctRow!.status, 'honoured');

  const hlEn = (turn.generated?.parsedHighlightsEn || []).join(' | ');
  assert.ok(hlEn.includes('2,000/shift'), `Highlights must display 2,000/shift, got: "${hlEn}"`);
  assert.ok(!hlEn.includes('2,000/day'), `Highlights must NOT mislabel per-shift target as /day: "${hlEn}"`);
});

// ---------------------------------------------------------------------------
// R4 Code-Retest R1 >120 overflow: Echo caps appliedTotalStages at DES MAX_SIMULATED_STAGES = 120
// ---------------------------------------------------------------------------
test('R4 Code-Retest (R1 overflow): >120 stage master-plan request flags 120-stage DES routing cap in echo', () => {
  const prompt =
    'Build a 240x120m factory with 3 parallel assembly lines, 50 stages per line, 90 workers, 2 shifts';
  const mega = tryParseLargeMultiDeptPromptOffline(prompt, false);
  assert.ok(mega, 'Expected master-plan parse for 3x50 factory');
  const stageRow = mega!.parameterAudit.find((p) => p.param === 'Stages');
  assert.ok(stageRow, `Expected Stages clamp row when 150 > 120 DES cap, got: ${JSON.stringify(mega!.parameterAudit)}`);
  assert.equal(stageRow!.requested, '150');
  assert.equal(stageRow!.applied, '120');
  assert.equal(stageRow!.status, 'clamped');
  assert.equal(mega!.suppressAuditPassedBadge, true);
});

// ---------------------------------------------------------------------------
// R4 Code-Retest DES optimization equivalence: fast-path vs brute-force sweep & calendar cache
// ---------------------------------------------------------------------------
test('R4 Code-Retest (DES equivalence): computePropagatedDowntimeSec matches brute-force full-boundary sweep (<1e-9) and ResourceCalendarEngine cache matches uncached', () => {
  const bruteForcePropagated = (
    intervalsById: Map<string, StateIntervalRecord<MachineRuntimeStatus>[]>,
    targetResources: Array<{ id: string; weight: number }>,
    upstreamGroups: string[][],
    downstreamGroups: string[][],
    horizonSec: number,
    scheduledWindowsById?: Map<string, Array<{ startSec: number; endSec: number }>>
  ): { weightedPropagatedDowntimeSec: number; perResourceDowntimeSec: Record<string, number> } => {
    const allIds = Array.from(
      new Set([...targetResources.map((t) => t.id), ...upstreamGroups.flat(), ...downstreamGroups.flat()])
    );
    const bSet = new Set<number>([0, horizonSec]);
    for (const id of allIds) {
      for (const iv of intervalsById.get(id) || []) {
        bSet.add(Math.max(0, Math.min(horizonSec, iv.startSec)));
        bSet.add(Math.max(0, Math.min(horizonSec, iv.endSec)));
      }
    }
    if (scheduledWindowsById) {
      for (const wins of scheduledWindowsById.values()) {
        for (const w of wins) {
          bSet.add(Math.max(0, Math.min(horizonSec, w.startSec)));
          bSet.add(Math.max(0, Math.min(horizonSec, w.endSec)));
        }
      }
    }
    const bounds = Array.from(bSet).sort((a, b) => a - b);
    const stateAt = (id: string, mid: number): MachineRuntimeStatus => {
      const ivs = intervalsById.get(id) || [];
      for (const iv of ivs) {
        if (iv.startSec <= mid && mid < iv.endSec) return iv.state;
      }
      return 'idle';
    };
    const inWin = (id: string, mid: number) => {
      const wins = scheduledWindowsById?.get(id);
      if (!wins) return true;
      return wins.some((w) => mid >= w.startSec && mid <= w.endSec);
    };
    const firstWork = new Map<string, number>();
    for (const t of targetResources) {
      const iv = (intervalsById.get(t.id) || []).find(
        (x) => x.state === 'running' || x.state === 'setup' || x.state === 'blocked'
      );
      firstWork.set(t.id, iv ? iv.startSec : Infinity);
    }
    const downSum = new Map<string, number>();
    const sptSum = new Map<string, number>();
    const setupSum = new Map<string, number>();
    for (const t of targetResources) {
      downSum.set(t.id, 0);
      sptSum.set(t.id, 0);
      setupSum.set(t.id, 0);
    }
    for (let i = 0; i < bounds.length - 1; i++) {
      const dt = bounds[i + 1] - bounds[i];
      if (dt <= 1e-12) continue;
      const mid = 0.5 * (bounds[i] + bounds[i + 1]);
      let anyUpDown = false;
      let anyUpAllDown = false;
      for (const g of upstreamGroups) {
        let allD = true;
        for (const u of g) {
          if (stateAt(u, mid) === 'down') anyUpDown = true;
          else allD = false;
        }
        if (allD) anyUpAllDown = true;
      }
      let anyDownstreamDown = false;
      for (const g of downstreamGroups) {
        for (const d of g) {
          if (stateAt(d, mid) === 'down') anyDownstreamDown = true;
        }
      }
      for (const t of targetResources) {
        const s = stateAt(t.id, mid);
        if (s === 'unavailable' || s === 'maintenance' || !inWin(t.id, mid)) continue;
        sptSum.set(t.id, (sptSum.get(t.id) || 0) + dt);
        if (s === 'setup') setupSum.set(t.id, (setupSum.get(t.id) || 0) + dt);
        const fw = firstWork.get(t.id) ?? Infinity;
        const prop =
          s === 'down' ||
          (s === 'blocked' && anyDownstreamDown) ||
          (mid >= fw ? s === 'starved' && anyUpDown : (s === 'starved' || s === 'idle') && anyUpAllDown);
        if (prop) downSum.set(t.id, (downSum.get(t.id) || 0) + dt);
      }
    }
    const perResourceDowntimeSec: Record<string, number> = {};
    let wSum = 0;
    let dSum = 0;
    for (const t of targetResources) {
      const bounded = Math.min(Math.max(0, (sptSum.get(t.id) || 0) - (setupSum.get(t.id) || 0)), downSum.get(t.id) || 0);
      perResourceDowntimeSec[t.id] = bounded;
      wSum += t.weight;
      dSum += t.weight * bounded;
    }
    return { weightedPropagatedDowntimeSec: wSum > 0 ? dSum / wSum : 0, perResourceDowntimeSec };
  };

  // Case A: Breakdowns OFF (zero 'down' intervals -> hits O(1) fast-path)
  const H = 1000;
  const trackerOff = new ResourceStateTracker(H, true);
  for (const id of ['m1', 'm2a', 'm2b', 'm3']) trackerOff.initMachine(id, 'idle', 0);
  trackerOff.transitionMachine('m1', 'running', 50);
  trackerOff.transitionMachine('m1', 'blocked', 300);
  trackerOff.transitionMachine('m1', 'running', 450);
  trackerOff.transitionMachine('m2a', 'starved', 40);
  trackerOff.transitionMachine('m2a', 'running', 100);
  trackerOff.transitionMachine('m2a', 'blocked', 500);
  trackerOff.transitionMachine('m2b', 'setup', 80);
  trackerOff.transitionMachine('m2b', 'running', 160);
  trackerOff.transitionMachine('m3', 'running', 120);
  trackerOff.finalizeAt(H);

  const offRes = trackerOff.computePropagatedDowntimeSec({
    targetResources: [
      { id: 'm2a', weight: 1 },
      { id: 'm2b', weight: 2 },
    ],
    upstreamServerGroups: [['m1']],
    downstreamServerGroups: [['m3']],
    horizonSec: H,
  });
  assert.equal(offRes.weightedPropagatedDowntimeSec, 0);
  assert.equal(offRes.perResourceDowntimeSec.m2a, 0);
  assert.equal(offRes.perResourceDowntimeSec.m2b, 0);

  // Case B: Breakdowns ON across upstream, target, and downstream + scheduled windows + maintenance
  const trackerOn = new ResourceStateTracker(H, true);
  const transitions: Record<string, Array<[number, MachineRuntimeStatus]>> = {
    m1: [
      [0, 'down'],
      [80, 'running'],
      [180, 'blocked'],
      [250, 'down'],
      [410, 'running'],
      [620, 'idle'],
      [700, 'down'],
      [790, 'running'],
    ],
    m2a: [
      [0, 'idle'],
      [60, 'starved'],
      [110, 'running'],
      [260, 'starved'],
      [330, 'down'],
      [390, 'setup'],
      [440, 'blocked'],
      [560, 'maintenance'],
      [610, 'running'],
      [720, 'starved'],
      [810, 'running'],
    ],
    m2b: [
      [0, 'starved'],
      [90, 'setup'],
      [140, 'running'],
      [430, 'blocked'],
      [540, 'running'],
      [710, 'starved'],
      [800, 'unavailable'],
      [860, 'running'],
    ],
    m3: [
      [0, 'idle'],
      [150, 'running'],
      [420, 'down'],
      [530, 'running'],
      [680, 'blocked'],
      [760, 'running'],
    ],
  };
  const bruteMap = new Map<string, StateIntervalRecord<MachineRuntimeStatus>[]>();
  for (const [id, seq] of Object.entries(transitions)) {
    trackerOn.initMachine(id, seq[0][1], 0);
    const ivs: StateIntervalRecord<MachineRuntimeStatus>[] = [];
    for (let i = 1; i < seq.length; i++) {
      trackerOn.transitionMachine(id, seq[i][1], seq[i][0]);
      ivs.push({ resourceId: id, state: seq[i - 1][1], startSec: seq[i - 1][0], endSec: seq[i][0] });
    }
    ivs.push({ resourceId: id, state: seq[seq.length - 1][1], startSec: seq[seq.length - 1][0], endSec: H });
    bruteMap.set(id, ivs);
  }
  trackerOn.finalizeAt(H);

  const schedWins = new Map<string, Array<{ startSec: number; endSec: number }>>([
    ['m2a', [{ startSec: 0, endSec: 500 }, { startSec: 550, endSec: 950 }]],
    ['m2b', [{ startSec: 0, endSec: 900 }]],
  ]);
  const targets = [
    { id: 'm2a', weight: 1.5 },
    { id: 'm2b', weight: 1.0 },
  ];
  const fastOn = trackerOn.computePropagatedDowntimeSec({
    targetResources: targets,
    upstreamServerGroups: [['m1']],
    downstreamServerGroups: [['m3']],
    horizonSec: H,
    scheduledWindowsById: schedWins,
  });
  const bruteOn = bruteForcePropagated(bruteMap, targets, [['m1']], [['m3']], H, schedWins);

  assert.ok(fastOn.weightedPropagatedDowntimeSec > 100, 'Test fixture must exercise non-trivial propagated downtime');
  assert.ok(
    Math.abs(fastOn.weightedPropagatedDowntimeSec - bruteOn.weightedPropagatedDowntimeSec) < 1e-9,
    `Weighted propagated downtime mismatch: fast=${fastOn.weightedPropagatedDowntimeSec} vs brute=${bruteOn.weightedPropagatedDowntimeSec}`
  );
  for (const t of targets) {
    assert.ok(
      Math.abs(fastOn.perResourceDowntimeSec[t.id] - bruteOn.perResourceDowntimeSec[t.id]) < 1e-9,
      `Per-resource mismatch on ${t.id}: fast=${fastOn.perResourceDowntimeSec[t.id]} vs brute=${bruteOn.perResourceDowntimeSec[t.id]}`
    );
  }

  // ResourceCalendarEngine cached (upToSec = undefined) vs explicit uncached (upToSec = horizon) on 168h Reference Mega-Factory
  const mega = createMegaFactoryReferenceProject();
  const weekSec = 168 * 3600;
  const cal = new ResourceCalendarEngine({ ...mega.simulationConfig, durationSec: weekSec }, weekSec);
  for (const obj of mega.layoutObjects.slice(0, 25)) {
    const cachedShift1 = cal.getClippedShiftIntervals(obj.operations.shiftId, undefined);
    const cachedShift2 = cal.getClippedShiftIntervals(obj.operations.shiftId, undefined);
    const uncachedShift = cal.getClippedShiftIntervals(obj.operations.shiftId, undefined, weekSec);
    assert.equal(cachedShift1, cachedShift2, 'Second call should return cached reference');
    assert.deepEqual(cachedShift1, uncachedShift, `Shift intervals mismatch for ${obj.id}`);

    const cachedBreaks = cal.getClippedBreakIntervals(obj.operations.shiftId, undefined);
    const uncachedBreaks = cal.getClippedBreakIntervals(obj.operations.shiftId, undefined, weekSec);
    assert.deepEqual(cachedBreaks, uncachedBreaks, `Break intervals mismatch for ${obj.id}`);

    const cachedMaint = cal.getObjectMaintenanceIntervals(obj);
    const uncachedMaint = cal.getObjectMaintenanceIntervals(obj, weekSec);
    assert.deepEqual(cachedMaint, uncachedMaint, `Maintenance intervals mismatch for ${obj.id}`);
  }
});


