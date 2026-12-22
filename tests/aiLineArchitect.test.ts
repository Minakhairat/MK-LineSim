import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExecutiveConsultingVerdict,
  generateFactoryFromPrompt,
  parsePromptOfflineToBlueprint,
} from '../src/engineering/aiLineArchitect';
import { compileBlueprintToProject } from '../src/engineering/aiBlueprintCompiler';
import { validateProject } from '../src/simulation/validator';
import { DiscreteEventSimulationEngine } from '../src/simulation/desEngine';

test('AI Line Architect parses Egyptian Arabic microwave welding line with exceptions, 3m conveyors, 40/cart, 12h shift, and 1h copper-bar changeover into a 0-error DES model', async () => {
  const prompt =
    'عندي خط لحام لكابينة ميكروويف ٢٨ لتر، بيتكون من ١ تناية واحدة للصاج، ٧ ماكينات لحام جنب بعض بينهم سير أوتوماتيك بحساس طوله ٣ متر، و في الآخر فيه مرحلة فينش صنفرة الكبائن، و المنتج النهائي بيترص في عربيات بعجل حوالي ٤٠ كابينة في العربية الواحدة و بعد كدا بيروحوا لقسم الدهانات (القسم خارج الدراسة). الخط قوة إنتاجه ١٠٠٠ كابينة في اليوم في وردية ١٢ ساعة بالإضافي، زمن دورة التشغيل ٣٩.٥ ثانية، كل مرحلة فيها صاج جديد ماعدا ماكينة ٥ و ٧ دول تكميل لحام بدون صاج، نسبة الأعطال بسيطة، الهالك 0.5%، ولما بغير من موديل للتاني بحتاج ساعة علشان أغير جميع البارات النحاس الأحمر في ماكينات اللحام.';

  const out = await generateFactoryFromPrompt({ prompt, mode: 'offline_smart' });
  const { blueprint, project } = out;

  // 1. Verify parsed engineering specs
  assert.equal(blueprint.targetDailyUnits, 1000);
  assert.equal(blueprint.shiftDurationHours, 12);
  assert.equal(blueprint.totalLineScrapPct, 0.5);
  assert.equal(blueprint.dispatchCartCapacity, 40);
  assert.equal(blueprint.totalModelChangeoverMin, 60);
  assert.equal(blueprint.stations.length, 10); // 1 press + 7 welders + 1 finishing + 1 cart loading (painting excluded!)

  // 2. Verify sheet racks ONLY at press + welders 1,2,3,4,6 (omitted at finish-welders 5 & 7)
  const racks = project.layoutObjects.filter((o) => o.kind === 'storage');
  assert.equal(racks.length, 6, `Expected 6 sheet racks (press + 5 sheet welders), got ${racks.length}`);
  assert.equal(project.layoutObjects.some((o) => o.id === 'rack_stg_6'), false, 'Welder 5 (stg_6) must NOT have a sheet rack');
  assert.equal(project.layoutObjects.some((o) => o.id === 'rack_stg_8'), false, 'Welder 7 (stg_8) must NOT have a sheet rack');

  // 3. Verify 6x 3.0m sensor conveyors between the 7 welders + 2 wheeled dispatch carts
  const sensor3m = project.layoutObjects.filter(
    (o) => o.kind === 'conveyor' && Math.abs(o.geometry.dimensions.length - 3.0) < 0.05
  );
  assert.equal(sensor3m.length, 6);
  const carts = project.layoutObjects.filter((o) => o.kind === 'vehicle');
  assert.equal(carts.length, 2);

  // 4. Verify 1-hour red copper bar changeover matrix across all 7 welding machines
  const coEntries = project.simulationConfig.changeoverMatrix || [];
  assert.equal(coEntries.length, 14); // 7 welders * (A->B and B->A)
  const oneWayTotalSec = coEntries
    .filter((e) => e.fromProductId === 'prod_model_a')
    .reduce((sum, e) => sum + e.changeoverTimeSec, 0);
  assert.ok(Math.abs(oneWayTotalSec - 3600) <= 10, `Expected ~3600s total changeover, got ${oneWayTotalSec}s`);

  // 5. Verify ZERO validation errors and ZERO warnings
  const issues = validateProject(project);
  assert.equal(issues.filter((i) => i.severity === 'error').length, 0);
  assert.equal(issues.filter((i) => i.severity === 'warning').length, 0);

  // 6. Verify real DES execution produces realistic throughput and consulting verdicts
  const res = new DiscreteEventSimulationEngine(project).runToCompletion();
  assert.ok(res.kpis.goodUnits >= 780 && res.kpis.goodUnits <= 960, `Unexpected goodUnits=${res.kpis.goodUnits}`);
  assert.ok((res.kpis.totalChangeoverTimeSec ?? 0) >= 3500);
  const verdictAr = buildExecutiveConsultingVerdict(blueprint, res, true);
  const verdictEn = buildExecutiveConsultingVerdict(blueprint, res, false);
  assert.ok(verdictAr.includes('SMED'));
  assert.ok(verdictEn.includes('SMED'));
});

test('AI Line Architect compiles an English CNC + QC + Palletizing line with 0 validation issues and runs DES cleanly', () => {
  const prompt =
    'CNC machining line with 4 CNC machines connected by 2m conveyors, 1 quality inspection station, and 20 units per pallet dispatch. 8h shift targeting 300 units/day, 80s cycle time, low breakdowns, 0.8% scrap.';
  const bp = parsePromptOfflineToBlueprint(prompt);
  const proj = compileBlueprintToProject(bp);

  assert.equal(bp.stations.length, 6); // 4 CNC + 1 QC + 1 Cart/Pallet Loading
  assert.equal(proj.simulationConfig.durationSec, 28800);
  assert.equal(proj.simulationConfig.arrivalIntervalSec, 80);

  const issues = validateProject(proj);
  assert.equal(issues.filter((i) => i.severity === 'error').length, 0);
  assert.equal(issues.filter((i) => i.severity === 'warning').length, 0);

  const res = new DiscreteEventSimulationEngine(proj).runToCompletion();
  assert.ok(res.kpis.goodUnits >= 240, `Expected >=240 good units, got ${res.kpis.goodUnits}`);
});
