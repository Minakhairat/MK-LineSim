import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export const StaleResultsBanner: React.FC = () => {
  const resultsStale = useAppStore((s) => s.resultsStale);
  const simWorkerBusy = useAppStore((s) => s.simWorkerBusy);
  const runFullShiftSimulation = useAppStore((s) => s.runFullShiftSimulation);
  const language = useAppStore((s) => s.language);
  const hasAnyResult = useAppStore((s) => Boolean(s.simSnapshot.result || s.project.lastSimulationResult));

  if (!resultsStale || !hasAnyResult) return null;

  const isAr = language === 'ar';

  return (
    <div
      role="alert"
      data-testid="stale-results-banner"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border-2 border-amber-500 bg-amber-50 dark:bg-amber-950/60 px-3 py-2 text-xs text-amber-950 dark:text-amber-100 shadow-xs"
    >
      <div className="flex items-start gap-2 min-w-0 flex-1">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div className="leading-snug">
          <span className="font-bold">
            {isAr ? 'تنبيه — نتائج قديمة (غير محدثة): ' : 'Stale Results Warning: '}
          </span>
          <span>
            {isAr
              ? 'تم تعديل المصنع أو المخطط بعد آخر تشغيل للمحاكاة. الأرقام ومؤشرات الأداء المعروضة تخص النسخة السابقة — أعد تشغيل المحاكاة قبل اعتماد أي رقم أو تقرير.'
              : 'The layout, factory size, or parameters were edited after the last simulation run. KPIs shown below belong to a previous version — re-run simulation before relying on or exporting these figures.'}
          </span>
        </div>
      </div>
      <button
        type="button"
        data-testid="btn-rerun-stale-sim"
        disabled={simWorkerBusy}
        onClick={() => void runFullShiftSimulation()}
        className="flex items-center gap-1.5 rounded bg-amber-600 hover:bg-amber-700 disabled:opacity-50 px-3 py-1.5 text-[11px] font-bold text-white shrink-0 cursor-pointer transition-colors"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${simWorkerBusy ? 'animate-spin' : ''}`} />
        <span>{isAr ? 'إعادة تشغيل المحاكاة الآن' : 'Re-run Simulation Now'}</span>
      </button>
    </div>
  );
};
