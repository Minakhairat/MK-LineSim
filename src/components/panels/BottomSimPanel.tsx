import { isStalledResult, stallLocationNames } from '../../utils/units';
import React, { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  FastForward,
  Link2,
  Pause,
  Play,
  RotateCcw,
  Square,
  StepForward,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { formatDuration } from '../../utils/units';
import { getT } from '../../i18n/translations';

export const BottomSimPanel: React.FC = () => {
  const project = useAppStore((s) => s.project);
  const simSnapshot = useAppStore((s) => s.simSnapshot);
  const simWorkerBusy = useAppStore((s) => s.simWorkerBusy);
  const simWorkerProgressPct = useAppStore((s) => s.simWorkerProgressPct);
  const resultsStale = useAppStore((s) => s.resultsStale);
  const simBlockedError = useAppStore((s) => s.simBlockedError);
  const clearSimBlockedError = useAppStore((s) => s.clearSimBlockedError);
  const setActiveModule = useAppStore((s) => s.setActiveModule);
  const language = useAppStore((s) => s.language);

  const startSimulation = useAppStore((s) => s.startSimulation);
  const pauseSimulation = useAppStore((s) => s.pauseSimulation);
  const resumeSimulation = useAppStore((s) => s.resumeSimulation);
  const stopSimulation = useAppStore((s) => s.stopSimulation);
  const resetSimulation = useAppStore((s) => s.resetSimulation);
  const stepSimulationEvent = useAppStore((s) => s.stepSimulationEvent);
  const runFullShiftSimulation = useAppStore((s) => s.runFullShiftSimulation);
  const cancelFullShiftSimulation = useAppStore((s) => s.cancelFullShiftSimulation);
  const updateSimConfig = useAppStore((s) => s.updateSimConfig);
  const autoWireForSimulation = useAppStore((s) => s.autoWireForSimulation);
  const pendingSimCheckpoint = useAppStore((s) => s.pendingSimCheckpoint);
  const resumeFromCheckpoint = useAppStore((s) => s.resumeFromCheckpoint);
  const dismissSimCheckpoint = useAppStore((s) => s.dismissSimCheckpoint);

  const [logOpen, setLogOpen] = useState(false);
  const [eventFilter, setEventFilter] = useState<string>('ALL');

  const t = getT(language);
  const isAr = language === 'ar';
  const needsAutoWire =
    project.layoutObjects.some((o) => o.kind === 'conveyor' || o.kind === 'workstation' || o.kind === 'machine') &&
    (project.stages.length === 0 || (project.products[0]?.routeStageIds.length ?? 0) === 0);
  const duration = Math.max(1, project.simulationConfig.durationSec);
  const progressPct = Math.min(100, (simSnapshot.clockSec / duration) * 100);
  const kpis = simSnapshot.result?.kpis;

  const filteredEvents =
    eventFilter === 'ALL'
      ? simSnapshot.recentEvents
      : simSnapshot.recentEvents.filter((e) => e.type === eventFilter);

  return (
    <div className="flex flex-col border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
      {/* Item 29: Resume Interrupted Run Checkpoint Banner */}
      {pendingSimCheckpoint &&
        pendingSimCheckpoint.projectId === project.id &&
        pendingSimCheckpoint.clockSec > 0 &&
        simSnapshot.clockSec === 0 && (
          <div
            data-testid="sim-checkpoint-banner"
            className="flex flex-wrap items-center justify-between gap-2 bg-sky-50 dark:bg-sky-950/60 border-b border-sky-300 dark:border-sky-800 px-3 py-1.5 text-xs text-sky-950 dark:text-sky-100"
          >
            <span className="font-medium">
              {isAr
                ? `تم حفظ نقطة استئناف عند ${formatDuration(pendingSimCheckpoint.clockSec)} قبل التحديث — يمكنك استكمال التشغيل.`
                : `Interrupted run checkpoint saved at ${formatDuration(pendingSimCheckpoint.clockSec)} before refresh.`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="resume-checkpoint-btn"
                onClick={resumeFromCheckpoint}
                className="rounded bg-sky-600 hover:bg-sky-700 px-2.5 py-1 text-[11px] font-semibold text-white min-h-[36px] sm:min-h-0"
              >
                {isAr ? 'استئناف من نقطة الحفظ' : 'Resume Checkpoint'}
              </button>
              <button
                type="button"
                onClick={dismissSimCheckpoint}
                className="rounded border border-sky-300 dark:border-sky-700 px-2 py-1 text-[11px] font-medium hover:bg-sky-100 dark:hover:bg-sky-900 min-h-[36px] sm:min-h-0"
              >
                {isAr ? 'تجاهل' : 'Dismiss'}
              </button>
            </div>
          </div>
        )}

      {/* Blocking Simulation Error Dialog (e.g. unrouted product) */}
      {simBlockedError && (
        <div
          role="alertdialog"
          aria-modal="true"
          data-testid="sim-blocked-dialog"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md rounded-xl border border-red-300 dark:border-red-800 bg-white dark:bg-neutral-900 p-4 shadow-2xl space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-red-700 dark:text-red-400">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h3 className="text-sm font-bold">
                  {isAr ? simBlockedError.titleAr : simBlockedError.titleEn}
                </h3>
              </div>
              <button
                type="button"
                onClick={clearSimBlockedError}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-200">
              {isAr ? simBlockedError.detailAr : simBlockedError.detailEn}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {simBlockedError.targetType === 'product' && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveModule('products');
                    clearSimBlockedError();
                  }}
                  className="rounded bg-red-600 hover:bg-red-700 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  {isAr ? 'فتح صفحة المنتجات لتعيين المسار' : 'Open Products & Assign Route'}
                </button>
              )}
              {(simBlockedError.targetType === 'stage' || simBlockedError.targetType === 'equipment') &&
                (project.layoutObjects.some(
                  (o) => o.kind === 'machine' || o.kind === 'workstation' || o.kind === 'conveyor'
                ) ? (
                  <button
                    type="button"
                    data-testid="blocked-dialog-autowire"
                    onClick={() => {
                      useAppStore.getState().autoFixIssues();
                      clearSimBlockedError();
                    }}
                    className="rounded bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    {isAr ? 'ربط تلقائي للخط (Auto-Wire Line)' : 'Auto-Wire Line'}
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="blocked-dialog-open-layout"
                    onClick={() => {
                      setActiveModule('layout');
                      clearSimBlockedError();
                    }}
                    className="rounded bg-red-600 hover:bg-red-700 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    {isAr ? 'فتح التخطيط والمعدات' : 'Open Layout & Equipment'}
                  </button>
                ))}
              <button
                type="button"
                onClick={() => {
                  setActiveModule('validation');
                  clearSimBlockedError();
                }}
                className="rounded border border-neutral-300 dark:border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-800 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                {isAr ? 'فتح التحقق الهندسي' : 'Open Validation'}
              </button>
              <button
                type="button"
                onClick={clearSimBlockedError}
                className="rounded border border-neutral-300 dark:border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                {isAr ? 'إغلاق' : 'Dismiss'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Expandable Event Log Drawer */}
      {logOpen && (
        <div className="h-44 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 flex flex-col">
          <div className="flex items-center justify-between px-4 py-1.5 border-b border-neutral-200 dark:border-neutral-800">
            <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
              {t.labels.eventLog} ({simSnapshot.totalEventsExecuted})
            </span>
            <select
              aria-label={isAr ? 'تصفية نوع الحدث' : 'Filter simulation event type'}
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value)}
              className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-0.5 text-[11px]"
            >
              <option value="ALL">{t.labels.allEventTypes}</option>
              <option value="ProductCreated">ProductCreated</option>
              <option value="ProductArrived">ProductArrived</option>
              <option value="WorkerAssigned">WorkerAssigned</option>
              <option value="ProcessingStarted">ProcessingStarted</option>
              <option value="ProcessingCompleted">ProcessingCompleted</option>
              <option value="ProductTransferred">ProductTransferred</option>
              <option value="BufferFull">BufferFull</option>
              <option value="BreakdownStarted">BreakdownStarted</option>
              <option value="ProductScrapped">ProductScrapped</option>
              <option value="ProductCompleted">ProductCompleted</option>
            </select>
          </div>
          <div className="flex-1 overflow-auto px-3 sm:px-4 py-1 font-mono-tabular text-[11px]">
            {filteredEvents.length === 0 ? (
              <div className="py-6 text-center text-neutral-500">
                {t.labels.noEventsYet}
              </div>
            ) : (
              [...filteredEvents].reverse().map((ev) => (
                <div
                  key={ev.seq}
                  className="grid min-w-[440px] grid-cols-[70px_145px_1fr] gap-3 py-0.5 border-b border-neutral-200/50 dark:border-neutral-800/50 text-neutral-700 dark:text-neutral-300"
                >
                  <span className="text-neutral-500">{formatDuration(ev.timestamp)}</span>
                  <span className="font-semibold text-neutral-900 dark:text-neutral-100">{ev.type}</span>
                  <span className="truncate">{ev.details}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {resultsStale && (simSnapshot.result || project.lastSimulationResult) && (
        <div
          data-testid="bottom-stale-indicator"
          className="flex items-center justify-between gap-2 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-300 dark:border-amber-800 px-3 py-1 text-[11px] text-amber-900 dark:text-amber-100"
        >
          <span className="truncate font-medium">
            {language === 'ar'
              ? '⚠ تم تعديل المخطط — النتائج المعروضة من تشغيل سابق.'
              : '⚠ Model edited — KPIs shown are from a previous run.'}
          </span>
          <button
            type="button"
            disabled={simWorkerBusy}
            onClick={() => void runFullShiftSimulation()}
            className="rounded bg-amber-600 hover:bg-amber-700 px-2 py-0.5 text-[10px] font-bold text-white shrink-0"
          >
            {language === 'ar' ? 'إعادة التشغيل' : 'Re-run'}
          </button>
        </div>
      )}

      {/* Primary Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 px-2.5 sm:px-4 py-1.5 sm:py-2">
        {/* Simulation transport buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          {simSnapshot.status === 'idle' || simSnapshot.status === 'completed' ? (
            <button
              onClick={startSimulation}
              className="flex items-center justify-center gap-1 rounded bg-red-600 px-3 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{t.actions.start}</span>
            </button>
          ) : simSnapshot.status === 'running' ? (
            <button
              onClick={pauseSimulation}
              className="flex items-center justify-center gap-1 rounded bg-neutral-900 dark:bg-neutral-100 px-3 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-medium text-white dark:text-neutral-900 whitespace-nowrap shrink-0"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>{t.actions.pause}</span>
            </button>
          ) : (
            <button
              onClick={resumeSimulation}
              className="flex items-center justify-center gap-1 rounded bg-red-600 px-3 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{t.actions.resume}</span>
            </button>
          )}

          <button
            onClick={stepSimulationEvent}
            title={t.actions.step}
            aria-label={t.actions.step}
            className="flex items-center justify-center gap-1 rounded border border-neutral-300 dark:border-neutral-700 px-2.5 py-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
          >
            <StepForward className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t.actions.step}</span>
          </button>

          <button
            onClick={stopSimulation}
            disabled={simSnapshot.status === 'idle'}
            title={t.actions.stop}
            aria-label={t.actions.stop}
            className="flex items-center justify-center p-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 rounded border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
          >
            <Square className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={resetSimulation}
            title={t.actions.reset}
            aria-label={t.actions.reset}
            className="flex items-center justify-center p-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 rounded border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => runFullShiftSimulation()}
            disabled={simWorkerBusy}
            title={t.actions.runFullShift}
            aria-label={t.actions.runFullShift}
            className="flex items-center justify-center gap-1 rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 px-2.5 py-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-xs font-medium text-neutral-800 dark:text-neutral-100 hover:bg-neutral-200 dark:hover:bg-neutral-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FastForward className="w-3.5 h-3.5 text-red-600" />
            <span className="hidden md:inline">
              {simWorkerBusy
                ? `${t.actions.computing} ${simWorkerProgressPct}%`
                : t.actions.runFullShift}
            </span>
          </button>

          {simWorkerBusy && (
            <button
              onClick={cancelFullShiftSimulation}
              title={t.labels.cancelWorkerSim}
              aria-label={t.labels.cancelWorkerSim}
              className="flex items-center justify-center gap-1 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-2 py-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.labels.cancelWorkerSim}</span>
            </button>
          )}

          {needsAutoWire && (
            <button
              onClick={() => autoWireForSimulation()}
              className="flex items-center justify-center gap-1 rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-100 whitespace-nowrap shrink-0"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.actions.autoWire}</span>
            </button>
          )}

          <select
            aria-label={isAr ? 'سرعة المحاكاة' : 'Simulation speed multiplier'}
            value={project.simulationConfig.speedMultiplier}
            onChange={(e) => updateSimConfig({ speedMultiplier: Number(e.target.value) })}
            className="rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-mono-tabular"
            title={t.labels.speedMultiplier}
          >
            <option value={1}>{language === 'ar' ? '1× حقيقي' : '1× Real'}</option>
            <option value={10}>10×</option>
            <option value={30}>30×</option>
            <option value={60}>60×</option>
            <option value={150}>150×</option>
            <option value={400}>400×</option>
          </select>
        </div>

        {/* Timeline Scrub / Clock — never clipped on 390px mobile */}
        <div className="flex flex-1 items-center gap-2 sm:gap-3 min-w-[125px] max-w-md">
          <span
            data-testid="sim-clock-display"
            className="text-[11px] sm:text-xs font-mono-tabular text-neutral-700 dark:text-neutral-200 whitespace-nowrap shrink-0"
          >
            {formatDuration(simSnapshot.clockSec)} / {formatDuration(duration)}
          </span>
          <div className="h-2 flex-1 min-w-[16px] overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800 hidden sm:block">
            <div
              className="h-full bg-red-600 transition-all duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span className="hidden sm:inline text-[11px] font-medium text-neutral-600 dark:text-neutral-400 whitespace-nowrap shrink-0">
            {simSnapshot.onBreak
              ? t.simStatus.onBreak
              : t.simStatus[simSnapshot.status] || simSnapshot.status}
          </span>
        </div>

        {/* Live KPI summary & Event Log Toggle */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-4 text-xs font-mono-tabular">
          <div className="flex items-center gap-2 sm:gap-3 text-neutral-700 dark:text-neutral-300">
            <span>
              {t.labels.good}: <strong className="text-neutral-950 dark:text-white">{kpis?.goodUnits ?? 0}</strong>
            </span>
            <span>
              {t.labels.wip}: <strong className="text-neutral-950 dark:text-white">{simSnapshot.products.length}</strong>
            </span>
            {isStalledResult(simSnapshot.result) ? (
              <span className="hidden xl:inline text-amber-700 dark:text-amber-400">
                {language === 'ar' ? 'موقع التعليق' : 'Stall location'}: <strong>{stallLocationNames(simSnapshot.result) || '—'}</strong>
              </span>
            ) : (
              kpis?.bottleneckStageName && (
                <span className="hidden xl:inline text-amber-700 dark:text-amber-400">
                  {t.labels.bottleneck}: <strong>{kpis.bottleneckStageName}</strong>
                </span>
              )
            )}
          </div>
          <button
            onClick={() => setLogOpen(!logOpen)}
            aria-label={t.labels.events}
            className="flex items-center justify-center gap-1 rounded border border-neutral-300 dark:border-neutral-700 px-2.5 py-1 min-h-[44px] sm:min-h-0 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
          >
            {logOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{t.labels.events}</span>
            <span>({simSnapshot.totalEventsExecuted})</span>
          </button>
        </div>
      </div>
    </div>
  );
};
