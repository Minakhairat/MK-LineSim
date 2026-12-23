import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExecutiveConsultingVerdict,
  buildLiveProjectTelemetryContext,
  chatWithIndustrialConsultant,
  generateFactoryFromPrompt,
  parsePromptOfflineToBlueprint,
  rankGeminiModels,
} from '../src/engineering/aiLineArchitect';
import { AiExecutorBridge, executeAiCommands } from '../src/engineering/aiAgentController';
import { reshapeLayoutInPlace } from '../src/engineering/layoutReshaper';
import { auditProjectAndSimulationIntegrity } from '../src/engineering/aiAuditEngine';
import { compileBlueprintToProject } from '../src/engineering/aiBlueprintCompiler';
import { computeSpaghettiMilkRunAnalysis } from '../src/engineering/spaghettiMilkRunEngine';
import { autoFixProjectIssues } from '../src/simulation/autoWire';
import { validateProject } from '../src/simulation/validator';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';
import type { MonteCarloReport } from '../src/engineering/monteCarloEngine';
import type { TocOptimizationReport } from '../src/engineering/lineBalancingEngine';
import type { ProjectData, ScenarioRecord, WorkspaceModuleId } from '../src/types/project';

test('AI Line Architect parses Egyptian Arabic microwave welding line with exceptions, 3m conveyors, 40/cart, 12h shift, and 1h copper-bar changeover into a 0-error DES model', async () => {
  const prompt =
    'عندي خط لحام لكابينة ميكروويف ٢٨ لتر، بيتكون من ١ تناية واحدة للصاج، ٧ ماكينات لحام جنب بعض بينهم سير أوتوماتيك بحساس طوله ٣ متر، و في الآخر فيه مرحلة فينش صنفرة الكبائن، و المنتج النهائي بيترص في عربيات بعجل حوالي ٤٠ كابينة في العربية الواحدة و بعد كدا بيروحوا لقسم الدهانات (القسم خارج الدراسة). الخط قوة إنتاجه ١٠٠٠ كابينة في اليوم في وردية ١٢ ساعة بالإضافي، زمن دورة التشغيل ٣٩.٥ ثانية، كل مرحلة فيها صاج جديد ماعدا ماكينة ٥ و ٧ دول تكميل لحام بدون صاج، نسبة الأعطال بسيطة، الهالك 0.5%، ولما بغير من موديل للتاني بحتاج ساعة علشان أغير جميع البارات النحاس الأحمر في ماكينات اللحام.';

  const out = await generateFactoryFromPrompt({ prompt, mode: 'offline_smart' });
  const { blueprint, project } = out;

  assert.equal(blueprint.targetDailyUnits, 1000);
  assert.equal(blueprint.shiftDurationHours, 12);
  assert.equal(blueprint.totalLineScrapPct, 0.5);
  assert.equal(blueprint.dispatchCartCapacity, 40);
  assert.equal(blueprint.totalModelChangeoverMin, 60);
  assert.equal(blueprint.stations.length, 10);

  const racks = project.layoutObjects.filter((o) => o.kind === 'storage');
  assert.equal(racks.length, 6, `Expected 6 sheet racks (press + 5 sheet welders), got ${racks.length}`);
  assert.equal(project.layoutObjects.some((o) => o.id === 'rack_stg_6'), false);
  assert.equal(project.layoutObjects.some((o) => o.id === 'rack_stg_8'), false);

  const sensor3m = project.layoutObjects.filter(
    (o) => o.kind === 'conveyor' && Math.abs(o.geometry.dimensions.length - 3.0) < 0.05
  );
  assert.equal(sensor3m.length, 6);
  const carts = project.layoutObjects.filter((o) => o.kind === 'vehicle');
  assert.equal(carts.length, 2);

  const coEntries = project.simulationConfig.changeoverMatrix || [];
  assert.equal(coEntries.length, 14);
  const oneWayTotalSec = coEntries
    .filter((e) => e.fromProductId === 'prod_model_a')
    .reduce((sum, e) => sum + e.changeoverTimeSec, 0);
  assert.ok(Math.abs(oneWayTotalSec - 3600) <= 10);

  const issues = validateProject(project);
  assert.equal(issues.filter((i) => i.severity === 'error').length, 0);
  assert.equal(issues.filter((i) => i.severity === 'warning').length, 0);

  const res = new DiscreteEventSimulationEngine(project).runToCompletion();
  assert.ok(res.kpis.goodUnits >= 780 && res.kpis.goodUnits <= 960);
  assert.ok((res.kpis.totalChangeoverTimeSec ?? 0) >= 3500);
  const verdictAr = buildExecutiveConsultingVerdict(blueprint, res, true);
  const verdictEn = buildExecutiveConsultingVerdict(blueprint, res, false);
  assert.ok(verdictAr.includes('SMED'));
  assert.ok(verdictEn.includes('SMED'));
});

test('AI Line Architect builds exact 40m shared conveyor Desert Air Cooler line with 39 dual-sided stages, 48 workers, and testing station 15m before end with 0 validation issues', async () => {
  const prompt =
    'عاوز اعمل سير لمنتج المبرد الصحراوي طوله 40 متر و عليه 39 مرحلة بعدد 48 عامل متقسمين علي جانبين السير ، و فيه مرحلة اختبار قبل نهاية خط الانتاج علي السير ب 15 متر';

  const out = await generateFactoryFromPrompt({ prompt, mode: 'offline_smart' });
  const { blueprint, project } = out;

  assert.equal(blueprint.layoutStyle, 'shared_long_conveyor');
  assert.equal(blueprint.sharedConveyorLengthM, 40);
  assert.equal(blueprint.dualSided, true);
  assert.equal(blueprint.testingDistanceFromEndM, 15);
  assert.equal(project.stages.length, 39);
  assert.equal(project.workers.length, 48);

  const northWorkers = project.workers.filter((w) => w.placementSide === 'north').length;
  const southWorkers = project.workers.filter((w) => w.placementSide === 'south').length;
  assert.ok(northWorkers >= 18 && southWorkers >= 18, `Expected workers on both sides, got N=${northWorkers}, S=${southWorkers}`);

  const conveyors = project.layoutObjects.filter((o) => o.kind === 'conveyor');
  assert.equal(conveyors.length, 1);
  assert.ok(conveyors[0].geometry.dimensions.length >= 40);

  // Testing station sits around 25m along the 40m belt (15m before end => index ~23..25)
  const testStageIdx = project.stages.findIndex((s) => /اختبار|Testing/i.test(s.name));
  assert.ok(testStageIdx >= 22 && testStageIdx <= 26, `Expected testing stage ~24 (15m before end), got index ${testStageIdx}`);

  const issues = validateProject(project);
  const errs = issues.filter((i) => i.severity === 'error');
  const warns = issues.filter((i) => i.severity === 'warning');
  assert.equal(errs.length, 0, `Validation errors: ${errs.map((e) => e.message).join('; ')}`);
  assert.equal(warns.length, 0, `Validation warnings: ${warns.map((w) => w.message).join('; ')}`);

  // Continuous consultant chat can explain the simulated report cleanly
  const res = new DiscreteEventSimulationEngine(project).runToCompletion();
  project.lastSimulationResult = res;
  assert.ok(res.kpis.goodUnits > 300, `Expected high output on 40m line, got ${res.kpis.goodUnits}`);

  const chatTurn = await chatWithIndustrialConsultant({
    userMessage: 'اشرحلي التقرير والنتائج الحالية',
    history: [],
    project,
    validationIssues: issues,
    mode: 'offline_smart',
    isAr: true,
  });
  assert.ok(chatTurn.replyText.includes('OEE'));
  assert.ok(chatTurn.replyText.includes(String(res.kpis.goodUnits)) || chatTurn.replyText.includes(res.kpis.goodUnits.toLocaleString()));

  // Verify Arabic build intent triggers factory compilation directly inside chat
  const buildTurn = await chatWithIndustrialConsultant({
    userMessage: 'ابني سير مبرد 40م (39 مرحلة، 48 عامل)',
    history: [],
    project,
    validationIssues: issues,
    mode: 'offline_smart',
    isAr: true,
  });
  assert.ok(buildTurn.generated, 'Arabic build message must trigger factory build inside consultant chat');
  assert.equal(buildTurn.generated.project.stages.length, 39);
  assert.equal(buildTurn.generated.project.workers.length, 48);
});

test('rankGeminiModels sorts newest Gemini / Helium / Pro / Flash models ahead of legacy versions', () => {
  const ranked = rankGeminiModels([
    { id: 'gemini-2.0-flash', displayName: 'Gemini 2.0 Flash' },
    { id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite' },
    { id: 'gemini-3.5-pro', displayName: 'Gemini 3.5 Pro' },
    { id: 'text-embedding-004', displayName: 'Embedding' },
  ]);
  assert.equal(ranked[0].id, 'gemini-3.5-pro');
  assert.equal(ranked[1].id, 'gemini-3.5-flash-lite');
  assert.equal(ranked[ranked.length - 1].id, 'text-embedding-004');
});

test('AI Line Architect compiles an English CNC + QC + Palletizing line with 0 validation issues and runs DES cleanly', () => {
  const prompt =
    'CNC machining line with 4 CNC machines connected by 2m conveyors, 1 quality inspection station, and 20 units per pallet dispatch. 8h shift targeting 300 units/day, 80s cycle time, low breakdowns, 0.8% scrap.';
  const bp = parsePromptOfflineToBlueprint(prompt);
  const proj = compileBlueprintToProject(bp);

  assert.equal(bp.stations.length, 6);
  assert.equal(proj.simulationConfig.durationSec, 28800);
  assert.equal(proj.simulationConfig.arrivalIntervalSec, 80);

  const issues = validateProject(proj);
  assert.equal(issues.filter((i) => i.severity === 'error').length, 0);
  assert.equal(issues.filter((i) => i.severity === 'warning').length, 0);

  const res = new DiscreteEventSimulationEngine(proj).runToCompletion();
  assert.ok(res.kpis.goodUnits >= 240, `Expected >=240 good units, got ${res.kpis.goodUnits}`);
});

test('Agentic AI Controller executes live Monte Carlo, TOC Optimizer, safe in-place bottleneck Kaizen, and Before/After scenarios without wiping existing layout', async () => {
  // 1. Verify full live pipeline (Monte Carlo + TOC + Kaizen + Before/After scenarios) on 6-stage CNC line
  const cncBp = parsePromptOfflineToBlueprint(
    'CNC machining line with 4 CNC machines connected by 2m conveyors, 1 quality inspection station, and 20 units per pallet dispatch. 8h shift targeting 300 units/day, 80s cycle time, low breakdowns, 0.8% scrap.'
  );
  let liveProject: ProjectData = compileBlueprintToProject(cncBp);
  liveProject.lastSimulationResult = new DiscreteEventSimulationEngine(liveProject).runToCompletion();

  const bnId = liveProject.lastSimulationResult.kpis.bottleneckStageId;
  const bnBefore = liveProject.stages.find((s) => s.id === bnId) || liveProject.stages[0];
  const bnCycleBefore =
    bnBefore.processingTimeSec + bnBefore.loadingTimeSec + bnBefore.unloadingTimeSec;

  // Exact Arabic user prompt (including "monte carol" spelling)
  const turn = await chatWithIndustrialConsultant({
    userMessage: 'شغل لي انت ال monte carol و اعمل اقتراحك ، و خليني اشوف اللي بتعمله مباشر',
    history: [],
    project: liveProject,
    validationIssues: validateProject(liveProject),
    mode: 'offline_smart',
    isAr: true,
  });

  assert.ok(turn.actions && turn.actions.length >= 6, 'Expected full multi-step agentic workflow');
  const actionTypes = turn.actions.map((a) => a.type);
  assert.ok(actionTypes.includes('save_scenario'));
  assert.ok(actionTypes.includes('run_monte_carlo'));
  assert.ok(actionTypes.includes('run_toc_optimizer'));
  assert.ok(actionTypes.includes('apply_stage_patch'));
  assert.ok(actionTypes.includes('run_simulation'));
  assert.ok(actionTypes.includes('navigate'));

  let activeModule: WorkspaceModuleId = 'layout';
  let latestMc: MonteCarloReport | null = null;
  let latestToc: TocOptimizationReport | null = null;
  const savedScenarios: ScenarioRecord[] = [];

  const mockBridge: AiExecutorBridge = {
    getProject: () => liveProject,
    getLanguage: () => 'ar',
    setActiveModule: (mod) => {
      activeModule = mod;
    },
    setViewportMode: () => {},
    setDecisionLabTab: () => {},
    setLatestMonteCarloReport: (rep) => {
      latestMc = rep;
    },
    setLatestTocReport: (rep) => {
      latestToc = rep;
    },
    setGuidedModeOpen: () => {},
    setLanguage: () => {},
    commitProjectEdit: (updater) => {
      const next = structuredClone(liveProject);
      updater(next);
      liveProject = next;
    },
    importProjectJson: async (raw) => {
      liveProject = JSON.parse(raw) as ProjectData;
      return true;
    },
    runFullShiftSimulation: async () => {
      const sim = new DiscreteEventSimulationEngine(liveProject).runToCompletion();
      liveProject = { ...liveProject, lastSimulationResult: sim };
      return sim;
    },
    addScenario: (sc) => {
      savedScenarios.push(sc);
      liveProject = { ...liveProject, scenarios: [...liveProject.scenarios, sc] };
    },
  };

  const fastActions = turn.actions.map((a) =>
    a.type === 'run_monte_carlo' ? { ...a, replications: 5 } : a
  );
  const exec = await executeAiCommands(fastActions, mockBridge);

  assert.equal(
    exec.logs.filter((l) => l.status === 'error').length,
    0,
    `Expected 0 command errors, got: ${JSON.stringify(exec.logs.filter((l) => l.status === 'error'))}`
  );
  assert.equal(liveProject.stages.length, 6, 'All 6 stages must be preserved intact');
  assert.ok(latestMc !== null && (latestMc as MonteCarloReport).replications === 5);
  assert.ok(latestToc !== null && (latestToc as TocOptimizationReport).interventions.length > 0);
  assert.equal(savedScenarios.length, 2, 'Should save Before and After scenarios for comparison');
  assert.equal(activeModule, 'scenarios');

  const bnAfter = liveProject.stages.find((s) => s.id === bnBefore.id)!;
  const bnCycleAfter =
    bnAfter.processingTimeSec + bnAfter.loadingTimeSec + bnAfter.unloadingTimeSec;
  assert.ok(
    bnCycleAfter < bnCycleBefore * 0.92,
    `Expected bottleneck cycle to decrease ~12% (${bnCycleBefore}s -> ${bnCycleAfter}s)`
  );

  // 2. Also verify in-place bottleneck patching on 39-stage Desert Air Cooler preserves all 39 stages & 48 workers
  const coolerBuilt = await generateFactoryFromPrompt({
    prompt:
      'عاوز اعمل سير لمنتج المبرد الصحراوي طوله 40 متر و عليه 39 مرحلة بعدد 48 عامل متقسمين علي جانبين السير ، و فيه مرحلة اختبار قبل نهاية خط الانتاج علي السير ب 15 متر',
    mode: 'offline_smart',
  });
  liveProject = coolerBuilt.project;
  const st0Before = liveProject.stages[0].processingTimeSec;
  await executeAiCommands(
    [{ type: 'apply_stage_patch', stageMatch: '1', cycleScale: 0.85 }],
    mockBridge
  );
  assert.equal(liveProject.stages.length, 39, 'All 39 stages preserved after in-place patch');
  assert.equal(liveProject.workers.length, 48, 'All 48 workers preserved after in-place patch');
  assert.ok(liveProject.stages[0].processingTimeSec < st0Before * 0.9);
});

test('Layout Reshaper transforms Straight Microwave Welding Line & 39-stage Cooler Line into 0-error U-Shape & L-Shape and simulates cleanly', async () => {
  // 1. Microwave 10-stage line with 6x 3m sensor conveyors -> U-Shape via exact Arabic chat request
  const mw = await generateFactoryFromPrompt({
    prompt:
      'عندي خط لحام لكابينة ميكروويف 28 لتر، 1 تناية صاج، 7 ماكينات لحام بينهم سير أوتوماتيك 3 متر، مرحلة فينش وصنفرة، عربيات 40 كابينة، وردية 12 ساعة، 1000 كابينة، دورة 39.5 ثانية، هالك 0.5%، تغيير موديل ساعة.',
    mode: 'offline_smart',
  });
  let proj = mw.project;

  const turn = await chatWithIndustrialConsultant({
    userMessage: 'عدل الخط و خليه علي شكل حرف U',
    history: [],
    project: proj,
    validationIssues: validateProject(proj),
    mode: 'offline_smart',
    isAr: true,
  });

  assert.ok(turn.actions && turn.actions.some((a) => a.type === 'reshape_layout' && a.shape === 'u_shape'));

  const out = reshapeLayoutInPlace(proj, { shape: 'u_shape' });
  assert.equal(out.stagesRepositioned, 10);
  assert.equal(proj.stages.length, 10, 'All 10 stages preserved');

  // Verify Leg 1 goes Left->Right (0 deg), U-turn conveyor is 90 deg, Leg 2 returns Right->Left (180 deg)
  const st0Obj = proj.layoutObjects.find((o) => o.id === proj.stages[0].assignedObjectIds[0])!;
  const stLastObj = proj.layoutObjects.find((o) => o.id === proj.stages[9].assignedObjectIds[0])!;
  assert.equal(st0Obj.geometry.rotationDeg, 0);
  assert.equal(stLastObj.geometry.rotationDeg, 180);
  assert.ok(stLastObj.geometry.position.z > st0Obj.geometry.position.z + 4, 'Leg 2 must sit on separate lower row');
  const turnConv = proj.layoutObjects.find((o) => o.kind === 'conveyor' && o.geometry.rotationDeg === 90);
  assert.ok(turnConv, 'Expected 90° vertical U-turn connecting conveyor');

  // 0 validation errors AND 0 overlap warnings!
  const issuesU = validateProject(proj);
  assert.equal(issuesU.filter((i) => i.severity === 'error').length, 0, `U-shape errors: ${JSON.stringify(issuesU)}`);
  assert.equal(issuesU.filter((i) => i.severity === 'warning').length, 0, `U-shape warnings: ${JSON.stringify(issuesU)}`);

  // DES simulation still produces real ~800+ output on U-shaped line!
  const simU = new DiscreteEventSimulationEngine(proj).runToCompletion();
  assert.ok(simU.kpis.goodUnits >= 780, `Expected >=780 good units on U-shaped welding line, got ${simU.kpis.goodUnits}`);

  // Also test L-Shape with 0 validation errors & warnings
  reshapeLayoutInPlace(proj, { shape: 'l_shape' });
  const issuesL = validateProject(proj);
  assert.equal(issuesL.filter((i) => i.severity === 'error').length, 0, `L-shape errors: ${JSON.stringify(issuesL)}`);
  assert.equal(issuesL.filter((i) => i.severity === 'warning').length, 0, `L-shape warnings: ${JSON.stringify(issuesL)}`);

  // 2. Also verify 39-stage shared-conveyor Desert Air Cooler -> U-Shape has 0 validation errors & warnings!
  const cooler = await generateFactoryFromPrompt({
    prompt:
      'عاوز اعمل سير لمنتج المبرد الصحراوي طوله 40 متر و عليه 39 مرحلة بعدد 48 عامل متقسمين علي جانبين السير ، و فيه مرحلة اختبار قبل نهاية خط الانتاج علي السير ب 15 متر',
    mode: 'offline_smart',
  });
  reshapeLayoutInPlace(cooler.project, { shape: 'u_shape' });
  const issuesCoolerU = validateProject(cooler.project);
  assert.equal(issuesCoolerU.filter((i) => i.severity === 'error').length, 0, `Cooler U errors: ${JSON.stringify(issuesCoolerU)}`);
  assert.equal(issuesCoolerU.filter((i) => i.severity === 'warning').length, 0, `Cooler U warnings: ${JSON.stringify(issuesCoolerU)}`);
});

test('Engineering Self-Audit Engine passes clean models and immediately alerts on OEE math bugs, physics ceiling breaches, mass conservation mismatches, and unstaffed stages', () => {
  const cncBp = parsePromptOfflineToBlueprint(
    'CNC machining line with 4 CNC machines connected by 2m conveyors, 1 quality inspection station, and 20 units per pallet dispatch. 8h shift targeting 300 units/day, 80s cycle time, low breakdowns, 0.8% scrap.'
  );
  const cleanProj = compileBlueprintToProject(cncBp);
  const cleanSim = new DiscreteEventSimulationEngine(cleanProj).runToCompletion();

  const cleanAudit = auditProjectAndSimulationIntegrity(cleanProj, cleanSim);
  assert.equal(cleanAudit.criticalCount, 0, `Clean model should have 0 critical audit issues: ${JSON.stringify(cleanAudit.findings)}`);

  // Inject deliberate calculation & model errors to verify immediate detection!
  const brokenProj = structuredClone(cleanProj);
  brokenProj.stages[0].processingTimeSec = 0;
  brokenProj.stages[0].loadingTimeSec = 0;
  brokenProj.stages[0].unloadingTimeSec = 0;
  brokenProj.workers = []; // unstaffed!

  const brokenSim = structuredClone(cleanSim);
  brokenSim.kpis.oeePct = 142.5; // impossible OEE!
  brokenSim.kpis.hourlyOutput = 999; // impossible physics throughput!
  brokenSim.kpis.actualProduction = 500;
  brokenSim.kpis.goodUnits = 100;
  brokenSim.kpis.defectiveUnits = 5;
  brokenSim.kpis.currentWip = 10; // mass conservation violation!

  const brokenAudit = auditProjectAndSimulationIntegrity(brokenProj, brokenSim);
  assert.equal(brokenAudit.passed, false);
  const codes = new Set(brokenAudit.findings.map((f) => f.code));
  assert.ok(codes.has('ZERO_CYCLE_STAGE'), 'Must flag 0s cycle stage');
  assert.ok(codes.has('INSUFFICIENT_ASSIGNED_WORKERS'), 'Must flag unstaffed stages');
  assert.ok(codes.has('KPI_MATH_ANOMALY'), 'Must flag impossible OEE > 100%');
  assert.ok(codes.has('EXCEEDS_THEORETICAL_CAPACITY'), 'Must flag throughput exceeding theoretical ceiling');
  assert.ok(codes.has('MASS_CONSERVATION_MISMATCH'), 'Must flag mass conservation mismatch');
});

test('AI executes exact 90°-rotated 2-4-2 U-cell + Left Supermarket (excluding Welder 5 & 7) + Center Finished Goods + safe Paint zone removal with 0 errors and exposes full CAD coordinates', async () => {
  const mw = await generateFactoryFromPrompt({
    prompt:
      'عندي خط لحام لكابينة ميكروويف 28 لتر، 1 تناية صاج، 7 ماكينات لحام بينهم سير أوتوماتيك 3 متر، مرحلة فينش وصنفرة، عربيات 40 كابينة، وردية 12 ساعة، 1000 كابينة، دورة 39.5 ثانية، هالك 0.5%، تغيير موديل ساعة.',
    mode: 'offline_smart',
  });
  let liveProject: ProjectData = mw.project;
  // Add a Paint Staging Zone to verify safe zone deletion without touching Sheet Bending!
  liveProject.factory.zones.push({
    id: 'zone_paint_test',
    name: 'Paint Dispatch Zone (قسم الدهان)',
    type: 'dispatch',
    position: { x: 40, y: 0, z: 8 },
    dimensions: { length: 4, width: 4 },
    rotationDeg: 0,
    color: '#F59E0B',
    locked: false,
    visible: true,
  });

  // Verify full live CAD telemetry includes exact coordinates of zones, stages, and objects
  const telemetry = JSON.parse(buildLiveProjectTelemetryContext(liveProject, validateProject(liveProject)));
  assert.ok(Array.isArray(telemetry.objects) && telemetry.objects.length >= 20);
  assert.ok(typeof telemetry.objects[0].x === 'number' && typeof telemetry.objects[0].z === 'number');
  assert.ok(Array.isArray(telemetry.zones) && telemetry.zones.some((z: { id: string }) => z.id === 'zone_paint_test'));

  const exactPrompt =
    'لف الخط بالكامل 90 درجة ، بحيث يكون 2 ماكينات في الجناح اليمين و 2 ماكينات في الجناح الشمال و 4 ماكينات في الضلع اللي في النص ، و شيل جزء الدهان دة . و بداية الخط من الناحية الشمال و اخرها الناحية اليمين. و الخطة بتكون في بداية الخط الناحية الشمال و المنتج التام بيكون في النص. و عاوز الخطة تكون منظمة في سوبرماركت و متعرف كل جزء خاص بانهي ماكينة ، كل الماكينات ليهم اجزاء صاج ماعدا ماكينة 5 و ماكينة 7';

  const turn = await chatWithIndustrialConsultant({
    userMessage: exactPrompt,
    history: [],
    project: liveProject,
    validationIssues: validateProject(liveProject),
    mode: 'offline_smart',
    isAr: true,
  });

  assert.ok(turn.actions && turn.actions.length >= 3);
  const mockBridge: AiExecutorBridge = {
    getProject: () => liveProject,
    getLanguage: () => 'ar',
    setActiveModule: () => {},
    setViewportMode: () => {},
    setDecisionLabTab: () => {},
    setLatestMonteCarloReport: () => {},
    setLatestTocReport: () => {},
    setGuidedModeOpen: () => {},
    setLanguage: () => {},
    commitProjectEdit: (updater) => {
      const next = structuredClone(liveProject);
      updater(next);
      liveProject = next;
    },
    importProjectJson: async (raw) => {
      liveProject = JSON.parse(raw) as ProjectData;
      return true;
    },
    runFullShiftSimulation: async () => {
      const sim = new DiscreteEventSimulationEngine(liveProject).runToCompletion();
      liveProject = { ...liveProject, lastSimulationResult: sim };
      return sim;
    },
    addScenario: () => {},
  };

  const exec = await executeAiCommands(turn.actions, mockBridge);
  assert.equal(exec.logs.filter((l) => l.status === 'error').length, 0, `Errors: ${JSON.stringify(exec.logs)}`);

  // 1. Paint zone was removed, and Sheet Bending + all 10 production stages stayed 100% intact!
  assert.equal(liveProject.factory.zones.some((z) => z.id === 'zone_paint_test'), false, 'Paint zone must be removed');
  assert.equal(liveProject.stages.length, 10, 'Sheet Bending must NEVER be accidentally deleted when deleting Paint');
  assert.ok(/Bending|تناية/i.test(liveProject.stages[0].name));

  // 2. Verify 90°-rotated 3-wing geometry: Left Wing (90°), Middle Span (0°), Right Wing (270°)
  const obj0 = liveProject.layoutObjects.find((o) => o.id === liveProject.stages[0].assignedObjectIds[0])!;
  const obj2 = liveProject.layoutObjects.find((o) => o.id === liveProject.stages[2].assignedObjectIds[0])!;
  const obj6 = liveProject.layoutObjects.find((o) => o.id === liveProject.stages[6].assignedObjectIds[0])!;
  assert.equal(obj0.geometry.rotationDeg, 90, 'Left Wing must flow vertically down (90°)');
  assert.equal(obj2.geometry.rotationDeg, 0, 'Middle Span must flow Left -> Right (0°)');
  assert.equal(obj6.geometry.rotationDeg, 270, 'Right Wing must flow vertically up (270°)');
  assert.ok(obj6.geometry.position.x > obj0.geometry.position.x + 12, 'Right Wing sits well to the right of Left Wing');

  // 3. Organized Left Supermarket with labeled racks excluding Welder 5 & Welder 7
  const smRacks = liveProject.layoutObjects.filter((o) => o.kind === 'storage');
  assert.equal(smRacks.length, 6, `Expected 6 labeled supermarket racks (Press + Welders 1,2,3,4,6), got ${smRacks.length}: ${smRacks.map((r) => r.name).join(', ')}`);
  assert.equal(smRacks.some((r) => /Welder 5|لحام 5/i.test(r.name)), false, 'Welder 5 must be excluded from Supermarket');
  assert.equal(smRacks.some((r) => /Welder 7|لحام 7/i.test(r.name)), false, 'Welder 7 must be excluded from Supermarket');
  assert.ok(smRacks.every((r) => r.geometry.position.x < obj0.geometry.position.x - 1.5), 'Supermarket must be on the Left side');

  // 4. Finished Goods Zone & Transfer Carts sit in the CENTER courtyard
  const fgZone = liveProject.factory.zones.find((z) => z.id === 'zone_ai_fg_center');
  assert.ok(fgZone, 'Center Finished Goods zone must exist');
  assert.ok(fgZone.position.x > obj0.geometry.position.x && fgZone.position.x < obj6.geometry.position.x, 'FG zone must be in horizontal center');

  // 5. ZERO validation errors, ZERO overlap warnings, and real simulation output >= 780!
  const valIssues = validateProject(liveProject);
  assert.equal(valIssues.filter((i) => i.severity === 'error').length, 0, `Errors: ${JSON.stringify(valIssues)}`);
  assert.equal(valIssues.filter((i) => i.severity === 'warning').length, 0, `Warnings: ${JSON.stringify(valIssues)}`);
  assert.ok((liveProject.lastSimulationResult?.kpis.goodUnits ?? 0) >= 780);
  assert.equal(exec.auditReport.criticalCount, 0);

  // 6. Test low-level CAD CRUD commands (add_zone, add_object, batch_transform_objects, delete_object, delete_zone)
  const crudExec = await executeAiCommands(
    [
      { type: 'add_zone', name: 'QC Corner', zoneType: 'safety', x: 10, z: 5, length: 4, width: 3 },
      { type: 'add_object', name: 'Tool Cabinet #1', kind: 'storage', x: 10, z: 5, length: 1.2, width: 0.8 },
      { type: 'batch_transform_objects', transforms: [{ objectMatch: 'Tool Cabinet #1', dx: 1.5, rotationDeg: 90 }] },
      { type: 'delete_object', objectMatch: 'Tool Cabinet #1' },
      { type: 'delete_zone', zoneMatch: 'QC Corner' },
    ],
    mockBridge
  );
  assert.equal(crudExec.logs.filter((l) => l.status === 'error').length, 0, `CRUD errors: ${JSON.stringify(crudExec.logs)}`);
  assert.equal(liveProject.factory.zones.some((z) => z.name === 'QC Corner'), false);
});

test('Supercharged autoFixProjectIssues heals conveyor-product fit, out-of-bounds, orphaned routes, invalid shifts, understaffing, and overlaps in 1 pass', () => {
  const bp = parsePromptOfflineToBlueprint('خط تجميع غسالات أوتوماتيك 600 وحدة في 8 ساعات 5 مراحل أبعاد 1.1x0.9x1.0 متر');
  const compiled = compileBlueprintToProject(bp);
  // Compiler itself must already size conveyors wide enough for 0.9m wide product
  assert.equal(
    validateProject(compiled).filter((i) => i.severity === 'error').length,
    0,
    'Compiler should produce 0 validation errors even for wide products'
  );

  // Deliberately break EVERY major error class in the project
  const broken = structuredClone(compiled);
  // 1. Narrow conveyor below product width (CONVEYOR_PRODUCT_FIT_ERROR) & invalid speed
  const conv = broken.layoutObjects.find((o) => o.kind === 'conveyor');
  if (conv) {
    conv.geometry.dimensions.width = 0.4;
    conv.geometry.dimensions.length = 0.3;
    conv.operations.speedMps = 0;
  }
  // 2. Push a machine far outside factory hall bounds
  const m0 = broken.layoutObjects.find((o) => o.kind === 'machine' || o.kind === 'workstation')!;
  const m1 = broken.layoutObjects.find((o) => (o.kind === 'machine' || o.kind === 'workstation') && o.id !== m0.id)!;
  m0.geometry.position.x = broken.factory.lengthM + 12;
  m0.geometry.position.z = broken.factory.widthM + 8;
  // 3. Stack two objects directly on top of each other (overlap)
  m1.geometry.position.x = 6;
  m1.geometry.position.z = 6;
  const rack = broken.layoutObjects.find((o) => o.id !== m0.id && o.id !== m1.id);
  if (rack) {
    rack.geometry.position.x = 6;
    rack.geometry.position.z = 6;
  }
  // 4. Orphaned stage references on product route & entryStageIds
  broken.products[0].routeStageIds.push('non_existent_stage_999');
  broken.products[0].entryStageIds = ['non_existent_stage_999'];
  // 5. Invalid worker shiftId & understaffed stage
  if (broken.workers[0]) {
    broken.workers[0].shiftId = 'shift_does_not_exist';
  }
  broken.stages[0].requiredWorkers = 4;
  broken.stages[0].processingTimeSec = 0;
  broken.stages[0].loadingTimeSec = 0;
  broken.stages[0].unloadingTimeSec = 0;

  const beforeIssues = validateProject(broken);
  assert.ok(beforeIssues.filter((i) => i.severity === 'error').length >= 3, 'Deliberately broken project must have multiple errors');

  const healed = autoFixProjectIssues(broken);
  const afterIssues = validateProject(healed);
  const afterErrors = afterIssues.filter((i) => i.severity === 'error');
  assert.equal(afterErrors.length, 0, `Expected 0 errors after 1-pass autoFixProjectIssues, got: ${JSON.stringify(afterErrors)}`);
});

test('Spaghetti & Milk-Run engine measures exact walking distance, steps, Milk-Run savings, and auto-excludes finish-only welders 5 & 7', () => {
  const prompt =
    'عندي خط لحام لكابينة ميكروويف ٢٨ لتر، بيتكون من ١ تناية واحدة للصاج، ٧ ماكينات لحام جنب بعض بينهم سير أوتوماتيك طوله ٣ متر، و في الآخر مرحلة فينش صنفرة الكبائن، و المنتج النهائي بيترص في عربيات ٤٠ كابينة. قوة إنتاجه ١٠٠٠ كابينة في اليوم في وردية ١٢ ساعة، كل مرحلة فيها صاج جديد ماعدا ماكينة ٥ و ٧ دول تكميل لحام بدون صاج.';
  const bp = parsePromptOfflineToBlueprint(prompt);
  const proj = compileBlueprintToProject(bp);
  reshapeLayoutInPlace(proj, {
    shape: 'u_shape_90',
    legCounts: [2, 4, 2],
    supermarket: { enabled: true, side: 'left', excludeMachineNumbers: [5, 7], excludeFinishOnly: true },
    finishedGoodsLocation: 'center',
  });

  const sim = new DiscreteEventSimulationEngine(proj).runToCompletion();
  const report = computeSpaghettiMilkRunAnalysis(proj, sim, {
    unitsPerTrip: 20,
    stepLengthM: 0.72,
    routing: 'manhattan',
  });

  // Welder 5 & Welder 7 (plus cart loading) should be auto-excluded
  const welder5 = report.stops.find((s) => /welder\s*5|لحام\s*5/i.test(s.stageName));
  const welder7 = report.stops.find((s) => /welder\s*7|لحام\s*7/i.test(s.stageName));
  assert.ok(welder5 && !welder5.included, 'Welder 5 (finish-only) must default to excluded');
  assert.ok(welder7 && !welder7.included, 'Welder 7 (finish-only) must default to excluded');

  assert.ok(report.activeStopCount >= 6, `Expected >= 6 active Milk-Man stops, got ${report.activeStopCount}`);
  assert.ok(report.milkRunLoopDistM > 15, 'Milk-Run loop distance should be realistic (> 15m)');
  assert.ok(report.milkRunStepsPerLoop > 20, 'Milk-Run steps per loop should be > 20');
  assert.ok(report.milkRunTotalStepsShift > 500, 'Shift steps should reflect full-shift trips');
  assert.ok(
    report.milkRunLoopDistM < report.pointToPointCycleDistM,
    'Consolidated Milk-Run loop must be shorter than Point-to-Point round trips'
  );
  assert.ok(report.distanceSavedPct > 15, `Expected Milk-Run savings > 15%, got ${report.distanceSavedPct}%`);
  assert.ok(report.milkRunAnnualKm > 100, 'Annual walking distance should be positive');
  assert.ok(report.milkRunSegments.length === report.activeStopCount + 1, 'Loop must include return leg to Supermarket');
});

test('Offline AI Consultant responds to Arabic Spaghetti/Milk-Man and 3D Factory Walkthrough commands with live actions', async () => {
  const bp = parsePromptOfflineToBlueprint('خط تجميع 4 مراحل 500 وحدة في 8 ساعات');
  const proj = compileBlueprintToProject(bp);

  const spaghettiTurn = await chatWithIndustrialConsultant({
    userMessage: 'اعرض خريطة الاسباجتي واحسب خطوات الميلك مان',
    history: [],
    project: proj,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: true,
  });
  assert.ok(
    spaghettiTurn.actions?.some((a) => a.type === 'toggle_spaghetti_overlay' && a.enabled === true),
    'Should emit toggle_spaghetti_overlay'
  );
  assert.ok(
    spaghettiTurn.actions?.some((a) => a.type === 'navigate' && a.decisionLabTab === 'spaghetti'),
    'Should navigate to Decision Lab spaghetti tab'
  );

  const walkTurn = await chatWithIndustrialConsultant({
    userMessage: 'عاوز أتمشى جوه صالة المصنع 3D',
    history: [],
    project: proj,
    validationIssues: [],
    mode: 'offline_smart',
    isAr: true,
  });
  assert.ok(
    walkTurn.actions?.some((a) => a.type === 'toggle_walk_mode' && a.enabled === true),
    'Should emit toggle_walk_mode'
  );
});




