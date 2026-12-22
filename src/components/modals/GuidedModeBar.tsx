import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Play,
  AlertTriangle,
  ChevronRight,
  ChevronLeft,
  X,
  Eye,
  EyeOff,
  Sparkles,
  BarChart3,
  GitBranch,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { WorkspaceModuleId } from '../../types/project';

interface GuidedModeBarProps {
  open: boolean;
  simpleNav: boolean;
  onToggleSimpleNav: () => void;
  onClose: () => void;
}

export const CORE_SIMPLE_MODULES: ReadonlySet<WorkspaceModuleId> = new Set<WorkspaceModuleId>([
  'projects',
  'layout',
  'analytics',
  'decisionLab',
  'scenarios',
]);

export const GuidedModeBar: React.FC<GuidedModeBarProps> = ({
  open,
  simpleNav,
  onToggleSimpleNav,
  onClose,
}) => {
  const language = useAppStore((s) => s.language);
  const project = useAppStore((s) => s.project);
  const activeModule = useAppStore((s) => s.activeModule);
  const setActiveModule = useAppStore((s) => s.setActiveModule);
  const validationIssues = useAppStore((s) => s.validationIssues);
  const runFullShiftSimulation = useAppStore((s) => s.runFullShiftSimulation);
  const simRunning = useAppStore((s) => s.simSnapshot.status === 'running');

  const isAr = language === 'ar';
  const [stepIdx, setStepIdx] = useState(0);

  const errorCount = useMemo(
    () => validationIssues.filter((i) => i.severity === 'error').length,
    [validationIssues]
  );
  const warningCount = useMemo(
    () => validationIssues.filter((i) => i.severity === 'warning').length,
    [validationIssues]
  );
  const res = project.lastSimulationResult;

  const bottleneckInsight = useMemo(() => {
    if (!res) return null;
    const bnStage =
      res.stageAnalytics.find((s) => s.isBottleneck) ||
      res.stageAnalytics.find((s) => s.stageId === res.kpis.bottleneckStageId);
    if (!bnStage) return null;

    // Detect whether all core manufacturing stages share nearly identical theoretical cycle time
    const cycles = res.stageAnalytics
      .filter((s) => s.batchMode !== 'collect_batch')
      .map((s) => s.effectiveTheoreticalUnitCycleSec ?? s.configuredCycleTimeSec ?? 0)
      .filter((c) => c > 0);
    const minC = cycles.length > 0 ? Math.min(...cycles) : 0;
    const maxC = cycles.length > 0 ? Math.max(...cycles) : 0;
    const isBalancedCycleLine = cycles.length >= 2 && maxC > 0 && (maxC - minC) / maxC <= 0.05;

    const bnRes = (res.resourceAnalytics || []).find((r) => r.stageId === bnStage.stageId);
    const downMin = bnRes ? (bnRes.unplannedDowntimeSec || 0) / 60 : 0;
    const setupMin = bnRes ? (bnRes.setupTimeSec || 0) / 60 : 0;
    const bnCycle = bnStage.effectiveTheoreticalUnitCycleSec ?? bnStage.configuredCycleTimeSec ?? 0;

    let reasonEn = bnStage.bottleneckReasonDetail || '';
    let reasonAr = bnStage.bottleneckReasonDetailAr || '';

    if (isBalancedCycleLine && bnStage.bottleneckReasonCode === 'downtime') {
      reasonEn = `All stages share ~${bnCycle.toFixed(1)}s cycle time, so there is no fixed design bottleneck. In this run, ${bnStage.stageName} took ${downMin.toFixed(1)} min of random breakdowns (${bnRes?.failureCount ?? 0} stops), making it the dynamic bottleneck for this shift — run Monte Carlo in Decision Lab to see how the bottleneck shifts across 20 days.`;
      reasonAr = `كل المراحل تقريباً بنفس زمن الدورة (${bnCycle.toFixed(1)} ثانية)، لذلك مفيش اختناق تصميمي ثابت. في الوردية دي تحديداً، "${bnStage.stageName}" حصل عليها أعطال عشوائية مجموعها ${downMin.toFixed(1)} دقيقة (${bnRes?.failureCount ?? 0} توقفات)${setupMin > 0.5 ? ` + ${setupMin.toFixed(1)} د تغيير موديل` : ''}، فخنقت ما قبلها وجوّعت ما بعدها. شغّل Monte Carlo في مختبر القرارات عشان تشوف نقطة الخنق بتتحرك إزاي عبر 20 يوم.`;
    } else if (!reasonAr) {
      reasonAr = `نسبة التشغيل ${bnStage.utilizationPct.toFixed(1)}% | توقفات ${downMin.toFixed(1)} د | حجب ${bnStage.blockedPct.toFixed(1)}% | انتظار خامة ${bnStage.starvedPct.toFixed(1)}%.`;
      reasonEn = `Utilization ${bnStage.utilizationPct.toFixed(1)}% | Downtime ${downMin.toFixed(1)}m | Blocked ${bnStage.blockedPct.toFixed(1)}% | Starved ${bnStage.starvedPct.toFixed(1)}%.`;
    }

    return {
      stage: bnStage,
      downMin,
      setupMin,
      isBalancedCycleLine,
      reasonEn,
      reasonAr,
    };
  }, [res]);

  if (!open) return null;

  const hasCalibration = (project.calibrationHistory?.length ?? 0) >= 3;
  const hasScenarios = (project.scenarios?.length ?? 0) >= 2;

  const steps = [
    {
      id: 'validate',
      module: 'layout' as WorkspaceModuleId,
      icon: Layers,
      done: errorCount === 0 && project.stages.length > 0,
      shortTitle: isAr ? '1. فحص الخط' : '1. Check Line',
      headline: isAr
        ? 'تأكد إن رسم الخط وربط المراحل سليم بدون أخطاء'
        : 'Confirm your floor layout and stage routing have zero errors',
      body: isAr
        ? errorCount === 0
          ? `ممتاز! خطك جاهز (${project.stages.length} مراحل، ${project.layoutObjects.length} معدة، 0 أخطاء${warningCount > 0 ? ` و${warningCount} تنبيهات` : ''}). لو عاوز تختبر أرقامك بحساب الآلة الحاسبة الأول، تقدر تطفي الأعطال من اليمين قبل التشغيل.`
          : `يوجد ${errorCount} خطأ في تخطيط الخط. افتح شاشة التخطيط (Layout) وراجع صندوق التحقق الهندسي على اليمين لإصلاحها قبل المحاكاة.`
        : errorCount === 0
        ? `Ready! Your line has ${project.stages.length} stages, ${project.layoutObjects.length} floor items, and 0 validation errors. Tip: turn off breakdowns first for a pure calculator baseline check.`
        : `${errorCount} validation error(s) found. Open Layout and inspect the Engineering Validation card on the right before running.`,
      ctaLabel: isAr ? 'افتح شاشة التخطيط (Layout)' : 'Open Layout View',
      onCta: () => setActiveModule('layout'),
    },
    {
      id: 'simulate',
      module: 'layout' as WorkspaceModuleId,
      icon: Play,
      done: Boolean(res),
      shortTitle: isAr ? '2. تشغيل المحاكاة' : '2. Run Shift',
      headline: isAr
        ? 'شغّل وردية كاملة بضغطة واحدة لقياس الأداء الفعلي'
        : 'Run a full shift in one click to measure actual line output',
      body: isAr
        ? res
          ? `تم تشغيل المحاكاة! الإنتاج السليم: ${res.kpis.goodUnits.toLocaleString()} وحدة | كفاءة الخط OEE: ${(res.kpis.oeePct ?? 0).toFixed(1)}% | الإنتاج/ساعة: ${res.kpis.hourlyOutput.toFixed(1)}. يمكنك إعادة التشغيل في أي وقت بعد تعديل أي زمن أو وردية.`
          : 'اضغط على الزرار بالأسفل لتشغيل محاكاة الوردية بالكامل في أقل من ثانية وحساب الإنتاج والاختناقات والكفاءة.'
        : res
        ? `Simulation complete: ${res.kpis.goodUnits.toLocaleString()} good units | OEE ${(res.kpis.oeePct ?? 0).toFixed(1)}% | ${res.kpis.hourlyOutput.toFixed(1)} u/hr. Re-run anytime after changing cycle times or shift hours.`
        : 'Click below to run a full shift simulation in under a second and compute output, OEE, and bottlenecks.',
      ctaLabel: simRunning
        ? isAr
          ? 'جاري التشغيل...'
          : 'Running...'
        : isAr
        ? '▶ شغّل الوردية بالكامل الآن'
        : '▶ Run Full Shift Now',
      onCta: () => {
        runFullShiftSimulation();
        setStepIdx(2);
      },
    },
    {
      id: 'read',
      module: 'analytics' as WorkspaceModuleId,
      icon: BarChart3,
      done: Boolean(res) && activeModule === 'analytics',
      shortTitle: isAr ? '3. أهم 3 أرقام والخنق' : '3. Key KPIs & Bottleneck',
      headline: isAr
        ? 'ركّز على 3 أرقام فقط: الإنتاج السليم، OEE، وسبب نقطة الخنق'
        : 'Focus on just 3 metrics: Good Units, OEE %, and Bottleneck Cause',
      body: res
        ? isAr
          ? `الإنتاج السليم: ${res.kpis.goodUnits.toLocaleString()} | كفاءة OEE: ${(res.kpis.oeePct ?? 0).toFixed(1)}% | نقطة الخنق: ${res.kpis.bottleneckStageName || '-'}.`
          : `Good Units: ${res.kpis.goodUnits.toLocaleString()} | OEE: ${(res.kpis.oeePct ?? 0).toFixed(1)}% | Bottleneck: ${res.kpis.bottleneckStageName || '-'}.`
        : isAr
        ? 'شغّل المحاكاة في الخطوة 2 أولاً لتظهر أهم 3 أرقام وتفسير نقطة الخنق تلقائياً.'
        : 'Run the simulation in Step 2 first to unlock your 3 key KPIs and automatic bottleneck explanation.',
      ctaLabel: isAr ? 'افتح شاشة التحليلات (Analytics)' : 'Open Analytics',
      onCta: () => setActiveModule('analytics'),
    },
    {
      id: 'trust',
      module: 'decisionLab' as WorkspaceModuleId,
      icon: ShieldCheck,
      done: hasCalibration,
      shortTitle: isAr ? '4. تأكيد الصدق والمعايرة' : '4. Verify & Calibrate',
      headline: isAr
        ? 'إزاي تتأكد 100% إن الأرقام مطابقة لمصنعك الحقيقي؟'
        : 'How to prove the model matches your real factory floor',
      body: isAr
        ? 'افتح مختبر القرارات (Decision Lab): (1) شغّل Monte Carlo (20 تكرار) لمعرفة أسوأ يوم متوقع P10 والاختناق المتحرك، (2) ادخل تبويب Calibration وأدخل إنتاج آخر 5–7 أيام حقيقية من دفتر المصنع — لو الفرق ≤ 5% يديك البرنامج شهادة اعتماد رسمية.'
        : 'Open Decision Lab: (1) run Monte Carlo (20 runs) for realistic P10 risk & shifting bottlenecks, then (2) open the Calibration tab and enter 5–7 real shift logs — MAPE ≤ 5% certifies the model for real decisions.',
      ctaLabel: isAr ? 'افتح مختبر القرارات (Decision Lab)' : 'Open Decision Lab',
      onCta: () => setActiveModule('decisionLab'),
    },
    {
      id: 'decide',
      module: 'scenarios' as WorkspaceModuleId,
      icon: GitBranch,
      done: hasScenarios,
      shortTitle: isAr ? '5. اختبر قبل ما تصرف' : '5. Compare Scenarios',
      headline: isAr
        ? 'قارن الحلول (قبل التعديل vs بعد التعديل) قبل أي قرار مالي'
        : 'Compare Before vs. After scenarios before spending any CAPEX',
      body: isAr
        ? 'في شاشة السيناريوهات (Scenarios) أو محرك TOC Optimizer تقدر تقارن مثلاً: تقليل وقت تغيير البارات، تعديل الوردية، أو إضافة Buffer — وتشوف الزيادة في الإنتاج والعائد بالجنيه قبل ما تنفّذ على الأرض.'
        : 'Use Scenarios and the TOC Optimizer to test changeover reduction (SMED), shift hours, or buffer changes side-by-side with unit cost and payback ROI before changing anything on the floor.',
      ctaLabel: isAr ? 'افتح مقارنة السيناريوهات (Scenarios)' : 'Open Scenarios',
      onCta: () => setActiveModule('scenarios'),
    },
  ];

  const activeStep = steps[stepIdx];

  return (
    <div
      data-testid="guided-mode-bar"
      className="shrink-0 border-b border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/90 dark:bg-emerald-950/35 px-3 py-2 text-neutral-900 dark:text-neutral-100"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-emerald-200/70 dark:border-emerald-900/60">
        <div className="flex items-center gap-2 min-w-0">
          <Compass className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <span className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
            {isAr ? 'الوضع المرشد المبسط — 5 خطوات فقط' : 'Guided Consultant Mode — 5 Simple Steps'}
          </span>
          <div className="hidden md:flex items-center gap-1">
            {steps.map((s, idx) => {
              const selected = idx === stepIdx;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStepIdx(idx)}
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    selected
                      ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-neutral-950'
                      : s.done
                      ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-200/70'
                      : 'bg-white/80 dark:bg-neutral-900/70 text-neutral-600 dark:text-neutral-300 hover:bg-white'
                  }`}
                >
                  {s.done && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                  <span>{s.shortTitle}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleSimpleNav}
            title={
              isAr
                ? 'إخفاء التبويبات المتقدمة والاكتفاء بأهم 5 شاشات فقط'
                : 'Hide advanced tabs and keep only the 5 core screens'
            }
            className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              simpleNav
                ? 'border-emerald-600 bg-emerald-700 text-white dark:bg-emerald-500 dark:text-neutral-950'
                : 'border-emerald-300 dark:border-emerald-800 bg-white dark:bg-neutral-900 text-emerald-900 dark:text-emerald-200'
            }`}
          >
            {simpleNav ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
            <span>
              {simpleNav
                ? isAr
                  ? 'القائمة المبسطة: 5 شاشات'
                  : 'Simple Menu: 5 Tabs'
                : isAr
                ? 'كل التبويبات (13)'
                : 'All Tabs (13)'}
            </span>
          </button>

          <button
            type="button"
            onClick={onClose}
            title={isAr ? 'إغلاق الوضع المرشد' : 'Close Guided Mode'}
            className="p-1 rounded hover:bg-emerald-200/60 dark:hover:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Active Step Body */}
      <div className="mt-1.5 flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex-1 min-w-[240px] space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-900 dark:text-white">
            <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{activeStep.headline}</span>
          </div>
          <p className="text-[11px] leading-relaxed text-neutral-700 dark:text-neutral-300">
            {activeStep.body}
          </p>

          {/* Live Bottleneck Cause Explainer on Step 3 */}
          {stepIdx === 2 && bottleneckInsight && (
            <div className="mt-1 rounded border border-amber-300/80 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-950 dark:text-amber-100 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">
                  {isAr ? 'لماذا هذه المرحلة هي نقطة الخنق؟ ' : 'Why is this stage the bottleneck? '}
                </span>
                <span>{isAr ? bottleneckInsight.reasonAr : bottleneckInsight.reasonEn}</span>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 self-center">
          <button
            type="button"
            onClick={activeStep.onCta}
            disabled={simRunning && activeStep.id === 'simulate'}
            className="rounded bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-neutral-950 px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            {activeStep.ctaLabel}
          </button>

          <button
            type="button"
            disabled={stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            className="rounded border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-neutral-900 p-1.5 text-emerald-900 dark:text-emerald-200 disabled:opacity-40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
            title={isAr ? 'الخطوة السابقة' : 'Previous Step'}
          >
            {isAr ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            disabled={stepIdx === steps.length - 1}
            onClick={() => setStepIdx((i) => Math.min(steps.length - 1, i + 1))}
            className="rounded border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-neutral-900 p-1.5 text-emerald-900 dark:text-emerald-200 disabled:opacity-40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
            title={isAr ? 'الخطوة التالية' : 'Next Step'}
          >
            {isAr ? <ChevronLeft className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
};
