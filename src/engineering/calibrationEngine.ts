import { PlantCalibrationRecord, ProjectData, SimulationResult } from '../types/project';
import { computeEmpiricalStats } from '../simulation/failureModels';
import { runMonteCarloReplications } from './monteCarloEngine';

export type CalibrationVerdict =
  | 'certified_decision_grade'
  | 'scenario_acceptable'
  | 'requires_recalibration';

export interface CalibrationMetricAudit {
  metricKey: 'goodUnits' | 'scrapUnits' | 'oeePct' | 'leadTimeMin';
  labelEn: string;
  labelAr: string;
  unit: string;
  plantMean: number;
  plantStdDev: number;
  plantSampleCount: number;
  modelMean: number;
  modelStdDev: number;
  biasAbs: number;
  biasPct: number;
  mapePct: number;
  welchTStat: number;
  welchDf: number;
  twoTailedPValue: number;
  statisticallyConsistent: boolean; // p >= 0.05 or |biasPct| <= 3%
}

export interface PlantCalibrationReport {
  ranAt: string;
  plantShiftCount: number;
  modelReplicationCount: number;
  throughputAudit: CalibrationMetricAudit;
  secondaryAudits: CalibrationMetricAudit[];
  theilInequalityU: number;
  varianceRatio: number; // modelStdDev / plantStdDev
  verdict: CalibrationVerdict;
  verdictTitleEn: string;
  verdictTitleAr: string;
  calibrationActionsEn: string[];
  calibrationActionsAr: string[];
}

/**
 * Complementary error function approximation (Abramowitz & Stegun 7.1.26, max err < 1.5e-7)
 * used for accurate two-tailed Student-t / normal p-values.
 */
function erfcApprox(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const ans =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t *
                                  (1.48851587 +
                                    t * (-0.82215223 + t * 0.17087277))))))))
    );
  return x >= 0 ? ans : 2 - ans;
}

/**
 * Two-tailed p-value for Student's t distribution via exact small-df / Wallace-Cornish-Fisher normal mapping.
 */
function studentTTwoTailedPValue(tStat: number, df: number): number {
  const t = Math.abs(tStat);
  if (!Number.isFinite(t)) return 0;
  if (t <= 1e-9) return 1;
  const v = Math.max(1, df);
  if (v === 1) {
    // Cauchy distribution exact CDF
    return Math.max(0, Math.min(1, 1 - (2 / Math.PI) * Math.atan(t)));
  }
  if (v === 2) {
    return Math.max(0, Math.min(1, 1 - t / Math.sqrt(2 + t * t)));
  }
  // Hill / Wallace transformation from t_v to standard normal z (accurate to < 0.002 for v >= 3)
  const z =
    ((v - 0.5) / Math.sqrt(v)) *
    Math.sqrt(Math.log(1 + (t * t) / v)) *
    (1 + 1 / (4 * v));
  return Math.max(0, Math.min(1, erfcApprox(z / Math.SQRT2)));
}

function buildMetricAudit(params: {
  metricKey: CalibrationMetricAudit['metricKey'];
  labelEn: string;
  labelAr: string;
  unit: string;
  plantValues: number[];
  modelValues: number[];
}): CalibrationMetricAudit {
  const pStats = computeEmpiricalStats(params.plantValues);
  const mStats = computeEmpiricalStats(params.modelValues);
  const biasAbs = mStats.mean - pStats.mean;
  const biasPct = Math.abs(pStats.mean) > 1e-6 ? (biasAbs / pStats.mean) * 100 : 0;

  const mapePct =
    pStats.n > 0
      ? (params.plantValues.reduce((sum, pv) => {
          if (Math.abs(pv) <= 1e-6) return sum;
          return sum + Math.abs((mStats.mean - pv) / pv);
        }, 0) /
          pStats.n) *
        100
      : 0;

  const v1 = pStats.n > 1 ? (pStats.stdDev * pStats.stdDev) / pStats.n : 0;
  const v2 = mStats.n > 1 ? (mStats.stdDev * mStats.stdDev) / mStats.n : 0;
  const seDiff = Math.sqrt(v1 + v2);

  let welchTStat = 0;
  let welchDf = Math.max(1, pStats.n + mStats.n - 2);
  let twoTailedPValue = 1;

  if (seDiff > 1e-9) {
    welchTStat = biasAbs / seDiff;
    const denomDf =
      (pStats.n > 1 ? (v1 * v1) / (pStats.n - 1) : 0) +
      (mStats.n > 1 ? (v2 * v2) / (mStats.n - 1) : 0);
    welchDf = denomDf > 1e-12 ? ((v1 + v2) * (v1 + v2)) / denomDf : welchDf;
    twoTailedPValue = studentTTwoTailedPValue(welchTStat, welchDf);
  } else {
    welchTStat = Math.abs(biasAbs) <= 1e-6 ? 0 : Math.sign(biasAbs) * 99;
    twoTailedPValue = Math.abs(biasAbs) <= 1e-6 ? 1 : 0;
  }

  return {
    metricKey: params.metricKey,
    labelEn: params.labelEn,
    labelAr: params.labelAr,
    unit: params.unit,
    plantMean: pStats.mean,
    plantStdDev: pStats.stdDev,
    plantSampleCount: pStats.n,
    modelMean: mStats.mean,
    modelStdDev: mStats.stdDev,
    biasAbs,
    biasPct,
    mapePct,
    welchTStat,
    welchDf,
    twoTailedPValue,
    statisticallyConsistent: twoTailedPValue >= 0.05 || Math.abs(biasPct) <= 3.0,
  };
}

/**
 * Parses pasted shift-by-shift plant CSV or TSV logs into structured PlantCalibrationRecord rows.
 * Expected columns: ShiftLabel, ActualGoodUnits[, ActualScrapUnits, ActualDowntimeMin, ActualOeePct, ActualLeadTimeMin]
 */
export function parsePlantCalibrationCsv(rawText: string): PlantCalibrationRecord[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const out: PlantCalibrationRecord[] = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(/[,\t;]+/).map((p) => p.trim());
    if (parts.length < 2) continue;
    const good = Number(parts[1]);
    // Skip header row automatically
    if (!Number.isFinite(good)) continue;
    const scrap = parts[2] !== undefined && parts[2] !== '' ? Number(parts[2]) : undefined;
    const downMin = parts[3] !== undefined && parts[3] !== '' ? Number(parts[3]) : undefined;
    const oee = parts[4] !== undefined && parts[4] !== '' ? Number(parts[4]) : undefined;
    const leadMin = parts[5] !== undefined && parts[5] !== '' ? Number(parts[5]) : undefined;

    out.push({
      id: `cal_row_${i + 1}`,
      shiftLabel: parts[0] || `Shift ${out.length + 1}`,
      actualGoodUnits: Math.max(0, good),
      ...(scrap !== undefined && Number.isFinite(scrap) ? { actualScrapUnits: Math.max(0, scrap) } : {}),
      ...(downMin !== undefined && Number.isFinite(downMin) ? { actualDowntimeMin: Math.max(0, downMin) } : {}),
      ...(oee !== undefined && Number.isFinite(oee) ? { actualOeePct: Math.max(0, Math.min(100, oee)) } : {}),
      ...(leadMin !== undefined && Number.isFinite(leadMin) ? { actualLeadTimeMin: Math.max(0, leadMin) } : {}),
    });
  }
  return out;
}

/**
 * Generates a realistic 7-shift synthetic plant log anchored around a baseline simulation result
 * so engineers can inspect the calibration workflow before pasting their own MES/ERP logs.
 */
export function createExamplePlantCalibrationLog(result: SimulationResult): PlantCalibrationRecord[] {
  const g = Math.max(10, result.kpis.goodUnits || 400);
  const sc = Math.max(0, result.kpis.defectiveUnits || 12);
  const oee = Math.max(10, result.kpis.oeePct ?? 80);
  const leadMin = Math.max(1, (result.kpis.avgLeadTimeSec || 600) / 60);
  const offsets = [-0.03, 0.015, -0.01, 0.025, -0.02, 0.01, -0.005];
  return offsets.map((d, idx) => ({
    id: `cal_demo_${idx + 1}`,
    shiftLabel: `Plant Shift D${idx + 1}`,
    actualGoodUnits: Math.round(g * (1 + d)),
    actualScrapUnits: Math.max(0, Math.round(sc * (1 - d * 2))),
    actualOeePct: Number(Math.min(100, Math.max(0, oee * (1 + d))).toFixed(1)),
    actualLeadTimeMin: Number((leadMin * (1 - d * 1.5)).toFixed(1)),
  }));
}

/**
 * Runs formal statistical V&V calibration comparing real historical plant shift records
 * against N Monte Carlo replications of the active digital twin model.
 */
export function runPlantCalibrationAudit(
  project: ProjectData,
  plantRecords: PlantCalibrationRecord[],
  replications = 12
): PlantCalibrationReport {
  const validRecords = plantRecords.filter(
    (r) => Number.isFinite(r.actualGoodUnits) && r.actualGoodUnits >= 0
  );
  if (validRecords.length === 0) {
    throw new Error('At least 1 valid historical plant shift record is required for calibration.');
  }

  const mc = runMonteCarloReplications(project, {
    replications: Math.max(5, Math.min(50, Math.round(replications))),
  });

  const plantGood = validRecords.map((r) => r.actualGoodUnits);
  const modelGood = mc.samples.map((s) => s.goodUnits);
  const throughputAudit = buildMetricAudit({
    metricKey: 'goodUnits',
    labelEn: 'Shift Good Output',
    labelAr: 'الإنتاج السليم للوردية',
    unit: 'units',
    plantValues: plantGood,
    modelValues: modelGood,
  });

  const secondaryAudits: CalibrationMetricAudit[] = [];

  const plantScrap = validRecords
    .map((r) => r.actualScrapUnits)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (plantScrap.length >= 2) {
    secondaryAudits.push(
      buildMetricAudit({
        metricKey: 'scrapUnits',
        labelEn: 'Scrapped Units',
        labelAr: 'الوحدات الهالكة',
        unit: 'units',
        plantValues: plantScrap,
        modelValues: mc.samples.map((s) => s.defectiveUnits),
      })
    );
  }

  const plantOee = validRecords
    .map((r) => r.actualOeePct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (plantOee.length >= 2) {
    secondaryAudits.push(
      buildMetricAudit({
        metricKey: 'oeePct',
        labelEn: 'Line OEE',
        labelAr: 'كفاءة المعدات OEE',
        unit: '%',
        plantValues: plantOee,
        modelValues: mc.samples.map((s) => s.oeePct),
      })
    );
  }

  const plantLead = validRecords
    .map((r) => r.actualLeadTimeMin)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (plantLead.length >= 2) {
    secondaryAudits.push(
      buildMetricAudit({
        metricKey: 'leadTimeMin',
        labelEn: 'Average Lead Time',
        labelAr: 'متوسط زمن التسليم',
        unit: 'min',
        plantValues: plantLead,
        modelValues: mc.samples.map((s) => s.avgLeadTimeSec / 60),
      })
    );
  }

  // Theil's Inequality Coefficient U on shift throughput (0 = exact fit)
  const rmse = Math.sqrt(
    plantGood.reduce((s, pv) => s + Math.pow(throughputAudit.modelMean - pv, 2), 0) /
      plantGood.length
  );
  const rmsPlant = Math.sqrt(plantGood.reduce((s, pv) => s + pv * pv, 0) / plantGood.length);
  const rmsModel = Math.abs(throughputAudit.modelMean);
  const theilInequalityU = rmsPlant + rmsModel > 1e-6 ? rmse / (rmsPlant + rmsModel) : 0;

  const varianceRatio =
    throughputAudit.plantStdDev > 1e-6
      ? throughputAudit.modelStdDev / throughputAudit.plantStdDev
      : throughputAudit.modelStdDev <= 1e-6
      ? 1
      : 2;

  const absBias = Math.abs(throughputAudit.biasPct);
  let verdict: CalibrationVerdict;
  let verdictTitleEn: string;
  let verdictTitleAr: string;

  if (
    validRecords.length >= 5 &&
    absBias <= 5.0 &&
    throughputAudit.mapePct <= 7.0 &&
    throughputAudit.statisticallyConsistent
  ) {
    verdict = 'certified_decision_grade';
    verdictTitleEn = 'CERTIFIED DECISION-GRADE DIGITAL TWIN (V&V Passed)';
    verdictTitleAr = 'نموذج رقمي معتمد للقرارات الهندسية المصيرية (اجتاز التحقق الإحصائي V&V)';
  } else if (validRecords.length >= 3 && absBias <= 10.0 && throughputAudit.mapePct <= 12.0) {
    verdict = 'scenario_acceptable';
    verdictTitleEn = 'ACCEPTABLE FOR SCENARIO COMPARISON (Minor Calibration Recommended)';
    verdictTitleAr = 'مقبول لمقارنة السيناريوهات (يُوصى بمعايرة دقيقة لرفع التطابق)';
  } else {
    verdict = 'requires_recalibration';
    verdictTitleEn = 'REQUIRES RECALIBRATION BEFORE CAPEX / SLA COMMITMENTS';
    verdictTitleAr = 'يتطلب إعادة معايرة قبل اتخاذ قرارات استثمارية أو التزامات تعاقدية';
  }

  const calibrationActionsEn: string[] = [];
  const calibrationActionsAr: string[] = [];

  if (validRecords.length < 5) {
    calibrationActionsEn.push(
      `Collect at least 5 real plant shifts (currently ${validRecords.length}) to achieve statistical certification power.`
    );
    calibrationActionsAr.push(
      `أدخل بيانات 5 ورديات فعلية على الأقل من أرض المصنع (الحالي ${validRecords.length}) لتحقيق القوة الإحصائية للاعتماد.`
    );
  }
  if (throughputAudit.biasPct > 5) {
    calibrationActionsEn.push(
      `Model over-predicts real plant output by +${throughputAudit.biasPct.toFixed(1)}%. Check bottleneck cycle time, enable breakdowns/MTTR, set Process CV (10–20%), or add SKU changeover times.`
    );
    calibrationActionsAr.push(
      `النموذج يتوقع إنتاجاً أعلى من المصنع الفعلي بنسبة +${throughputAudit.biasPct.toFixed(1)}%. راجع زمن دورة الاختناق، أو فعّل الأعطال، أو أضف تباين الدورات (CV 10–20%) وأزمنة تغيير المنتجات.`
    );
  } else if (throughputAudit.biasPct < -5) {
    calibrationActionsEn.push(
      `Model under-predicts real plant output by ${throughputAudit.biasPct.toFixed(1)}%. Verify machine parallel capacity, worker efficiency factor, or overly conservative MTBF/buffer settings.`
    );
    calibrationActionsAr.push(
      `النموذج يتوقع إنتاجاً أقل من المصنع الفعلي بنسبة ${throughputAudit.biasPct.toFixed(1)}%. تحقق من سعة الماكينات المتوازية، كفاءة العمال، أو افتراضات الأعطال والمخازن.`
    );
  }
  if (throughputAudit.plantStdDev > 1 && varianceRatio < 0.4) {
    calibrationActionsEn.push(
      `Model volatility is much lower than actual plant variance (ratio ${varianceRatio.toFixed(2)}). Enable stochastic Process CV or breakdowns so P10/SLA risk bands reflect true shop-floor spread.`
    );
    calibrationActionsAr.push(
      `تذبذب النموذج أقل كثيراً من تذبذب المصنع الحقيقي (النسبة ${varianceRatio.toFixed(2)}). فعّل معامل التباين العشوائي CV أو الأعطال لتعكس حدود P10 وSLA تقلبات أرض المصنع.`
    );
  }
  if (calibrationActionsEn.length === 0) {
    calibrationActionsEn.push(
      `Model mean (${throughputAudit.modelMean.toFixed(1)}) matches historical plant mean (${throughputAudit.plantMean.toFixed(1)}) within ${absBias.toFixed(2)}% bias (Welch p=${throughputAudit.twoTailedPValue.toFixed(3)}, Theil U=${theilInequalityU.toFixed(4)}). Ready for executive CAPEX & staffing decisions.`
    );
    calibrationActionsAr.push(
      `متوسط النموذج (${throughputAudit.modelMean.toFixed(1)}) يطابق متوسط المصنع الحقيقي (${throughputAudit.plantMean.toFixed(1)}) بانحياز ${absBias.toFixed(2)}% فقط (اختبار Welch p=${throughputAudit.twoTailedPValue.toFixed(3)}، معامل Theil U=${theilInequalityU.toFixed(4)}). النموذج مؤهل لاتخاذ القرارات الاستشارية.`
    );
  }

  return {
    ranAt: new Date().toISOString(),
    plantShiftCount: validRecords.length,
    modelReplicationCount: mc.replications,
    throughputAudit,
    secondaryAudits,
    theilInequalityU,
    varianceRatio,
    verdict,
    verdictTitleEn,
    verdictTitleAr,
    calibrationActionsEn,
    calibrationActionsAr,
  };
}
