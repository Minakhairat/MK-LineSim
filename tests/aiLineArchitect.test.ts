import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExecutiveConsultingVerdict,
  chatWithIndustrialConsultant,
  generateFactoryFromPrompt,
  parsePromptOfflineToBlueprint,
  rankGeminiModels,
} from '../src/engineering/aiLineArchitect';
import { compileBlueprintToProject } from '../src/engineering/aiBlueprintCompiler';
import { validateProject } from '../src/simulation/validator';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';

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

