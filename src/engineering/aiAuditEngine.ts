import { ProjectData, SimulationResult } from '../types/project';
import { validateProject } from '../simulation/validator';
import { computeYamazumiBalance } from './lineBalancingEngine';

export interface EngineeringAuditFinding {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  code: string;
  titleAr: string;
  titleEn: string;
  detailAr: string;
  detailEn: string;
  suggestedFixAr?: string;
  suggestedFixEn?: string;
}

export interface EngineeringAuditReport {
  checkedAt: string;
  passed: boolean;
  criticalCount: number;
  warningCount: number;
  findings: EngineeringAuditFinding[];
  summaryAr: string;
  summaryEn: string;
}

/**
 * Independent Mathematical, Physics, and Layout Integrity Auditor.
 * Checks MK LineSim's model inputs, geometry, and simulation outputs for
 * calculation anomalies, physics violations, material conservation errors,
 * deadlocks, and unrealistic engineering assumptions so the user is alerted immediately.
 */
export function auditProjectAndSimulationIntegrity(
  project: ProjectData,
  result?: SimulationResult | null
): EngineeringAuditReport {
  const findings: EngineeringAuditFinding[] = [];
  const sim = result ?? project.lastSimulationResult ?? null;

  // 1. Structural & Geometric Validation (bounds, collisions, missing assignments)
  const valIssues = validateProject(project);
  const valErrors = valIssues.filter((i) => i.severity === 'error');
  const valWarnings = valIssues.filter((i) => i.severity === 'warning');

  if (valErrors.length > 0) {
    const sample = valErrors.slice(0, 3).map((e) => e.messageAr || e.message).join(' | ');
    findings.push({
      id: 'audit_val_errors',
      severity: 'critical',
      code: 'LAYOUT_VALIDATION_ERRORS',
      titleAr: `يوجد ${valErrors.length} أخطاء هندسية في النموذج`,
      titleEn: `${valErrors.length} structural validation error(s) detected`,
      detailAr: sample,
      detailEn: valErrors.slice(0, 3).map((e) => e.message).join(' | '),
      suggestedFixAr: 'اطلب مني "صلّح أخطاء التخطيط تلقائياً" أو أعد ضبط الأبعاد.',
      suggestedFixEn: 'Ask me to "auto-fix layout issues" or resize the factory bounds.',
    });
  }

  if (valWarnings.length > 0) {
    const isCapacityOrOpsWarning = (w: { code?: string; targetType?: string }) =>
      w.targetType === 'shift' ||
      w.targetType === 'worker' ||
      w.targetType === 'product' ||
      /DEMAND|CAPACITY|SHIFT|WORKER|CHANGEOVER|BATCH|REWORK|WARMUP|MAINT/i.test(w.code || '');
    const capacityWarnings = valWarnings.filter(isCapacityOrOpsWarning);
    const geometryWarnings = valWarnings.filter((w) => !isCapacityOrOpsWarning(w));

    if (capacityWarnings.length > 0) {
      const sampleAr = capacityWarnings.slice(0, 3).map((w) => w.messageAr || w.message).join(' | ');
      findings.push({
        id: 'audit_capacity_warnings',
        severity: 'warning',
        code: 'CAPACITY_AND_SCHEDULE_WARNINGS',
        titleAr: `يوجد ${capacityWarnings.length} تنبيهات طاقة وجدولة تشغيل`,
        titleEn: `${capacityWarnings.length} capacity & schedule warning(s)`,
        detailAr: sampleAr,
        detailEn: capacityWarnings.slice(0, 3).map((w) => `[${w.code}] ${w.message}`).join(' | '),
        suggestedFixAr: 'راجع هدف الإنتاج أو فاصل الوصول أو طاقة الاختناق والعمالة في إعدادات المحاكاة.',
        suggestedFixEn: 'Review planned demand, arrival interval, bottleneck capacity, or staffing in Simulation settings.',
      });
    }

    if (geometryWarnings.length > 0) {
      const sampleAr = geometryWarnings.slice(0, 2).map((w) => w.messageAr || w.message).join(' | ');
      findings.push({
        id: 'audit_val_warnings',
        severity: 'warning',
        code: 'LAYOUT_VALIDATION_WARNINGS',
        titleAr: `يوجد ${geometryWarnings.length} تنبيهات هندسية (تداخل مساحات أو ارتفاع)`,
        titleEn: `${geometryWarnings.length} layout geometry warning(s) (overlap/clearance)`,
        detailAr: sampleAr,
        detailEn: geometryWarnings.slice(0, 2).map((w) => w.message).join(' | '),
        suggestedFixAr: 'اطلب مني إعادة ترتيب الخط أو توسيع المسافات البينية.',
        suggestedFixEn: 'Ask me to reshape the line or increase inter-station spacing.',
      });
    }
  }

  // 2. Unrealistic Engineering Inputs Audit
  const zeroCycleStages = project.stages.filter(
    (s) =>
      s.batchMode !== 'collect_batch' &&
      (s.processingTimeSec || 0) + (s.loadingTimeSec || 0) + (s.unloadingTimeSec || 0) <= 0.05
  );
  if (zeroCycleStages.length > 0) {
    findings.push({
      id: 'audit_zero_cycle',
      severity: 'critical',
      code: 'ZERO_CYCLE_STAGE',
      titleAr: `مراحل بزمن دورة = 0 ثانية (${zeroCycleStages.length} مرحلة)`,
      titleEn: `${zeroCycleStages.length} stage(s) have ~0s cycle time`,
      detailAr: `المراحل: ${zeroCycleStages.map((s) => s.name).slice(0, 3).join('، ')} — هذا يفسد حساب OEE والقدرة الإنتاجية.`,
      detailEn: `Stages: ${zeroCycleStages.map((s) => s.name).slice(0, 3).join(', ')} — distorts OEE and capacity math.`,
      suggestedFixAr: 'عدّل زمن دورة المراحل الصفرية بقيمة تشغيلية حقيقية.',
      suggestedFixEn: 'Set realistic processing times for these stages.',
    });
  }

  const extremeScrapStages = project.stages.filter((s) => (s.scrapRate || 0) > 0.25);
  if (extremeScrapStages.length > 0) {
    findings.push({
      id: 'audit_extreme_scrap',
      severity: 'warning',
      code: 'EXTREME_SCRAP_RATE',
      titleAr: `نسبة هالك مرتفعة جداً (> 25%) في ${extremeScrapStages.length} مرحلة`,
      titleEn: `Unusually high scrap rate (> 25%) on ${extremeScrapStages.length} stage(s)`,
      detailAr: `${extremeScrapStages[0].name}: ${((extremeScrapStages[0].scrapRate || 0) * 100).toFixed(1)}% (تأكد أنك أدخلت النسبة ككسر مثل 0.005 وليس 0.5 لـ 0.5%).`,
      detailEn: `${extremeScrapStages[0].name}: ${((extremeScrapStages[0].scrapRate || 0) * 100).toFixed(1)}% — verify decimal vs percentage entry.`,
    });
  }

  const badSpeedConveyors = project.layoutObjects.filter(
    (o) => o.kind === 'conveyor' && ((o.operations.speedMps || 0) > 3.0 || (o.operations.speedMps || 0) < 0.01)
  );
  if (badSpeedConveyors.length > 0) {
    findings.push({
      id: 'audit_conveyor_speed',
      severity: 'warning',
      code: 'UNREALISTIC_CONVEYOR_SPEED',
      titleAr: `سرعة سير غير واقعية في ${badSpeedConveyors.length} سير`,
      titleEn: `Unrealistic conveyor speed on ${badSpeedConveyors.length} belt(s)`,
      detailAr: `"${badSpeedConveyors[0].name}" سرعته ${badSpeedConveyors[0].operations.speedMps} م/ث (النطاق الصناعي المعتاد 0.05 – 1.5 م/ث).`,
      detailEn: `"${badSpeedConveyors[0].name}" speed is ${badSpeedConveyors[0].operations.speedMps} m/s (typical industrial range 0.05–1.5 m/s).`,
    });
  }

  const unstaffedStages = project.stages.filter((st) => {
    if ((st.requiredWorkers || 0) <= 0) return false;
    const assigned = project.workers.filter((w) => w.assignedStageIds.includes(st.id)).length;
    return assigned < st.requiredWorkers;
  });
  if (unstaffedStages.length > 0) {
    findings.push({
      id: 'audit_unstaffed',
      severity: 'critical',
      code: 'INSUFFICIENT_ASSIGNED_WORKERS',
      titleAr: `${unstaffedStages.length} مرحلة لا تملك عمال كافيين لتشغيلها`,
      titleEn: `${unstaffedStages.length} stage(s) lack enough assigned workers`,
      detailAr: `مثل "${unstaffedStages[0].name}" — سيؤدي ذلك لتوقف الخط تماماً (Deadlock / Zero Output).`,
      detailEn: `e.g. "${unstaffedStages[0].name}" — stage will stall completely with zero output.`,
      suggestedFixAr: 'اطلب مني إضافة عمال للمرحلة أو تفعيل الإصلاح التلقائي.',
      suggestedFixEn: 'Ask me to add operators to the stage or run auto-fix.',
    });
  }

  // 2b. Physical Buildability & Material Transfer Audit (Item #5)
  const objById = new Map(project.layoutObjects.map((o) => [o.id, o]));
  const conveyorCount = project.layoutObjects.filter((o) => o.kind === 'conveyor' && o.rendering.visible).length;
  const unlinkedGaps: Array<{ from: string; to: string; distM: number }> = [];
  for (const st of project.stages) {
    const aObj = st.assignedObjectIds.map((id) => objById.get(id)).find(Boolean);
    if (!aObj) continue;
    for (const succId of st.successorIds || []) {
      const succStage = project.stages.find((s) => s.id === succId);
      const bObj = succStage?.assignedObjectIds.map((id) => objById.get(id)).find(Boolean);
      if (!succStage || !bObj) continue;
      // Check if a conveyor bridges them
      const bridgedByConveyor = (aObj.connectedToIds || []).some((cid) => objById.get(cid)?.kind === 'conveyor');
      if (bridgedByConveyor) continue;
      const dist = Math.hypot(
        bObj.geometry.position.x - aObj.geometry.position.x,
        bObj.geometry.position.z - aObj.geometry.position.z
      );
      if (dist > 8.0) {
        unlinkedGaps.push({ from: st.name, to: succStage.name, distM: dist });
      }
    }
  }
  if (unlinkedGaps.length > 0 && conveyorCount === 0 && project.stages.length >= 2) {
    const worst = unlinkedGaps.sort((a, b) => b.distM - a.distM)[0];
    findings.push({
      id: 'audit_unbuildable_transfer',
      severity: 'warning',
      code: 'UNCONNECTED_PHYSICAL_TRANSFER',
      titleAr: `مسافة نقل طويلة بدون سير ناقل (${unlinkedGaps.length} وصلات بدون مناولة مادية)`,
      titleEn: `${unlinkedGaps.length} long inter-stage gap(s) with no conveyor or transfer equipment`,
      detailAr: `المسافة بين "${worst.from}" و"${worst.to}" هي ${worst.distM.toFixed(1)} متر بدون سير ناقل أو معدة نقل — النموذج لا يمثّل مناولة مادية قابلة للبناء.`,
      detailEn: `Gap between "${worst.from}" and "${worst.to}" is ${worst.distM.toFixed(1)}m with 0 conveyors — connection is not physically buildable without conveyors or carts.`,
      suggestedFixAr: 'أضف سيور نقل بين المراحل أو استخدم "إعادة تشكيل الخط" لربط السيور تلقائياً.',
      suggestedFixEn: 'Add conveyors between stages or reshape the line to insert connecting belts.',
    });
  }

  // Flag CAD imports that had inferred scale or severe entity drops so they never pass as "100% verified"
  const cadImportNotes = (project.importNotes || []).filter(
    (n) => typeof n === 'string' && (n.startsWith('CAD_UNIT_INFERRED:') || n.startsWith('CAD_ITEMS_DROPPED:'))
  );
  if (cadImportNotes.length > 0) {
    const hasDropped = cadImportNotes.some((n) => n.startsWith('CAD_ITEMS_DROPPED:'));
    const detail = cadImportNotes.map((n) => n.replace(/^CAD_(?:UNIT_INFERRED|ITEMS_DROPPED):\s*/, '')).join(' | ');
    findings.push({
      id: 'audit_cad_import_caveats',
      severity: hasDropped ? 'critical' : 'warning',
      code: hasDropped ? 'CAD_ITEMS_DROPPED' : 'CAD_UNIT_INFERRED',
      titleAr: hasDropped
        ? 'تم إسقاط عناصر أثناء استيراد ملف CAD — راجع المقياس والوحدة'
        : 'تم تقدير وحدة الرسم تلقائياً بدون ترويسة وحدات',
      titleEn: hasDropped
        ? 'CAD elements were dropped on import — verify scale and drawing units'
        : 'CAD drawing units were inferred automatically (no unit header)',
      detailAr: detail,
      detailEn: detail,
    });
  }

  if (
    project.stages.length <= 1 &&
    /imported from (?:dxf|dwg|pdf|svg)/i.test(project.description || '')
  ) {
    findings.push({
      id: 'audit_single_stage_cad',
      severity: 'critical',
      code: 'INCOMPLETE_CAD_IMPORT',
      titleAr: 'استيراد غير مكتمل: تم وضع مرحلة/ماكينة واحدة فقط من المخطط',
      titleEn: 'Incomplete CAD import: only 1 machine/stage was placed from the drawing',
      detailAr:
        'تحقق من وحدة القياس (متر / سم / مم) أو تأكد أن الرسم يحتوي على كتل/مضلعات فعلية في Model Space.',
      detailEn:
        'Verify drawing units (m / cm / mm) or check that Model Space contains valid machine blocks/polylines.',
    });
  }

  // Compute theoretical bottleneck cycle & ceiling
  const yam = computeYamazumiBalance(project, sim || undefined);
  const bnCycleSec = yam.bottleneckCycleSec;
  const theoreticalLineThroughputPerHour = bnCycleSec > 0.05 ? 3600 / bnCycleSec : 0;
  const arrivalSec = project.simulationConfig.arrivalIntervalSec;
  if (bnCycleSec > 1 && arrivalSec > 0 && arrivalSec < bnCycleSec * 0.78) {
    findings.push({
      id: 'audit_overfeeding',
      severity: 'warning',
      code: 'OVERFEEDING_ARRIVAL_RATE',
      titleAr: 'معدل تغذية الخط أسرع من نقطة الخنق (تراكم WIP مضمون)',
      titleEn: 'Line arrival rate exceeds bottleneck capacity (WIP buildup)',
      detailAr: `فاصل الدخول ${arrivalSec.toFixed(1)}ث بينما دورة الخنق ${bnCycleSec.toFixed(1)}ث — هذا يدفع وحدات أكثر من طاقة الخط ويسبب ازدحاماً.`,
      detailEn: `Arrival interval (${arrivalSec.toFixed(1)}s) is much faster than bottleneck cycle (${bnCycleSec.toFixed(1)}s), inflating WIP and lead time.`,
      suggestedFixAr: `اضبط فاصل التغذية قريباً من ${(bnCycleSec * 0.98).toFixed(1)} ثانية (CONWIP / Takt Pacing).`,
      suggestedFixEn: `Pace arrivals near ${(bnCycleSec * 0.98).toFixed(1)}s to prevent excessive WIP accumulation.`,
    });
  }

  // 3. Simulation Calculation & Physics Verification (when simulation result is available)
  if (sim) {
    const k = sim.kpis;

    // 3a. Stall / Deadlock / Zero-Output Detection
    if ((sim.stallWarnings && sim.stallWarnings.length > 0) || (k.goodUnits === 0 && project.stages.length > 0)) {
      findings.push({
        id: 'audit_stall_zero',
        severity: 'critical',
        code: 'SIMULATION_STALL_OR_ZERO_OUTPUT',
        titleAr: 'توقف أو اختناق كامل في المحاكاة (إنتاج سليم = 0 أو تحذير تعليق)',
        titleEn: 'Simulation stall / deadlock or zero good output detected',
        detailAr:
          sim.stallWarnings && sim.stallWarnings.length > 0
            ? sim.stallWarnings.slice(0, 2).join(' | ')
            : 'المحاكاة انتهت بإنتاج 0 وحدة سليمة رغم وجود مراحل نشطة — راجع توصيل السيور والعمال والورديات.',
        detailEn:
          sim.stallWarnings && sim.stallWarnings.length > 0
            ? sim.stallWarnings.slice(0, 2).join(' | ')
            : 'Simulation completed with 0 good units — inspect conveyor wiring, worker assignments, and shift calendar.',
        suggestedFixAr: 'اطلب مني "صلّح أخطاء التخطيط والتوصيل تلقائياً".',
        suggestedFixEn: 'Ask me to "auto-fix layout and wiring".',
      });
    }

    // 3b. OEE Bounds & NaN Integrity
    const oee = k.oeePct ?? 0;
    const avail = k.availabilityPct ?? 100;
    const qual = k.qualityPct ?? 100;
    if (
      !Number.isFinite(oee) ||
      !Number.isFinite(k.goodUnits) ||
      !Number.isFinite(k.hourlyOutput) ||
      oee < -0.1 ||
      oee > 100.5 ||
      avail > 100.5 ||
      qual > 100.5
    ) {
      findings.push({
        id: 'audit_oee_bounds',
        severity: 'critical',
        code: 'KPI_MATH_ANOMALY',
        titleAr: 'خلل رياضي في حساب OEE أو مؤشرات الأداء!',
        titleEn: 'Mathematical anomaly detected in OEE/KPI calculation!',
        detailAr: `القيم المحسوبة غير منطقية: OEE=${oee.toFixed(1)}%, التوفر=${avail.toFixed(1)}%, الجودة=${qual.toFixed(1)}%.`,
        detailEn: `Out-of-bounds KPI values detected: OEE=${oee.toFixed(1)}%, Availability=${avail.toFixed(1)}%, Quality=${qual.toFixed(1)}%.`,
      });
    }

    // 3c. Mass Conservation Check (observed ActualProduction == Good + Defective, and whole-run First-Stage Entered == whole-run Good + Scrap + End WIP)
    const firstStageEntered = sim.stageAnalytics[0]?.enteredCount ?? 0;
    const wholeGood = k.wholeRunGoodUnits ?? k.goodUnits;
    const wholeScrap = k.wholeRunDefectiveUnits ?? k.defectiveUnits;
    const wholeAccounted = wholeGood + wholeScrap + (k.currentWip ?? 0);
    if (
      Math.abs(k.actualProduction - (k.goodUnits + k.defectiveUnits)) > 1 ||
      (firstStageEntered > 10 &&
        Math.abs(firstStageEntered - wholeAccounted) > Math.max(4, firstStageEntered * 0.08))
    ) {
      findings.push({
        id: 'audit_mass_conservation',
        severity: 'critical',
        code: 'MASS_CONSERVATION_MISMATCH',
        titleAr: 'تنبيه: عدم تطابق في حفظ الوحدات (Mass Conservation)',
        titleEn: 'Warning: Material conservation mismatch detected',
        detailAr: `الإنتاج الكلي (${k.actualProduction}) أو الوحدات الداخلة (${firstStageEntered}) لا تتطابق مع (السليم ${wholeGood} + الهالك ${wholeScrap} + المتبقي تحت التشغيل ${k.currentWip} = ${wholeAccounted}).`,
        detailEn: `Actual production (${k.actualProduction}) or released (${firstStageEntered}) mismatches Good (${wholeGood}) + Scrap (${wholeScrap}) + End WIP (${k.currentWip}) = ${wholeAccounted}.`,
      });
    }

    // 3d. Physics Throughput Ceiling Check (Simulated output cannot exceed theoretical bottleneck ceiling)
    if (theoreticalLineThroughputPerHour > 0 && k.hourlyOutput > theoreticalLineThroughputPerHour * 1.12) {
      findings.push({
        id: 'audit_physics_ceiling',
        severity: 'critical',
        code: 'EXCEEDS_THEORETICAL_CAPACITY',
        titleAr: 'تنبيه فيزيائي: الإنتاج المحاكى يتجاوز الحد النظري الأقصى للخط!',
        titleEn: 'Physics anomaly: Simulated throughput exceeds theoretical capacity ceiling!',
        detailAr: `المحاكاة أعطت ${k.hourlyOutput.toFixed(1)} وحدة/ساعة بينما الحد الأقصى الفيزيائي لنقطة الخنق هو ${theoreticalLineThroughputPerHour.toFixed(1)} وحدة/ساعة — راجع إعدادات السعة المتوازية أو الدفعات.`,
        detailEn: `Simulated ${k.hourlyOutput.toFixed(1)} u/hr exceeds bottleneck ceiling ${theoreticalLineThroughputPerHour.toFixed(1)} u/hr — verify parallel capacity or batch sizing.`,
      });
    }

    // 3e. Little's Law Consistency Check (WIP vs Throughput * Lead Time)
    if (k.goodUnits >= 25 && k.hourlyOutput > 0 && k.avgLeadTimeSec > 0 && k.avgWip > 0) {
      const littleExpectedWip = (k.hourlyOutput / 3600) * k.avgLeadTimeSec;
      const ratio = k.avgWip / Math.max(0.1, littleExpectedWip);
      if (ratio > 1.65 || ratio < 0.5) {
        findings.push({
          id: 'audit_littles_law',
          severity: 'warning',
          code: 'LITTLES_LAW_TRANSIENT_DIVERGENCE',
          titleAr: 'انحراف عن قانون ليتل (تراكم غير مستقر أو فترة إحماء طويلة)',
          titleEn: "Little's Law divergence (transient congestion or warm-up effect)",
          detailAr: `متوسط WIP الفعلي (${k.avgWip.toFixed(1)}) يختلف عن قانون ليتل λ×W (${littleExpectedWip.toFixed(1)}) بنسبة ${Math.round(Math.abs(ratio - 1) * 100)}% — يشير لتراكم مخزون أمام الاختناق أو أن الوردية لم تصل لحالة الاستقرار بعد.`,
          detailEn: `Observed avg WIP (${k.avgWip.toFixed(1)}) diverges from λ×W (${littleExpectedWip.toFixed(1)}) by ${Math.round(Math.abs(ratio - 1) * 100)}% — indicates transient queue growth or warm-up effect.`,
        });
      }
    }

    // 3f. Severe Blocking / Starvation Detection
    const heavilyBlocked = sim.stageAnalytics.filter((s) => s.blockedPct >= 35);
    if (heavilyBlocked.length > 0) {
      findings.push({
        id: 'audit_heavy_blocking',
        severity: 'warning',
        code: 'SEVERE_BLOCKING',
        titleAr: `حجب شديد (Blocking ≥ 35%) في ${heavilyBlocked.length} مرحلة`,
        titleEn: `Severe downstream blocking (≥ 35%) on ${heavilyBlocked.length} stage(s)`,
        detailAr: `أعلى حجب عند "${heavilyBlocked[0].stageName}" (${heavilyBlocked[0].blockedPct.toFixed(1)}%) — يعني أن المرحلة التالية أبطأ أو المخزن البيني صغير جداً.`,
        detailEn: `Highest blocking at "${heavilyBlocked[0].stageName}" (${heavilyBlocked[0].blockedPct.toFixed(1)}%) — downstream stage is slower or inter-stage buffer is too tight.`,
      });
    }

    // 3g. Excessive Changeover Drag Alert
    const coSec = k.totalChangeoverTimeSec ?? 0;
    const shiftSec = Math.max(1, project.simulationConfig.durationSec);
    if (coSec > shiftSec * 0.15) {
      findings.push({
        id: 'audit_changeover_drag',
        severity: 'warning',
        code: 'HIGH_CHANGEOVER_LOSS',
        titleAr: `تغيير الموديل يلتهم ${((coSec / shiftSec) * 100).toFixed(1)}% من وقت الوردية`,
        titleEn: `Changeover consumes ${((coSec / shiftSec) * 100).toFixed(1)}% of shift time`,
        detailAr: `الخط يخسر ${Math.round(coSec / 60)} دقيقة في التغيير — تطبيق SMED أو تجهيز خارجي يرفع الإنتاج فوراً.`,
        detailEn: `Line loses ${Math.round(coSec / 60)} min to changeovers — SMED external setup will recover capacity immediately.`,
      });
    }
  }

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const passed = criticalCount === 0 && warningCount === 0;

  const summaryAr = passed
    ? 'التدقيق الهندسي والفيزيائي سليم 100%: لا توجد أخطاء حسابية أو تداخلات أو خلل في حفظ الوحدات أو OEE.'
    : `تم رصد ${criticalCount > 0 ? `${criticalCount} أخطاء حرجة` : ''}${criticalCount > 0 && warningCount > 0 ? ' و ' : ''}${warningCount > 0 ? `${warningCount} تنبيهات هندسية` : ''} تتطلب انتباهك.`;

  const summaryEn = passed
    ? 'Engineering & physics self-audit passed 100%: mass conservation, OEE bounds, capacity ceiling, and layout geometry all check out.'
    : `Detected ${criticalCount > 0 ? `${criticalCount} critical error(s)` : ''}${criticalCount > 0 && warningCount > 0 ? ' and ' : ''}${warningCount > 0 ? `${warningCount} engineering warning(s)` : ''} requiring review.`;

  return {
    checkedAt: new Date().toISOString(),
    passed,
    criticalCount,
    warningCount,
    findings,
    summaryAr,
    summaryEn,
  };
}
