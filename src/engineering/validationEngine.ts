import { LayoutObject, ProductDefinition, ProjectData, ValidationIssue } from '../types/project';
import { ResourceCalendarEngine, validateSimulationCalendars } from '../simulation/resourceCalendar';
import { estimateRunBoundaryBudget } from '../simulation/resourceStateTracker';
import { computeStageCapacityProfile } from './capacityEngine';
import { evaluateConveyorPhysics } from './conveyorPhysics';

/**
 * Availability that disagrees with MTBF/(MTBF+MTTR). When both MTBF and MTTR are above 0 the failure model
 * takes them as given and the stated availability is not used, so the run follows the derived value.
 * Returns null when there is no such disagreement (or breakdowns are off).
 */
export function reliabilityConflict(
  obj: LayoutObject,
  enableBreakdowns: boolean
): { availability: number; inherentAvailability: number } | null {
  const avail = obj.operations.availability;
  const mtbf = obj.operations.mtbfSec;
  const mttr = obj.operations.mttrSec;
  if (
    !enableBreakdowns ||
    (obj.kind !== 'machine' && obj.kind !== 'workstation') ||
    avail === undefined ||
    !Number.isFinite(avail) ||
    avail < 0 ||
    avail >= 0.9999 ||
    mtbf === undefined ||
    !(mtbf > 0) ||
    mttr === undefined ||
    !(mttr > 0)
  ) {
    return null;
  }
  const inherentAvailability = mtbf / (mtbf + mttr);
  return Math.abs(avail - inherentAvailability) > 0.02 ? { availability: avail, inherentAvailability } : null;
}

/**
 * Shared Engineering Validation Engine.
 * Validates calendars (overlapping shifts/breaks, bounds, planned maintenance),
 * physical conveyor-to-product fit (length & width), and failure/capacity configs.
 */
export function runEngineeringValidations(project: ProjectData): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { layoutObjects, products, simulationConfig, workers } = project;
  const activeObjects = layoutObjects.filter((o) => o.rendering.visible);
  const conveyors = activeObjects.filter((o) => o.kind === 'conveyor');

  // 1. Calendar validations: overlapping shifts, overlapping breaks, breaks outside shifts, maintenance windows, invalid resource/worker shift IDs
  const calValidation = validateSimulationCalendars(simulationConfig, layoutObjects, workers);

  for (const ov of calValidation.overlappingShifts) {
    issues.push({
      id: `val_shift_overlap_${ov.a.id}_${ov.b.id}`,
      severity: 'error',
      code: 'OVERLAPPING_SHIFTS',
      message: `Shifts "${ov.a.name}" and "${ov.b.name}" overlap by ${ov.overlapSec.toFixed(0)}s.`,
      messageAr: `تتداخل الورديتان "${ov.a.name}" و"${ov.b.name}" بمقدار ${ov.overlapSec.toFixed(0)} ثانية.`,
      recommendation: `Adjust shift start/duration boundaries so "${ov.a.name}" and "${ov.b.name}" do not overlap.`,
      recommendationAr: `اضبط بداية ومدة الورديتين "${ov.a.name}" و"${ov.b.name}" لمنع التداخل.`,
      resourceName: ov.a.name,
      targetId: ov.a.id,
      targetType: 'shift',
    });
  }

  for (const ob of calValidation.overlappingBreaks) {
    issues.push({
      id: `val_brk_overlap_${ob.a.id}_${ob.b.id}`,
      severity: 'error',
      code: 'OVERLAPPING_BREAKS',
      message: `Breaks "${ob.a.name}" and "${ob.b.name}" in shift "${ob.shift.name}" overlap by ${ob.overlapSec.toFixed(0)}s.`,
      messageAr: `تتداخل الاستراحتان "${ob.a.name}" و"${ob.b.name}" في الوردية "${ob.shift.name}" بمقدار ${ob.overlapSec.toFixed(0)} ثانية.`,
      recommendation: `Separate break intervals inside shift "${ob.shift.name}".`,
      recommendationAr: `افصل أوقات الاستراحة داخل الوردية "${ob.shift.name}".`,
      resourceName: ob.shift.name,
      targetId: ob.a.id,
      targetType: 'shift',
    });
  }

  for (const out of calValidation.breaksOutsideShift) {
    issues.push({
      id: `val_brk_bounds_${out.shift.id}_${out.brk.id}`,
      severity: 'warning',
      code: 'BREAK_OUTSIDE_SHIFT',
      message: `Break "${out.brk.name}" extends outside shift "${out.shift.name}" boundaries.`,
      messageAr: `الاستراحة "${out.brk.name}" تمتد خارج حدود الوردية "${out.shift.name}".`,
      recommendation: `Keep break "${out.brk.name}" inside [${out.shift.startSec}s, ${out.shift.startSec + out.shift.durationSec}s].`,
      recommendationAr: `اجعل الاستراحة "${out.brk.name}" ضمن حدود الوردية.`,
      resourceName: out.shift.name,
      targetId: out.brk.id,
      targetType: 'shift',
    });
  }

  for (const invMaint of calValidation.invalidMaintenanceWindows) {
    issues.push({
      id: `val_maint_${invMaint.win.id}`,
      severity: 'error',
      code: 'INVALID_MAINTENANCE_WINDOW',
      message: `Planned maintenance "${invMaint.win.name}"${invMaint.resourceName ? ` on "${invMaint.resourceName}"` : ''}: ${invMaint.reason}`,
      messageAr: `نافذة الصيانة المخططة "${invMaint.win.name}"${invMaint.resourceName ? ` للمعدة "${invMaint.resourceName}"` : ''} غير صالحة (زمن البداية أو المدة).`,
      recommendation: 'Set start time >= 0 and duration > 0 seconds.',
      recommendationAr: 'اضبط زمن البداية ليكون >= 0 والمدة أكبر من صفر.',
      resourceName: invMaint.resourceName || invMaint.win.name,
      targetId: invMaint.targetId || invMaint.win.id,
      targetType: invMaint.targetId ? 'object' : 'shift',
    });
  }

  for (const outMaint of calValidation.maintenanceOutsideHorizon) {
    issues.push({
      id: `val_maint_horizon_${outMaint.targetId || 'global'}_${outMaint.win.id}`,
      severity: outMaint.kind === 'outside' ? 'error' : 'warning',
      code: outMaint.kind === 'outside' ? 'MAINTENANCE_OUTSIDE_HORIZON' : 'MAINTENANCE_PARTIALLY_CLIPPED',
      message:
        outMaint.kind === 'outside'
          ? `Planned maintenance "${outMaint.win.name}" (${outMaint.win.startSec}s) starts at or after simulation horizon (${outMaint.horizonSec}s).`
          : `Planned maintenance "${outMaint.win.name}" extends past simulation horizon (${outMaint.horizonSec}s) and will be clipped.`,
      messageAr:
        outMaint.kind === 'outside'
          ? `نافذة الصيانة المخططة "${outMaint.win.name}" (${outMaint.win.startSec}ث) تقع خارج أفق المحاكاة (${outMaint.horizonSec}ث).`
          : `نافذة الصيانة المخططة "${outMaint.win.name}" تتجاوز أفق المحاكاة (${outMaint.horizonSec}ث) وسيتم قصها عند نهاية المحاكاة.`,
      recommendation: `Adjust maintenance window "${outMaint.win.name}" to occur within [0, ${outMaint.horizonSec}s] or extend simulation duration.`,
      recommendationAr: `عدّل نافذة الصيانة "${outMaint.win.name}" لتقع ضمن [0, ${outMaint.horizonSec}ث] أو زد مدة المحاكاة.`,
      resourceName: outMaint.resourceName || outMaint.win.name,
      targetId: outMaint.targetId || outMaint.win.id,
      targetType: outMaint.targetId ? 'object' : 'shift',
    });
  }

  for (const ovMaint of calValidation.overlappingMaintenanceWindows) {
    issues.push({
      id: `val_maint_overlap_${ovMaint.targetId || 'global'}_${ovMaint.a.id}_${ovMaint.b.id}`,
      severity: 'warning',
      code: 'OVERLAPPING_MAINTENANCE_WINDOWS',
      message: `Planned maintenance windows "${ovMaint.a.name}" and "${ovMaint.b.name}"${ovMaint.resourceName ? ` on "${ovMaint.resourceName}"` : ''} overlap by ${ovMaint.overlapSec.toFixed(0)}s (merged union will be used).`,
      messageAr: `تتداخل نافذتا الصيانة "${ovMaint.a.name}" و"${ovMaint.b.name}"${ovMaint.resourceName ? ` للمعدة "${ovMaint.resourceName}"` : ''} بمقدار ${ovMaint.overlapSec.toFixed(0)} ثانية (سيتم دمجهما دون ازدواجية).`,
      recommendation: 'Adjust or consolidate overlapping maintenance intervals.',
      recommendationAr: 'عدّل أو ادمج فترات الصيانة المتداخلة لتجنب التكرار.',
      resourceName: ovMaint.resourceName || ovMaint.a.name,
      targetId: ovMaint.targetId || ovMaint.a.id,
      targetType: ovMaint.targetId ? 'object' : 'shift',
    });
  }

  for (const invObjShift of calValidation.invalidObjectShifts) {
    issues.push({
      id: `val_obj_shift_${invObjShift.obj.id}`,
      severity: 'error',
      code: 'INVALID_RESOURCE_SHIFT',
      message: `Equipment "${invObjShift.obj.name}" references non-existent shift "${invObjShift.missingRef}". Resource will remain unavailable unless assigned to a valid shift or plant default.`,
      messageAr: `المعدة "${invObjShift.obj.name}" تشير إلى وردية غير موجودة "${invObjShift.missingRef}". ستبقى المعدة غير متاحة حتى يتم ربطها بوردية صالحة أو تركها على افتراضي المصنع.`,
      recommendation: `Assign "${invObjShift.obj.name}" to an existing shift ID or clear its shift assignment to follow plant-wide shifts.`,
      recommendationAr: `اربط "${invObjShift.obj.name}" بوردية موجودة أو اترك الحقل فارغاً لاتباع ورديات المصنع.`,
      resourceName: invObjShift.obj.name,
      targetId: invObjShift.obj.id,
      targetType: 'object',
    });
  }

  for (const invWrkShift of calValidation.invalidWorkerShifts) {
    issues.push({
      id: `val_wrk_shift_${invWrkShift.worker.id}`,
      severity: 'error',
      code: 'INVALID_WORKER_SHIFT',
      message: `Worker "${invWrkShift.worker.name}" references non-existent shift "${invWrkShift.missingRef}".`,
      messageAr: `العامل "${invWrkShift.worker.name}" مرتبط بوردية غير موجودة "${invWrkShift.missingRef}".`,
      recommendation: `Reassign worker "${invWrkShift.worker.name}" to an existing shift in Simulation Config.`,
      recommendationAr: `أعد تعيين العامل "${invWrkShift.worker.name}" إلى وردية صالحة.`,
      resourceName: invWrkShift.worker.name,
      targetId: invWrkShift.worker.id,
      targetType: 'worker',
    });
  }

  // 2. Conveyor physical fit (length & width) against products
  for (const conv of conveyors) {
    for (const prod of products) {
      const fit = evaluateConveyorPhysics(conv, prod);
      if (!fit.canFit) {
        issues.push({
          id: `val_conv_fit_${conv.id}_${prod.id}`,
          severity: 'error',
          code: 'CONVEYOR_PRODUCT_FIT_ERROR',
          message:
            fit.fitErrorMessage ||
            `Product "${prod.name}" does not physically fit on conveyor "${conv.name}".`,
          messageAr:
            fit.fitErrorCode === 'LENGTH_EXCEEDS_BELT'
              ? `طول المنتج "${prod.name}" (${fit.productLengthM.toFixed(2)}م) يتجاوز طول السير "${conv.name}" (${fit.beltLengthM.toFixed(2)}م).`
              : fit.fitErrorCode === 'WIDTH_EXCEEDS_BELT'
              ? `عرض المنتج "${prod.name}" (${fit.productWidthM.toFixed(2)}م) يتجاوز عرض السير "${conv.name}" (${fit.beltWidthM.toFixed(2)}م).`
              : `معاملات السير أو المنتج على "${conv.name}" غير صالحة فيزيائياً.`,
          recommendation: `Widen or lengthen conveyor "${conv.name}" or adjust product "${prod.name}" dimensions.`,
          recommendationAr: `قم بزيادة عرض أو طول السير "${conv.name}" أو تعديل أبعاد المنتج "${prod.name}".`,
          resourceName: conv.name,
          targetId: conv.id,
          targetType: 'object',
        });
      }
    }
  }

  // 3. Failure model & capacity sanity checks
  for (const obj of activeObjects) {
    const avail = obj.operations.availability;
    if (!Number.isFinite(avail) || avail < 0 || avail > 1) {
      issues.push({
        id: `val_avail_${obj.id}`,
        severity: 'error',
        code: 'INVALID_AVAILABILITY',
        message: `${obj.name} availability (${avail}) must be between 0 and 1.`,
        messageAr: `نسبة توفر "${obj.name}" يجب أن تكون بين 0 و 1.`,
        resourceName: obj.name,
        targetId: obj.id,
        targetType: 'object',
      });
    }
    if (
      obj.operations.weibullShape !== undefined &&
      (!Number.isFinite(obj.operations.weibullShape) || obj.operations.weibullShape <= 0)
    ) {
      issues.push({
        id: `val_weibull_${obj.id}`,
        severity: 'error',
        code: 'INVALID_FAILURE_MODEL',
        message: `${obj.name} Weibull shape parameter must be > 0.`,
        messageAr: `معامل شكل Weibull للمعدة "${obj.name}" يجب أن يكون أكبر من 0.`,
        resourceName: obj.name,
        targetId: obj.id,
        targetType: 'object',
      });
    }
    if (
      obj.operations.mtbfSec !== undefined &&
      (!Number.isFinite(obj.operations.mtbfSec) || obj.operations.mtbfSec < 0)
    ) {
      issues.push({
        id: `val_mtbf_${obj.id}`,
        severity: 'error',
        code: 'INVALID_FAILURE_MODEL',
        message: `${obj.name} MTBF cannot be negative or invalid.`,
        messageAr: `متوسط الزمن بين الأعطال MTBF للمعدة "${obj.name}" لا يمكن أن يكون سالباً.`,
        resourceName: obj.name,
        targetId: obj.id,
        targetType: 'object',
      });
    }
    if (
      obj.operations.mttrSec !== undefined &&
      (!Number.isFinite(obj.operations.mttrSec) || obj.operations.mttrSec < 0)
    ) {
      issues.push({
        id: `val_mttr_${obj.id}`,
        severity: 'error',
        code: 'INVALID_REPAIR_MODEL',
        message: `${obj.name} MTTR cannot be negative or invalid.`,
        messageAr: `متوسط زمن الإصلاح MTTR للمعدة "${obj.name}" لا يمكن أن يكون سالباً.`,
        resourceName: obj.name,
        targetId: obj.id,
        targetType: 'object',
      });
    }
    const relConflict = reliabilityConflict(obj, simulationConfig.enableBreakdowns);
    if (relConflict) {
      const { availability: avail, inherentAvailability: inherentAvail } = relConflict;
      issues.push({
          id: `val_rel_conflict_${obj.id}`,
          severity: 'warning',
          code: 'CONFLICTING_RELIABILITY_PARAMS',
          message: `${obj.name} availability (${(avail * 100).toFixed(1)}%) conflicts with MTBF/(MTBF+MTTR) = ${(inherentAvail * 100).toFixed(1)}%; simulation uses ${(inherentAvail * 100).toFixed(1)}%.`,
          messageAr: `نسبة توفر "${obj.name}" (${(avail * 100).toFixed(1)}%) تتعارض مع التوفر المحسوب من MTBF/MTTR (${(inherentAvail * 100).toFixed(1)}%)؛ ستعتمد المحاكاة التوفر المشتق.`,
          recommendation: `Align availability to ${(inherentAvail * 100).toFixed(2)}% or update MTBF/MTTR values consistently.`,
          recommendationAr: `وافق قيمة التوفر مع ${(inherentAvail * 100).toFixed(2)}% أو حدّث قيم MTBF و MTTR.`,
          resourceName: obj.name,
          targetId: obj.id,
          targetType: 'object',
        });
    }
    if (obj.operations.repairModel === 'lognormal') {
      const meanMttr = obj.operations.mttrSec ?? 0;
      const stdMttr = obj.operations.mttrStdDevSec;
      if (simulationConfig.enableBreakdowns && (!Number.isFinite(meanMttr) || meanMttr <= 0)) {
        issues.push({
          id: `val_mttr_lognorm_${obj.id}`,
          severity: 'error',
          code: 'INVALID_REPAIR_MODEL',
          message: `${obj.name} uses lognormal repair distribution so MTTR mean must be > 0.`,
          messageAr: `المعدة "${obj.name}" تستخدم توزيع Lognormal للإصلاح لذا يجب أن يكون متوسط MTTR أكبر من 0.`,
          recommendation: 'Set Mean MTTR > 0s for lognormal repair distribution.',
          recommendationAr: 'اضبط متوسط MTTR أكبر من صفر لتوزيع Lognormal.',
          resourceName: obj.name,
          targetId: obj.id,
          targetType: 'object',
        });
      }
      if (stdMttr !== undefined && (!Number.isFinite(stdMttr) || stdMttr < 0)) {
        issues.push({
          id: `val_mttr_std_${obj.id}`,
          severity: 'error',
          code: 'INVALID_REPAIR_MODEL',
          message: `${obj.name} repair standard deviation cannot be negative.`,
          messageAr: `الانحراف المعياري لزمن الإصلاح للمعدة "${obj.name}" لا يمكن أن يكون سالباً.`,
          recommendation: 'Set repair time standard deviation >= 0s.',
          recommendationAr: 'اضبط الانحراف المعياري لزمن الإصلاح >= 0 ثانية.',
          resourceName: obj.name,
          targetId: obj.id,
          targetType: 'object',
        });
      }
    }
    if (
      obj.operations.processingTimeCv !== undefined &&
      (!Number.isFinite(obj.operations.processingTimeCv) ||
        obj.operations.processingTimeCv < 0 ||
        obj.operations.processingTimeCv > 2)
    ) {
      issues.push({
        id: `val_proc_cv_${obj.id}`,
        severity: 'error',
        code: 'INVALID_VARIABILITY_PARAM',
        message: `${obj.name} processing time CV must be between 0 and 2.`,
        messageAr: `معامل تباين زمن التشغيل (CV) للمعدة "${obj.name}" يجب أن يكون بين 0 و 2.`,
        resourceName: obj.name,
        targetId: obj.id,
        targetType: 'object',
      });
    }
  }

  if (
    simulationConfig.processingTimeCv !== undefined &&
    (!Number.isFinite(simulationConfig.processingTimeCv) ||
      simulationConfig.processingTimeCv < 0 ||
      simulationConfig.processingTimeCv > 2)
  ) {
    issues.push({
      id: 'val_sim_proc_cv',
      severity: 'error',
      code: 'INVALID_VARIABILITY_PARAM',
      message: 'Global processing time CV must be between 0 and 2.',
      messageAr: 'معامل تباين زمن التشغيل العام (CV) يجب أن يكون بين 0 و 2.',
      targetType: 'shift',
    });
  }
  if (
    simulationConfig.arrivalCv !== undefined &&
    (!Number.isFinite(simulationConfig.arrivalCv) ||
      simulationConfig.arrivalCv < 0 ||
      simulationConfig.arrivalCv > 2)
  ) {
    issues.push({
      id: 'val_sim_arr_cv',
      severity: 'error',
      code: 'INVALID_VARIABILITY_PARAM',
      message: 'Arrival interval CV must be between 0 and 2.',
      messageAr: 'معامل تباين فاصل الوصول (CV) يجب أن يكون بين 0 و 2.',
      targetType: 'shift',
    });
  }

  if (
    simulationConfig.warmupSec !== undefined &&
    (!Number.isFinite(simulationConfig.warmupSec) ||
      simulationConfig.warmupSec < 0 ||
      simulationConfig.warmupSec >= simulationConfig.durationSec)
  ) {
    issues.push({
      id: 'val_sim_warmup',
      severity: 'error',
      blocking: true,
      code: 'INVALID_WARMUP_PERIOD',
      message: `Warm-up period (${simulationConfig.warmupSec}s) must be >= 0 and strictly less than simulation duration (${simulationConfig.durationSec}s).`,
      messageAr: `فترة الإحماء (${simulationConfig.warmupSec}ث) يجب أن تكون >= 0 وأقل من مدة المحاكاة (${simulationConfig.durationSec}ث).`,
      targetType: 'shift',
    });
  }

  if (
    simulationConfig.maintenanceCrewSize !== undefined &&
    (!Number.isInteger(simulationConfig.maintenanceCrewSize) || simulationConfig.maintenanceCrewSize < 0)
  ) {
    issues.push({
      id: 'val_sim_maint_crew',
      severity: 'error',
      code: 'INVALID_MAINTENANCE_CREW',
      message: 'Maintenance crew size must be a whole number >= 0 (0 = unlimited).',
      messageAr: 'عدد فنيي الصيانة يجب أن يكون عدداً صحيحاً >= 0 (0 = غير محدود).',
      targetType: 'shift',
    });
  }

  if (
    simulationConfig.defaultChangeoverSec !== undefined &&
    (!Number.isFinite(simulationConfig.defaultChangeoverSec) || simulationConfig.defaultChangeoverSec < 0)
  ) {
    issues.push({
      id: 'val_sim_default_co',
      severity: 'error',
      code: 'INVALID_CHANGEOVER_TIME',
      message: 'Default SKU changeover time cannot be negative.',
      messageAr: 'زمن التغيير الافتراضي بين المنتجات لا يمكن أن يكون سالباً.',
      targetType: 'shift',
    });
  }

  for (const entry of simulationConfig.changeoverMatrix || []) {
    if (!Number.isFinite(entry.changeoverTimeSec) || entry.changeoverTimeSec < 0) {
      issues.push({
        id: `val_co_${entry.fromProductId}_${entry.toProductId}`,
        severity: 'error',
        blocking: true,
        code: 'INVALID_CHANGEOVER_TIME',
        message: `Changeover time (${entry.fromProductId} -> ${entry.toProductId}) must be >= 0s.`,
        messageAr: `زمن التغيير بين المنتجين (${entry.fromProductId} إلى ${entry.toProductId}) يجب أن يكون >= 0ث.`,
        targetType: 'product',
      });
    }
  }

  // Item 24: Reject non-positive simulation duration and arrival interval directly in engineering validations
  if (!Number.isFinite(simulationConfig.durationSec) || simulationConfig.durationSec <= 0) {
    issues.push({
      id: 'val_sim_dur',
      severity: 'error',
      blocking: true,
      code: 'INVALID_SHIFT_DURATION',
      message: `Simulation duration (${simulationConfig.durationSec}s) must be a finite number greater than 0.`,
      messageAr: `مدة المحاكاة (${simulationConfig.durationSec}ث) يجب أن تكون أكبر من صفر.`,
      recommendation: 'Set a positive shift/run duration (e.g. 28800s for 8 hours).',
      recommendationAr: 'اضبط مدة تشغيل موجبة (مثلاً 28800 ثانية لوردية 8 ساعات).',
      targetType: 'shift',
    });
  }
  if (!Number.isFinite(simulationConfig.arrivalIntervalSec) || simulationConfig.arrivalIntervalSec <= 0) {
    issues.push({
      id: 'val_sim_arrival',
      severity: 'error',
      blocking: true,
      code: 'INVALID_ARRIVAL_INTERVAL',
      message: `Arrival interval (${simulationConfig.arrivalIntervalSec}s) must be a finite number greater than 0.`,
      messageAr: `فاصل وصول الوحدات (${simulationConfig.arrivalIntervalSec}ث) يجب أن يكون أكبر من صفر.`,
      recommendation: 'Set a positive inter-arrival interval greater than 0 seconds.',
      recommendationAr: 'اضبط فاصل وصول موجب أكبر من صفر ثانية.',
      targetType: 'shift',
    });
  }

  // Item 25 / Finding 15: Refuse factories with zero processing equipment (even if stages or conveyors remain)
  const hasProcessingEquipment = activeObjects.some(
    (o) => o.kind === 'machine' || o.kind === 'workstation' || o.kind === 'buffer'
  );
  if (!hasProcessingEquipment) {
    issues.push({
      id: 'val_no_processing_equipment',
      severity: 'error',
      blocking: true,
      code: 'NO_PROCESSING_EQUIPMENT',
      message: 'No processing machines or workstations exist in the factory. Add at least one machine/workstation before running.',
      messageAr: 'لا توجد أي ماكينات أو محطات تشغيل في المصنع. أضف ماكينة أو محطة عمل واحدة على الأقل قبل التشغيل.',
      recommendation: 'Place at least one machine or workstation and connect it to a product route.',
      recommendationAr: 'أضف ماكينة أو محطة عمل واحدة على الأقل واربطها بمسار الإنتاج.',
      targetType: 'stage',
    });
  }

  // V-1: Pre-run state-boundary budget refusal for extreme horizons / object counts
  if (
    Number.isFinite(simulationConfig.durationSec) &&
    simulationConfig.durationSec > 0 &&
    Number.isFinite(simulationConfig.arrivalIntervalSec) &&
    simulationConfig.arrivalIntervalSec > 0
  ) {
    const budget = estimateRunBoundaryBudget(project);
    if (budget.exceedsBudget) {
      const estMb = Math.round(budget.estimatedHeapBytes / (1024 * 1024));
      const maxMb = Math.round(budget.maxHeapBytes / (1024 * 1024));
      issues.push({
        id: 'val_boundary_budget_exceeded',
        severity: 'error',
        blocking: true,
        code: 'BOUNDARY_BUDGET_EXCEEDED',
        message: `Estimated timeline state boundaries (${budget.estimatedBoundaries.toLocaleString()} / ${budget.maxBoundaries.toLocaleString()}) or memory footprint (~${estMb.toLocaleString()} MB / ${maxMb.toLocaleString()} MB) exceed the safe ceiling for a ${budget.horizonHours.toFixed(1)}h run with ${budget.activeObjectCount} objects and ${budget.stationCount} stages.`,
        messageAr: `عدد حدود الحالات الزمنية (${budget.estimatedBoundaries.toLocaleString()} / ${budget.maxBoundaries.toLocaleString()}) أو استهلاك الذاكرة المتوقع (~${estMb.toLocaleString()} ميجابايت / ${maxMb.toLocaleString()} ميجابايت) يتجاوز الحد الآمن لتشغيل مدته ${budget.horizonHours.toFixed(1)} ساعة بـ ${budget.activeObjectCount} معدة و ${budget.stationCount} مرحلة.`,
        recommendation: 'Shorten the simulation horizon or aggregate high-speed equipment before running.',
        recommendationAr: 'قلل أفق المحاكاة أو اجمع المعدات عالية السرعة قبل التشغيل.',
        targetType: 'shift',
      });
    }
  }

  // Package 3 Item 9 & Package 4 Item 7: Scheduled capacity, demand-vs-capacity check, and changeover-vs-horizon check
  if (
    Number.isFinite(simulationConfig.durationSec) &&
    simulationConfig.durationSec > 0 &&
    Number.isFinite(simulationConfig.arrivalIntervalSec) &&
    simulationConfig.arrivalIntervalSec > 0 &&
    project.stages.length > 0 &&
    products.length > 0
  ) {
    const calEng = new ResourceCalendarEngine(simulationConfig, simulationConfig.durationSec);
    const plantWin = calEng.getPlantCalendarMetrics(layoutObjects, simulationConfig.durationSec);
    const schedSec = Math.max(0, plantWin.scheduledProductionTimeSec);

    if (schedSec > 0) {
      // Compute structural theoretical capacity across stages
      let minStageUnitsPerHr = Infinity;
      for (const st of project.stages) {
        const profile = computeStageCapacityProfile(st, layoutObjects);
        if (profile.theoreticalCapacityPerHour > 0 && profile.theoreticalCapacityPerHour < minStageUnitsPerHr) {
          minStageUnitsPerHr = profile.theoreticalCapacityPerHour;
        }
      }
      const theoreticalCapacityUnits =
        Number.isFinite(minStageUnitsPerHr) && minStageUnitsPerHr > 0
          ? Math.floor(minStageUnitsPerHr * (schedSec / 3600))
          : 0;
      const arrivalLimitUnits = Math.floor(schedSec / simulationConfig.arrivalIntervalSec);
      const plannedFromProducts = products.reduce((s, p) => s + Math.max(0, Number(p.targetQuantity || 0)), 0);
      const plannedDemand =
        simulationConfig.maxPlannedUnits > 0 ? simulationConfig.maxPlannedUnits : plannedFromProducts;

      // Item 9 / Finding 21: Flag planned demand exceeding ONLY the limit(s) that actually bind
      const exceedsTheory =
        theoreticalCapacityUnits > 0 && plannedDemand > Math.ceil(theoreticalCapacityUnits * 1.03);
      const exceedsArrival =
        arrivalLimitUnits > 0 && plannedDemand > Math.ceil(arrivalLimitUnits * 1.03);
      if (plannedDemand > 0 && (exceedsTheory || exceedsArrival)) {
        const limitsEn: string[] = [];
        const limitsAr: string[] = [];
        if (exceedsTheory) {
          limitsEn.push(`theoretical line capacity (${theoreticalCapacityUnits.toLocaleString()} units)`);
          limitsAr.push(`الطاقة النظرية للخط (${theoreticalCapacityUnits.toLocaleString()} وحدة)`);
        }
        if (exceedsArrival) {
          limitsEn.push(`arrival-interval limit (${arrivalLimitUnits.toLocaleString()} units)`);
          limitsAr.push(`حد فاصل الوصول (${arrivalLimitUnits.toLocaleString()} وحدة)`);
        }
        const bindingLimit = Math.min(
          exceedsTheory ? theoreticalCapacityUnits : Infinity,
          exceedsArrival ? arrivalLimitUnits : Infinity
        );
        issues.push({
          id: 'val_demand_exceeds_capacity',
          severity: 'warning',
          blocking: false,
          code: 'DEMAND_EXCEEDS_CAPACITY',
          message: `Planned demand (${plannedDemand.toLocaleString()} units) exceeds ${limitsEn.join(' and ')} over ${(schedSec / 3600).toFixed(2)}h scheduled.`,
          messageAr: `الطلب المخطط (${plannedDemand.toLocaleString()} وحدة) يتجاوز ${limitsAr.join(' و')} خلال ${(schedSec / 3600).toFixed(2)} ساعة مجدولة.`,
          recommendation: `Lower planned demand to <= ${bindingLimit.toLocaleString()} units or increase the binding capacity constraint.`,
          recommendationAr: `خفّض الطلب المخطط إلى <= ${bindingLimit.toLocaleString()} وحدة أو ارفع القيد الحاكم للطاقة.`,
          targetType: 'shift',
        });
      }

      // Item 7: Check if planned SKU changeover demand exceeds available scheduled time
      if (products.length >= 2) {
        const defaultCo = Math.max(0, Number(simulationConfig.defaultChangeoverSec || 0));
        const matrix = (simulationConfig.changeoverMatrix || []).filter((e) => e.changeoverTimeSec > 0);
        // Group stage-specific entries or global entries to compute average per-stage changeover time
        const globalEntries = matrix.filter((e) => !e.stageId);
        const stageSpecificEntries = matrix.filter((e) => Boolean(e.stageId));
        let avgSingleStageCoSec = defaultCo;
        if (globalEntries.length > 0) {
          avgSingleStageCoSec =
            globalEntries.reduce((s, e) => s + e.changeoverTimeSec, 0) / globalEntries.length;
        } else if (stageSpecificEntries.length > 0) {
          const byStage = new Map<string, number[]>();
          for (const e of stageSpecificEntries) {
            const list = byStage.get(e.stageId!) || [];
            list.push(e.changeoverTimeSec);
            byStage.set(e.stageId!, list);
          }
          let maxAvg = 0;
          for (const vals of byStage.values()) {
            const m = vals.reduce((a, b) => a + b, 0) / vals.length;
            if (m > maxAvg) maxAvg = m;
          }
          avgSingleStageCoSec = maxAvg;
        }

        const sharedStages = project.stages.filter(
          (st) => products.filter((p) => p.routeStageIds.includes(st.id)).length >= 2
        );

        if (avgSingleStageCoSec > 0 && sharedStages.length > 0) {
          const expectedUnits = Math.max(
            0,
            Math.min(
              plannedDemand > 0 ? plannedDemand : arrivalLimitUnits,
              arrivalLimitUnits > 0 ? arrivalLimitUnits : plannedDemand
            )
          );
          const rule = simulationConfig.dispatchingRule ?? 'weighted_mix';
          const hasFiniteQuota = products.some((p) => Number(p.targetQuantity || 0) > 0);
          let expectedSwitches = 0;
          if (rule === 'round_robin') {
            expectedSwitches = Math.max(0, expectedUnits - 1);
          } else if (rule === 'fixed_sequence') {
            expectedSwitches = hasFiniteQuota ? Math.max(0, products.length - 1) : Math.max(0, expectedUnits - 1);
          } else if (rule === 'product_priority') {
            expectedSwitches = Math.max(0, products.length - 1);
          } else {
            const weights = products.map((p) => Math.max(0.01, Number(p.mixWeight ?? 1)));
            const wSum = weights.reduce((a, b) => a + b, 0);
            const sameProb = weights.reduce((s, w) => s + Math.pow(w / wSum, 2), 0);
            expectedSwitches = Math.round(expectedUnits * Math.max(0, 1 - sameProb));
          }

          // Finding 14: Test the real physical condition — single-stage changeover demand
          // against available scheduled time on stages that actually share a route,
          // with no arbitrary 180 s or 0.4 switch-rate threshold standing in for it.
          const singleStageChangeoverDemandSec = expectedSwitches * avgSingleStageCoSec;
          const totalRouteChangeoverDemandSec = singleStageChangeoverDemandSec * sharedStages.length;
          const avgSwitchRatePerUnit = expectedUnits > 0 ? expectedSwitches / expectedUnits : 0;
          const bottleneckCycle =
            Number.isFinite(minStageUnitsPerHr) && minStageUnitsPerHr > 0 ? 3600 / minStageUnitsPerHr : 0;
          const maxUnitsWithChangeover =
            bottleneckCycle + avgSwitchRatePerUnit * avgSingleStageCoSec > 0
              ? Math.floor(schedSec / (bottleneckCycle + avgSwitchRatePerUnit * avgSingleStageCoSec))
              : 0;
          const timeDeficitSec = Math.max(0, singleStageChangeoverDemandSec - schedSec);

          if (singleStageChangeoverDemandSec > schedSec) {
            issues.push({
              id: 'val_changeover_exceeds_horizon',
              severity: 'error',
              blocking: true,
              code: 'CHANGEOVER_EXCEEDS_HORIZON',
              message: `Changeover demand (${Math.round(singleStageChangeoverDemandSec).toLocaleString()}s per stage across ${expectedSwitches} expected switches, ${Math.round(totalRouteChangeoverDemandSec).toLocaleString()}s across ${sharedStages.length} shared stages) exceeds ${Math.round(schedSec).toLocaleString()}s available scheduled time by ${Math.round(timeDeficitSec).toLocaleString()}s (max ~${maxUnitsWithChangeover} units feasible). Switch to batched/priority dispatching or reduce changeover time.`,
              messageAr: `زمن التغيير المطلوب (${Math.round(singleStageChangeoverDemandSec).toLocaleString()}ث للمرحلة عبر ${expectedSwitches} تبديل متوقع، و ${Math.round(totalRouteChangeoverDemandSec).toLocaleString()}ث عبر ${sharedStages.length} مراحل مشتركة) يتجاوز الزمن المجدول المتاح (${Math.round(schedSec).toLocaleString()}ث) بعجز قدره ${Math.round(timeDeficitSec).toLocaleString()}ث. استخدم نظام تشغيل بالدفعات (Priority/Batch) أو قلل زمن التغيير.`,
              recommendation: 'Use Product Priority dispatching or campaign batching instead of per-unit alternation when changeover times are large.',
              recommendationAr: 'استخدم أولوية المنتج أو التجميع بدفعات (Campaign Batching) بدلاً من التبديل مع كل وحدة عندما يكون زمن التغيير كبيراً.',
              targetType: 'product',
            });
          }
        }
      }
    }
  }

  // Finding 17: Surface explicit rework pass cap hits in the Validation Center
  const lastKpis = project.lastSimulationResult?.kpis;
  if (lastKpis && (lastKpis.reworkCapHits ?? 0) > 0) {
    const capLimit = lastKpis.maxReworkPasses ?? project.simulationConfig.maxReworkPasses ?? 2;
    const hitStages = (project.lastSimulationResult?.stageAnalytics || [])
      .filter((s) => (s.reworkCapHits ?? 0) > 0)
      .map((s) => `${s.stageName} (${s.reworkCapHits})`)
      .join(', ');
    issues.push({
      id: 'val_rework_cap_hits',
      severity: 'warning',
      blocking: false,
      code: 'REWORK_PASS_CAP_HIT',
      message: `${lastKpis.reworkCapHits} unit(s) reached the configured rework pass limit (${capLimit} pass(es) per unit) and were released without further rework${hitStages ? `: ${hitStages}` : ''}. Adjust simulationConfig.maxReworkPasses if unlimited or deeper rework loops are required.`,
      messageAr: `وصلت ${lastKpis.reworkCapHits} وحدة إلى الحد الأقصى المسموح به لدورات إعادة العمل (${capLimit} دورة/وحدة) وتم تمريرها دون إعادة عمل إضافية${hitStages ? `: ${hitStages}` : ''}. يمكنك تعديل maxReworkPasses من إعدادات المحاكاة.`,
      recommendation: 'Review rework rates or raise maxReworkPasses in Simulation Settings if units can undergo more rework loops.',
      recommendationAr: 'راجع نسب إعادة العمل أو ارفع الحد الأقصى maxReworkPasses من إعدادات المحاكاة إذا كان مسموحاً بدورات إعادة عمل أكثر.',
      targetType: 'stage',
    });
  }

  // Package 5 (Items 4, 5, 14): Enforce CAD import integrity before running simulation
  const cadMeta = project.cadImportMeta;
  if (cadMeta) {
    if (
      (cadMeta.droppedItemCount ?? 0) > 0 &&
      cadMeta.acceptedDropCount !== cadMeta.droppedItemCount
    ) {
      issues.push({
        id: 'val_truncated_cad_import',
        severity: 'error',
        blocking: true,
        code: 'TRUNCATED_CAD_IMPORT',
        message: `CAD import truncated ${cadMeta.droppedItemCount} detected equipment item(s) out of ${cadMeta.totalDetectedItems ?? cadMeta.droppedItemCount}. Resolve the drop or explicitly accept the partial import in writing before running.`,
        messageAr: `استيراد المخطط الهندسي أسقط ${cadMeta.droppedItemCount} معدة من أصل ${cadMeta.totalDetectedItems ?? cadMeta.droppedItemCount}. أعد الاستيراد أو وافق كتابياً على الاستيراد الجزئي قبل تشغيل المحاكاة.`,
        recommendation: 'Re-import with corrected units/filters or record written acceptance of the partial import.',
        recommendationAr: 'أعد الاستيراد بوحدات صحيحة أو سجّل موافقة صريحة على الاستيراد الجزئي.',
        targetType: 'factory',
      });
    }
    if (cadMeta.unresolvedBlockRefs && cadMeta.unresolvedBlockRefs.length > 0) {
      const sampleRefs = cadMeta.unresolvedBlockRefs.slice(0, 6).join(', ');
      issues.push({
        id: 'val_unresolved_cad_blocks',
        severity: 'error',
        blocking: true,
        code: 'UNRESOLVED_CAD_BLOCKS',
        message: `DXF contains ${cadMeta.unresolvedBlockRefs.length} unresolvable block reference(s) (${sampleRefs}) with no matching BLOCK definition.`,
        messageAr: `ملف DXF يحتوي على ${cadMeta.unresolvedBlockRefs.length} بلوك غير معرّف (${sampleRefs}) بدون تعريف BLOCK مطابق.`,
        recommendation: 'Explode missing blocks in AutoCAD or re-export the DXF with its BLOCKS table intact.',
        recommendationAr: 'فجّر البلوكات الناقصة في أوتوكاد أو أعد تصدير ملف DXF مع جدول الـ BLOCKS الكامل.',
        targetType: 'factory',
      });
    }
    if (cadMeta.unscaledLayout) {
      issues.push({
        id: 'val_unscaled_cad_layout',
        severity: 'warning',
        blocking: false,
        code: 'UNSCALED_CAD_LAYOUT',
        message: `Layout is currently UNSCALED (${cadMeta.assumedScaleDescEn || 'assumed sheet scale'}). Confirm the drawing scale or unit before relying on dimensions or transit times.`,
        messageAr: `المخطط حالياً بدون مقياس رسم مؤكد (${cadMeta.assumedScaleDescAr || 'مقياس افتراضي'}). أكّد مقياس الرسم أو الوحدة قبل الاعتماد على الأبعاد أو أزمنة النقل.`,
        recommendation: 'Re-import with the exact drawing scale (e.g. 1:200, 1:500) or explicit drawing unit.',
        recommendationAr: 'أعد الاستيراد مع تحديد مقياس الرسم الفعلي (مثل 1:200 أو 1:500) أو الوحدة الهندسية.',
        targetType: 'factory',
      });
    }
  }

  // Item 26: Classify every engineering validation finding explicitly as blocking or advisory
  for (const issue of issues) {
    if (issue.blocking === undefined) {
      issue.blocking = issue.severity === 'error';
    }
  }

  return issues;
}

/**
 * Helper to check if a single conveyor fits a product cleanly.
 */
export function checkConveyorProductFit(conv: LayoutObject, prod?: ProductDefinition) {
  return evaluateConveyorPhysics(conv, prod);
}
