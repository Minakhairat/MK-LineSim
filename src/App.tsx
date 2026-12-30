import React, { Suspense, useEffect, useRef } from 'react';
import { betaLimitsText } from './utils/betaLimits';
import { projectJsonText } from './utils/importNotes';
import { APP_VERSION } from './utils/appVersion';
import {
  Activity,
  BarChart3,
  Box,
  Camera,
  ChevronDown,
  ClipboardCheck,
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Compass,
  Cpu,
  Download,
  Factory,
  FileText,
  FolderKanban,
  GitBranch,
  HelpCircle,
  Layers,
  Maximize2,
  Menu,
  Minimize2,
  Moon,
  MoreVertical,
  Package,
  Phone,
  PlayCircle,
  Redo2,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Undo2,
  Upload,
  Users,
  Video,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { useAppStore } from './store/useAppStore';
import { getT } from './i18n/translations';
import { CameraPreset, WorkspaceModuleId } from './types/project';
import { Workspace2D } from './components/workspace/Workspace2D';
import { PropertiesPanel } from './components/panels/PropertiesPanel';
import { BottomSimPanel } from './components/panels/BottomSimPanel';
import { ProjectsModule } from './components/modules/ProjectsModule';
import { FactoryModule } from './components/modules/FactoryModule';
import { EquipmentModule, LayoutModule } from './components/modules/LayoutEquipmentModule';
import {
  ProcessesModule,
  ProductsModule,
} from './components/modules/ProductProcessWorkforceModule';
import { WorkforceModule } from './components/modules/WorkforceModule';
import { SimulationInspectorModule } from './components/modules/SimulationInspectorModule';
import { CORE_SIMPLE_MODULES, GuidedModeBar } from './components/modals/GuidedModeBar';
import {
  captureViewportPng,
  downloadBlob,
  downloadDataUrl,
  sanitizeFilename,
  ViewportVideoRecorder,
} from './utils/mediaCapture';
import { PWAInstallButton } from './components/pwa/PWAInstallButton';
import { OfflineIndicator } from './components/pwa/OfflineIndicator';

// Item 32: Route/modal-level code splitting — Three.js, PDF.js, jsPDF, Chart.js & CAD importers load strictly on demand!
const Workspace3D = React.lazy(() =>
  import('./components/workspace/Workspace3D').then((m) => ({ default: m.Workspace3D }))
);
const FlowchartRoutingCanvas = React.lazy(() =>
  import('./components/workspace/FlowchartRoutingCanvas').then((m) => ({
    default: m.FlowchartRoutingCanvas,
  }))
);
const AnalyticsModule = React.lazy(() =>
  import('./components/modules/AnalyticsModule').then((m) => ({ default: m.AnalyticsModule }))
);
const ScenariosModule = React.lazy(() =>
  import('./components/modules/ScenariosModule').then((m) => ({ default: m.ScenariosModule }))
);
const ReportsModule = React.lazy(() =>
  import('./components/modules/ReportsModule').then((m) => ({ default: m.ReportsModule }))
);
const EngineeringValidationCenterModule = React.lazy(() =>
  import('./components/modules/EngineeringValidationCenterModule').then((m) => ({
    default: m.EngineeringValidationCenterModule,
  }))
);
const DecisionLabModule = React.lazy(() =>
  import('./components/modules/DecisionLabModule').then((m) => ({ default: m.DecisionLabModule }))
);
const HelpGuideModal = React.lazy(() =>
  import('./components/modals/HelpGuideModal').then((m) => ({ default: m.HelpGuideModal }))
);
const AiLineArchitectModal = React.lazy(() =>
  import('./components/modals/AiLineArchitectModal').then((m) => ({
    default: m.AiLineArchitectModal,
  }))
);

export default function App() {
  const initialized = useAppStore((s) => s.initialized);
  const project = useAppStore((s) => s.project);
  const activeModule = useAppStore((s) => s.activeModule);
  const viewportMode = useAppStore((s) => s.viewportMode);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const visualVariant = useAppStore((s) => s.visualVariant);
  const isFullscreen = useAppStore((s) => s.isFullscreen);
  const walkMode3D = useAppStore((s) => s.walkMode3D);
  const selection = useAppStore((s) => s.selection);
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const saveStatus = useAppStore((s) => s.saveStatus);
  const undoCount = useAppStore((s) => s.undoStack.length);
  const redoCount = useAppStore((s) => s.redoStack.length);
  const toastMessage = useAppStore((s) => s.toastMessage);
  const validationIssues = useAppStore((s) => s.validationIssues);
  const capture3DPng = useAppStore((s) => s.capture3DPng);
  const simStatus = useAppStore((s) => s.simSnapshot.status);
  const simClockSec = useAppStore((s) => s.simSnapshot.clockSec);
  const simWorkerBusy = useAppStore((s) => s.simWorkerBusy);

  const bootstrap = useAppStore((s) => s.bootstrap);
  const setActiveModule = useAppStore((s) => s.setActiveModule);
  const setViewportMode = useAppStore((s) => s.setViewportMode);
  const setCameraPreset = useAppStore((s) => s.setCameraPreset);
  const setVisualVariant = useAppStore((s) => s.setVisualVariant);
  const toggleFullscreen = useAppStore((s) => s.toggleFullscreen);
  const setFullscreen = useAppStore((s) => s.setFullscreen);
  const handleToggleFullscreen = React.useCallback(() => {
    const next = !useAppStore.getState().isFullscreen;
    toggleFullscreen();
    try {
      if (next) {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          void document.documentElement.requestFullscreen().catch(() => {});
        }
      } else if (document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {});
      }
    } catch {
      // Ignore environments that block native Fullscreen API
    }
  }, [toggleFullscreen]);
  const setTheme = useAppStore((s) => s.setTheme);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const saveCurrentProject = useAppStore((s) => s.saveCurrentProject);
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const copySelectedObjects = useAppStore((s) => s.copySelectedObjects);
  const pasteClipboardObjects = useAppStore((s) => s.pasteClipboardObjects);
  const deleteSelectedObjects = useAppStore((s) => s.deleteSelectedObjects);
  const importProjectJson = useAppStore((s) => s.importProjectJson);
  const exportProjectCad = useAppStore((s) => s.exportProjectCad);
  const setToast = useAppStore((s) => s.setToast);
  const clearSelection = useAppStore((s) => s.clearSelection);

  const [sidebarDrawerOpen, setSidebarDrawerOpen] = React.useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 768
  );
  const [mobilePropsOpen, setMobilePropsOpen] = React.useState(false);
  const [guideOpen, setGuideOpen] = React.useState(false);
  const guidedModeOpen = useAppStore((s) => s.guidedModeOpen);
  const setGuidedModeOpen = useAppStore((s) => s.setGuidedModeOpen);
  const [aiArchitectOpen, setAiArchitectOpen] = React.useState(false);
  const [simpleNavEnabled, setSimpleNavEnabled] = React.useState(true);
  const [cadMenuOpen, setCadMenuOpen] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [isRecording, setIsRecording] = React.useState(false);
  const [recSeconds, setRecSeconds] = React.useState(0);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const cadMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const recorderRef = useRef<ViewportVideoRecorder | null>(null);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // Item 29: Warn before page refresh / close if a simulation run is in progress
  useEffect(() => {
    const runInProgress =
      simWorkerBusy || simStatus === 'running' || (simStatus === 'paused' && simClockSec > 0);
    if (!runInProgress) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [simWorkerBusy, simStatus, simClockSec]);

  // Recording elapsed timer
  useEffect(() => {
    if (!isRecording) {
      setRecSeconds(0);
      return;
    }
    const id = window.setInterval(() => {
      setRecSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Ensure active video recorder is stopped cleanly on unmount
  useEffect(() => {
    return () => {
      if (recorderRef.current) {
        void recorderRef.current.stop();
        recorderRef.current = null;
      }
    };
  }, []);

  // Close CAD / mobile overflow dropdowns on outside click
  useEffect(() => {
    if (!cadMenuOpen && !mobileMenuOpen) return;
    const onMouseDown = (ev: MouseEvent) => {
      if (cadMenuOpen && cadMenuRef.current && !cadMenuRef.current.contains(ev.target as Node)) {
        setCadMenuOpen(false);
      }
      if (mobileMenuOpen && mobileMenuRef.current && !mobileMenuRef.current.contains(ev.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [cadMenuOpen, mobileMenuOpen]);

  // Global keyboard shortcuts (including Esc to exit fullscreen or close CAD menu)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && cadMenuOpen) {
        setCadMenuOpen(false);
        return;
      }
      if (e.key === 'Escape' && useAppStore.getState().isFullscreen) {
        e.preventDefault();
        setFullscreen(false);
        try {
          if (document.fullscreenElement && document.exitFullscreen) {
            void document.exitFullscreen().catch(() => {});
          }
        } catch {
          // ignore
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isInput) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveCurrentProject();
      } else if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        copySelectedObjects();
      } else if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        pasteClipboardObjects();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedObjects();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    undo,
    redo,
    saveCurrentProject,
    copySelectedObjects,
    pasteClipboardObjects,
    deleteSelectedObjects,
    setFullscreen,
    cadMenuOpen,
  ]);

  const t = getT(language);
  const isAr = language === 'ar';

  const navItems: Array<{ id: WorkspaceModuleId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'projects', label: t.modules.projects, icon: FolderKanban },
    { id: 'factory', label: t.modules.factory, icon: Factory },
    { id: 'layout', label: t.modules.layout, icon: Layers },
    { id: 'equipment', label: t.modules.equipment, icon: Wrench },
    { id: 'products', label: t.modules.products, icon: Package },
    { id: 'processes', label: t.modules.processes, icon: Cpu },
    { id: 'workforce', label: t.modules.workforce, icon: Users },
    { id: 'simulation', label: t.modules.simulation, icon: PlayCircle },
    { id: 'analytics', label: t.modules.analytics, icon: BarChart3 },
    { id: 'decisionLab', label: t.modules.decisionLab, icon: Sparkles },
    { id: 'scenarios', label: t.modules.scenarios, icon: GitBranch },
    { id: 'reports', label: t.modules.reports, icon: FileText },
    { id: 'validation', label: t.modules.validation, icon: ClipboardCheck },
  ];

  const visibleNavItems =
    guidedModeOpen && simpleNavEnabled
      ? navItems.filter((item) => CORE_SIMPLE_MODULES.has(item.id) || item.id === activeModule)
      : navItems;

  const isFullPageModule =
    activeModule === 'analytics' ||
    activeModule === 'decisionLab' ||
    activeModule === 'scenarios' ||
    activeModule === 'reports' ||
    activeModule === 'validation';

  const has3DMounted =
    !isFullPageModule &&
    (viewportMode === '3d' || viewportMode === 'split' || viewportMode === 'simulation');

  // Keep live simulation advancing smoothly in 2D / Flowchart / Analytics modes when Workspace3D is unmounted
  useEffect(() => {
    if (simStatus !== 'running' || has3DMounted) return;
    let rafId = 0;
    let lastTime = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      const st = useAppStore.getState();
      if (st.simSnapshot.status === 'running') {
        st.tickSimulation(dt);
        rafId = requestAnimationFrame(step);
      }
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [simStatus, has3DMounted]);

  const handleQuickExportJson = () => {
    const blob = new Blob([projectJsonText(project)], { type: 'application/json' });
    downloadBlob(blob, `${sanitizeFilename(project.name)}_linesim.json`);
    setToast(isAr ? 'تم تصدير ملف المشروع JSON' : 'Exported Project JSON', 'success');
  };

  const handleCapturePhoto = async () => {
    const snap = await captureViewportPng(viewportMode, capture3DPng, theme === 'dark');
    if (!snap) {
      setToast(
        isAr ? 'تعذر التقاط صورة في هذا الوضع حالياً.' : 'Unable to capture snapshot in this viewport mode.',
        'error'
      );
      return;
    }
    downloadDataUrl(snap.dataUrl, `${sanitizeFilename(project.name)}_${snap.suffix}.png`);
    setToast(
      isAr ? 'تم التقاط وحفظ صورة حية عالية الدقة (PNG)' : 'Captured and downloaded live PNG snapshot',
      'success'
    );
  };

  const handleToggleRecording = async () => {
    if (isRecording && recorderRef.current) {
      const blob = await recorderRef.current.stop();
      recorderRef.current = null;
      setIsRecording(false);
      if (blob && blob.size > 0) {
        downloadBlob(blob, `${sanitizeFilename(project.name)}_simulation_${Date.now()}.webm`);
        setToast(
          isAr ? 'تم حفظ فيديو المحاكاة الحي (WebM)' : 'Live simulation video saved (WebM)',
          'success'
        );
      } else {
        setToast(isAr ? 'لم يتم التقاط إطارات فيديو كافية.' : 'No video frames captured.', 'error');
      }
      return;
    }

    if (viewportMode === 'flowchart') {
      setToast(
        isAr
          ? 'انتقل إلى عرض 2D أو 3D أو المحاكاة الحية لتسجيل الفيديو.'
          : 'Switch to 2D, 3D, Split, or Simulation view to record live video.',
        'info'
      );
      return;
    }

    try {
      const rec = new ViewportVideoRecorder(() => useAppStore.getState().viewportMode, theme === 'dark');
      rec.start();
      recorderRef.current = rec;
      setIsRecording(true);
      setToast(
        isAr ? 'بدأ تسجيل الفيديو الحي للمحاكاة…' : 'Live video recording started…',
        'info'
      );
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Video recording failed', 'error');
    }
  };

  if (!initialized) {
    return (
      <div className="flex h-[100dvh] w-screen items-center justify-center bg-neutral-50 dark:bg-neutral-950 text-sm text-neutral-600 dark:text-neutral-300">
        {isAr ? 'جارٍ تحميل مساحة عمل MK LineSim…' : 'Loading MK LineSim workspace…'}
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
      {/* Top Engineering Toolbar (hidden in Fullscreen mode) */}
      {!isFullscreen && (
        <header className="pt-safe flex min-h-12 shrink-0 items-center justify-between gap-1.5 sm:gap-4 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-2 sm:px-3">
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarDrawerOpen((v) => !v)}
              className="flex items-center justify-center p-2 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 md:hidden shrink-0"
              title={isAr ? 'فتح/إغلاق القائمة' : 'Toggle Menu'}
              aria-label={isAr ? 'فتح/إغلاق القائمة' : 'Toggle Menu'}
            >
              <Menu className="w-4 h-4" />
            </button>
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                setActiveModule('layout');
              }}
              className="flex items-center gap-1.5 sm:gap-2 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 whitespace-nowrap shrink-0 group"
              title={`${t.brand} — ${t.appName}`}
            >
              <img
                src={`${import.meta.env.BASE_URL}favicon.svg`}
                alt="MK LineSim"
                className="h-7 w-7 rounded shadow-xs shrink-0 transition-transform group-hover:scale-105"
              />
              <span className="text-xs sm:text-sm font-bold tracking-tight text-neutral-950 dark:text-white" dir="ltr">
                {t.appName}
              </span>
            </a>
            <span className="hidden md:inline text-neutral-300 dark:text-neutral-700">|</span>
            <span className="hidden lg:inline truncate text-xs font-medium text-neutral-700 dark:text-neutral-300 max-w-[200px]">
              {project.name}
            </span>
          </div>

          {/* Engineering Edit & IO Actions */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              onClick={() => saveCurrentProject()}
              title={t.actions.save}
              aria-label={t.actions.save}
              className="flex items-center justify-center gap-1 rounded border border-neutral-300 dark:border-neutral-700 px-2 sm:px-2.5 py-1 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5 text-red-600" />
              <span className="hidden sm:inline">
                {saveStatus === 'saving' ? t.actions.saving : saveStatus === 'saved' ? t.actions.saved : t.actions.save}
              </span>
            </button>

            <button
              onClick={undo}
              disabled={undoCount === 0}
              title={`${t.actions.undo} (Ctrl+Z)`}
              className="hidden sm:inline-flex p-1.5 rounded border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-35 shrink-0"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={redo}
              disabled={redoCount === 0}
              title={`${t.actions.redo} (Ctrl+Y)`}
              className="hidden sm:inline-flex p-1.5 rounded border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-35 shrink-0"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={copySelectedObjects}
              title={`${t.actions.copy} (Ctrl+C)`}
              className="hidden md:inline-flex p-1.5 rounded border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
            >
              <ClipboardCopy className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={pasteClipboardObjects}
              title={`${t.actions.paste} (Ctrl+V)`}
              className="hidden md:inline-flex p-1.5 rounded border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => importInputRef.current?.click()}
              title={t.actions.importJson}
              className="hidden md:flex items-center gap-1 rounded border border-neutral-200 dark:border-neutral-800 px-2 py-1 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{t.actions.importJson}</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) await importProjectJson(await f.text());
                e.target.value = '';
              }}
              className="hidden"
            />

            <button
              onClick={handleQuickExportJson}
              title={t.actions.exportJson}
              className="hidden md:flex items-center gap-1 rounded border border-neutral-200 dark:border-neutral-800 px-2 py-1 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{t.actions.exportJson}</span>
            </button>

            {/* Top Toolbar CAD Export Button & Menu (Desktop sm+) */}
            <div ref={cadMenuRef} className="relative hidden sm:block shrink-0">
              <button
                type="button"
                onClick={() => setCadMenuOpen((v) => !v)}
                title={t.actions.cadMenuTitle}
                className={`flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  cadMenuOpen
                    ? 'border-red-600 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                    : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <Compass className="w-3.5 h-3.5 text-red-600" />
                <span className="hidden sm:inline">{t.actions.exportCad}</span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>

              {cadMenuOpen && (
                <div className="absolute end-0 top-full mt-1.5 z-50 w-64 max-w-[90vw] rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 shadow-lg py-1">
                  <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500 border-b border-neutral-100 dark:border-neutral-800">
                    {t.actions.cadMenuTitle}
                  </div>
                  {(
                    [
                      { fmt: 'dxf', label: t.actions.exportDxf },
                      { fmt: 'step', label: t.actions.exportStep },
                      { fmt: 'stl', label: t.actions.exportStl },
                      { fmt: 'obj', label: t.actions.exportObj },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.fmt}
                      type="button"
                      onClick={() => {
                        exportProjectCad(item.fmt);
                        setCadMenuOpen(false);
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-start text-xs text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                    >
                      <span>{item.label}</span>
                      <span className="font-mono-tabular text-[10px] font-semibold uppercase text-red-600">
                        .{item.fmt}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* In-App PWA Install Button (Desktop sm+) */}
            <div className="hidden sm:block shrink-0">
              <PWAInstallButton />
            </div>

            <button
              onClick={() => setAiArchitectOpen(true)}
              data-testid="ai-architect-open"
              title={isAr ? 'المهندس الذكي AI — اوصف خط الإنتاج وابنيه فوراً' : 'AI Line Architect — Build Factory from Prompt'}
              className="flex items-center justify-center gap-1 rounded border border-indigo-500 bg-gradient-to-r from-indigo-600 to-violet-600 px-2 sm:px-2.5 py-1 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-xs font-bold text-white shadow-xs hover:opacity-95 whitespace-nowrap shrink-0 transition-opacity"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">AI</span>
              <span className="hidden sm:inline">
                {isAr ? 'المهندس الذكي AI' : 'AI Architect'}
              </span>
            </button>

            <button
              onClick={() => setGuidedModeOpen(!guidedModeOpen)}
              data-testid="guided-mode-toggle"
              title={isAr ? 'الوضع المرشد المبسط (5 خطوات فقط)' : 'Guided Simplified Mode (5 Steps)'}
              className={`hidden sm:flex items-center gap-1 rounded border px-2 py-1 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                guidedModeOpen
                  ? 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70'
              }`}
            >
              <Compass className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">
                {isAr ? 'الوضع المرشد' : 'Guided Mode'}
              </span>
            </button>

            <button
              onClick={() => setGuideOpen(true)}
              title={t.actions.guide}
              className="hidden sm:flex items-center gap-1 rounded border border-neutral-200 dark:border-neutral-800 px-2 py-1 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              <HelpCircle className="w-3.5 h-3.5 text-red-600" />
              <span className="hidden lg:inline">{t.actions.guide}</span>
            </button>

            <button
              type="button"
              data-testid="language-toggle-btn"
              aria-label={language === 'en' ? 'Switch to Arabic (العربية)' : 'Switch to English'}
              onClick={() => setLanguage(language === 'en' ? 'ar' : 'en')}
              className="flex items-center justify-center rounded border border-neutral-200 dark:border-neutral-800 px-2 py-1 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
            >
              {language === 'en' ? 'العربية' : 'EN'}
            </button>
            <button
              onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
              title={isAr ? 'تبديل الوضع الفاتح/الداكن' : 'Toggle Light/Dark Theme'}
              className="hidden sm:inline-flex p-1.5 rounded border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
            >
              {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>

            {/* Mobile Labelled Actions Overflow Menu (<640px) */}
            <div ref={mobileMenuRef} className="relative sm:hidden shrink-0">
              <button
                type="button"
                data-testid="mobile-header-menu-btn"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label={isAr ? 'المزيد من الأدوات' : 'More Tools'}
                title={isAr ? 'المزيد من الأدوات' : 'More Tools'}
                className="flex items-center justify-center p-1.5 min-h-[44px] min-w-[44px] rounded border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {mobileMenuOpen && (
                <div
                  data-testid="mobile-header-menu-dropdown"
                  className="absolute end-0 top-full mt-1.5 z-50 w-56 max-w-[85vw] rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 shadow-lg py-1 text-xs"
                >
                  <div className="px-3 py-1.5 border-b border-neutral-100 dark:border-neutral-800 text-[10px] font-semibold text-neutral-500 truncate">
                    {project.name}
                  </div>
                  <button
                    type="button"
                    disabled={undoCount === 0}
                    onClick={() => {
                      undo();
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                  >
                    <Undo2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.actions.undo}</span>
                  </button>
                  <button
                    type="button"
                    disabled={redoCount === 0}
                    onClick={() => {
                      redo();
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                  >
                    <Redo2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.actions.redo}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGuidedModeOpen(!guidedModeOpen);
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Compass className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                    <span>{isAr ? 'الوضع المرشد' : 'Guided Mode'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      exportProjectCad('dxf');
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0 text-red-600" />
                    <span>{t.actions.exportDxf}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      importInputRef.current?.click();
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.actions.importJson}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleQuickExportJson();
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.actions.exportJson}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGuideOpen(true);
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <HelpCircle className="w-3.5 h-3.5 shrink-0 text-red-600" />
                    <span>{t.actions.guide}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTheme(theme === 'light' ? 'dark' : 'light');
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-start hover:bg-neutral-100 dark:hover:bg-neutral-800 border-t border-neutral-100 dark:border-neutral-800"
                  >
                    {theme === 'light' ? <Moon className="w-3.5 h-3.5 shrink-0" /> : <Sun className="w-3.5 h-3.5 shrink-0" />}
                    <span>{theme === 'light' ? (isAr ? 'الوضع الداكن' : 'Dark Mode') : (isAr ? 'الوضع الفاتح' : 'Light Mode')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
      )}
      <div
        role="note"
        data-testid="beta-limits"
        className="shrink-0 border-b border-amber-300 bg-amber-50 px-3 py-1 text-[11px] leading-snug text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
      >
        {betaLimitsText(isAr)}
      </div>

      {!isFullscreen && (
        <GuidedModeBar
          open={guidedModeOpen}
          simpleNav={simpleNavEnabled}
          onToggleSimpleNav={() => setSimpleNavEnabled((v) => !v)}
          onClose={() => setGuidedModeOpen(false)}
        />
      )}

      {/* Main Engineering Body */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Desktop Module Rail (docked md+) */}
        {!isFullscreen && (
          <nav className="hidden md:flex w-20 shrink-0 flex-col items-center gap-1 border-e border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 py-2 px-1 overflow-y-auto z-30">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    if (activeModule === item.id && !isFullPageModule) {
                      setSidebarDrawerOpen((v) => !v);
                    } else {
                      setActiveModule(item.id);
                      if (item.id === 'simulation') setViewportMode('simulation');
                      setSidebarDrawerOpen(true);
                    }
                  }}
                  title={item.label}
                  className={`flex w-full flex-col items-center gap-0.5 rounded py-1.5 px-1 text-[10px] leading-tight font-medium transition-colors ${
                    active
                      ? 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="w-full text-center break-words">{item.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Mobile / Tablet Backdrops */}
        {!isFullscreen && sidebarDrawerOpen && (
          <div
            onClick={() => setSidebarDrawerOpen(false)}
            className="fixed inset-0 top-12 z-30 bg-black/35 md:hidden"
          />
        )}
        {!isFullscreen && !isFullPageModule && mobilePropsOpen && (
          <div
            onClick={() => setMobilePropsOpen(false)}
            className="fixed inset-0 top-12 z-30 bg-black/35 lg:hidden"
          />
        )}

        {/* Mobile Full-Navigation Slide-over (Rail + Contextual Panel) */}
        {!isFullscreen && sidebarDrawerOpen && (
          <div className="fixed inset-y-0 top-12 start-0 z-40 flex max-w-[94vw] shadow-2xl md:hidden">
            <nav className="flex w-16 shrink-0 flex-col items-center gap-1 border-e border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 py-2 overflow-y-auto">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                const targetIsFull =
                  item.id === 'analytics' ||
                  item.id === 'scenarios' ||
                  item.id === 'reports' ||
                  item.id === 'validation';
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveModule(item.id);
                      if (item.id === 'simulation') setViewportMode('simulation');
                      if (targetIsFull) setSidebarDrawerOpen(false);
                    }}
                    className={`flex w-14 min-h-[44px] flex-col items-center justify-center gap-0.5 rounded py-1.5 px-1 text-[10px] font-medium transition-colors ${
                      active
                        ? 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400'
                        : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate w-full text-center">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <aside className="flex flex-col w-[min(18rem,calc(94vw-4rem))] border-e border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-y-auto">
              <div className="flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800 px-3 py-2">
                <h2 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                  {navItems.find((n) => n.id === activeModule)?.label}
                </h2>
                <button
                  onClick={() => setSidebarDrawerOpen(false)}
                  className="p-1.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  title={t.actions.close}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Quick mobile utilities bar inside drawer (Undo, Redo, Import, Export JSON, Guide) */}
              <div className="flex items-center justify-between gap-1 border-b border-neutral-200 dark:border-neutral-800 px-2.5 py-1.5 bg-neutral-50/70 dark:bg-neutral-950/50">
                <div className="flex items-center gap-1">
                  <button
                    onClick={undo}
                    disabled={undoCount === 0}
                    title={t.actions.undo}
                    className="p-1.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-35"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={redo}
                    disabled={redoCount === 0}
                    title={t.actions.redo}
                    className="p-1.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-35"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => importInputRef.current?.click()}
                    title={t.actions.importJson}
                    className="p-1.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                  >
                    <Upload className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={handleQuickExportJson}
                    title={t.actions.exportJson}
                    className="p-1.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  onClick={() => {
                    setGuideOpen(true);
                    setSidebarDrawerOpen(false);
                  }}
                  title={t.actions.guide}
                  className="flex items-center gap-1 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-2 py-1 text-[11px] font-medium"
                >
                  <HelpCircle className="w-3.5 h-3.5 text-red-600" />
                  <span>{t.actions.guide}</span>
                </button>
              </div>

              {!isFullPageModule && (
                <>
                  {activeModule === 'projects' && <ProjectsModule />}
                  {activeModule === 'factory' && <FactoryModule />}
                  {activeModule === 'layout' && <LayoutModule />}
                  {activeModule === 'equipment' && <EquipmentModule />}
                  {activeModule === 'products' && <ProductsModule />}
                  {activeModule === 'processes' && <ProcessesModule />}
                  {activeModule === 'workforce' && <WorkforceModule />}
                  {activeModule === 'simulation' && <SimulationInspectorModule />}
                </>
              )}
            </aside>
          </div>
        )}

        {/* Desktop Left Contextual Tool Drawer (docked on md+) */}
        {!isFullscreen && !isFullPageModule && sidebarDrawerOpen && (
          <aside className="hidden md:block w-72 shrink-0 border-e border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800 px-4 py-2.5">
              <h2 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                {navItems.find((n) => n.id === activeModule)?.label}
              </h2>
              {validationIssues.length > 0 && (
                <button
                  onClick={() => {
                    clearSelection();
                    if (window.innerWidth < 1024) setMobilePropsOpen(true);
                  }}
                  title={t.labels.validation}
                  className="text-[10px] font-mono-tabular text-amber-600 dark:text-amber-400 hover:underline"
                >
                  {validationIssues.length} {t.labels.alertsCount}
                </button>
              )}
            </div>

            {activeModule === 'projects' && <ProjectsModule />}
            {activeModule === 'factory' && <FactoryModule />}
            {activeModule === 'layout' && <LayoutModule />}
            {activeModule === 'equipment' && <EquipmentModule />}
            {activeModule === 'products' && <ProductsModule />}
            {activeModule === 'processes' && <ProcessesModule />}
            {activeModule === 'workforce' && <WorkforceModule />}
            {activeModule === 'simulation' && <SimulationInspectorModule />}
          </aside>
        )}

        {/* Central Workspace */}
        <main className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
          {isFullPageModule ? (
            <div className="flex-1 min-h-0 overflow-hidden">
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center text-xs text-neutral-500">
                    {isAr ? 'جارٍ تحميل الوحدة…' : 'Loading module…'}
                  </div>
                }
              >
                {activeModule === 'analytics' && <AnalyticsModule />}
                {activeModule === 'decisionLab' && <DecisionLabModule />}
                {activeModule === 'scenarios' && <ScenariosModule />}
                {activeModule === 'reports' && <ReportsModule />}
                {activeModule === 'validation' && <EngineeringValidationCenterModule />}
              </Suspense>
            </div>
          ) : (
            <>
              {/* Workspace Viewport Mode Switcher, 3D Camera, Live Capture & Fullscreen (hidden in 100% Fullscreen) */}
              {!isFullscreen && (
              <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-2 sm:px-3 py-1.5">
                <div className="flex flex-wrap items-center gap-1 rounded bg-neutral-100 dark:bg-neutral-800 p-0.5 max-w-full">
                  {[
                    { id: '2d', label: t.views.view2d, icon: Layers },
                    { id: '3d', label: t.views.view3d, icon: Box },
                    { id: 'split', label: t.views.split, icon: Columns2 },
                    { id: 'flowchart', label: t.views.flowchart, icon: Workflow },
                    { id: 'simulation', label: t.views.liveSim, icon: Activity },
                  ].map((v) => {
                    const Icon = v.icon;
                    const active = viewportMode === v.id;
                    return (
                      <button
                        key={v.id}
                        onClick={() => setViewportMode(v.id as typeof viewportMode)}
                        className={`flex items-center justify-center gap-1 sm:gap-1.5 rounded px-2.5 py-1 min-h-[44px] sm:min-h-0 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-white dark:bg-neutral-900 text-neutral-950 dark:text-white shadow-sm'
                            : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                        }`}
                      >
                        <Icon className={`w-3.5 h-3.5 ${v.id === 'flowchart' && active ? 'text-red-600' : ''}`} />
                        <span>{v.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Right Toolbar: 3D Camera + Capture Photo/Video + Mobile Props + Fullscreen */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {viewportMode !== '2d' && viewportMode !== 'flowchart' && (
                    <>
                      <div className="flex flex-wrap items-center gap-0.5 rounded border border-neutral-200 dark:border-neutral-800 p-0.5">
                        {(['perspective', 'top', 'front', 'side'] as CameraPreset[]).map((p) => (
                          <button
                            key={p}
                            onClick={() => setCameraPreset(p)}
                            className={`rounded px-2 py-0.5 min-h-[44px] sm:min-h-0 text-[10px] sm:text-[11px] ${
                              cameraPreset === p
                                ? 'bg-red-600 text-white font-medium'
                                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                            }`}
                          >
                            {t.camera[p]}
                          </button>
                        ))}
                      </div>
                      <button
                        onClick={() =>
                          setVisualVariant(visualVariant === 'realistic' ? 'engineering' : 'realistic')
                        }
                        className="hidden sm:inline-flex rounded border border-neutral-200 dark:border-neutral-800 px-2.5 py-1 text-[11px] font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap"
                      >
                        {visualVariant === 'realistic' ? t.labels.realistic : t.labels.engineering}
                      </button>
                    </>
                  )}

                  {/* Capture Live Photo PNG */}
                  <button
                    type="button"
                    onClick={() => void handleCapturePhoto()}
                    title={t.actions.capturePhoto}
                    aria-label={t.actions.capturePhoto}
                    className="flex items-center justify-center gap-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-[11px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                  >
                    <Camera className="w-3.5 h-3.5 text-red-600" />
                    <span className="hidden md:inline">{t.actions.capturePhoto}</span>
                  </button>

                  {/* Record Live Video WebM */}
                  {viewportMode !== 'flowchart' && (
                    <button
                      type="button"
                      onClick={() => void handleToggleRecording()}
                      title={isRecording ? t.actions.stopRecording : t.actions.recordVideo}
                      aria-label={isRecording ? t.actions.stopRecording : t.actions.recordVideo}
                      className={`flex items-center justify-center gap-1 rounded border px-2 py-1 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                        isRecording
                          ? 'border-red-600 bg-red-600 text-white animate-pulse'
                          : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {isRecording ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Video className="w-3.5 h-3.5 text-red-600" />
                      )}
                      <span className="hidden md:inline">
                        {isRecording ? t.actions.stopRecording : t.actions.recordVideo}
                      </span>
                      {isRecording && (
                        <span className="font-mono-tabular text-[10px]">
                          {String(Math.floor(recSeconds / 60)).padStart(2, '0')}:
                          {String(recSeconds % 60).padStart(2, '0')}
                        </span>
                      )}
                    </button>
                  )}

                  {/* Mobile/Tablet Properties Drawer Button */}
                  <button
                    type="button"
                    onClick={() => setMobilePropsOpen((v) => !v)}
                    title={t.labels.properties}
                    aria-label={t.labels.properties}
                    className={`lg:hidden flex items-center justify-center gap-1 rounded border px-2 py-1 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                      selection.ids.length > 0
                        ? 'border-red-500 text-red-600 bg-red-50 dark:bg-red-950/30'
                        : 'border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t.labels.properties}</span>
                  </button>

                  {/* Fullscreen Toggle */}
                  <button
                    type="button"
                    data-testid="app-btn-fullscreen"
                    onClick={handleToggleFullscreen}
                    title={t.actions.fullscreen}
                    aria-label={t.actions.fullscreen}
                    className="flex items-center justify-center gap-1 rounded border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-[11px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t.actions.fullscreen}</span>
                  </button>
                </div>
              </div>
              )}

              {/* Synchronized 2D / 3D / Flowchart Canvas Area (100% edge-to-edge in Fullscreen) */}
              <div
                data-app-fullscreen={isFullscreen ? 'true' : undefined}
                className={
                  isFullscreen
                    ? 'fixed inset-0 z-[110] w-screen h-[100dvh] flex overflow-hidden flex-col md:flex-row bg-neutral-100 dark:bg-neutral-950'
                    : 'flex flex-1 min-h-0 overflow-hidden flex-col md:flex-row'
                }
              >
                {isFullscreen && !walkMode3D && (
                  <button
                    type="button"
                    data-testid="floating-exit-fullscreen"
                    onClick={handleToggleFullscreen}
                    title={t.actions.exitFullscreen}
                    className="fixed top-2.5 right-2.5 z-[115] flex items-center gap-1.5 rounded-full border border-white/25 bg-neutral-950/70 backdrop-blur-md px-3 py-1.5 text-[11px] font-semibold text-white shadow-lg hover:bg-red-600/90 transition-colors"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>{t.actions.exitFullscreen}</span>
                  </button>
                )}
                {viewportMode === 'flowchart' ? (
                  <div className="w-full h-full min-w-0">
                    <Suspense
                      fallback={
                        <div className="flex h-full items-center justify-center text-xs text-neutral-500">
                          {isAr ? 'جارٍ تحميل مخطط التدفق…' : 'Loading Flowchart…'}
                        </div>
                      }
                    >
                      <FlowchartRoutingCanvas />
                    </Suspense>
                  </div>
                ) : (
                  <>
                    {(viewportMode === '2d' || viewportMode === 'split') && (
                      <div
                        className={`${
                          viewportMode === 'split'
                            ? 'h-1/2 md:h-full w-full md:w-1/2 border-b md:border-b-0 md:border-e border-neutral-200 dark:border-neutral-800'
                            : 'w-full h-full'
                        } min-w-0 min-h-0`}
                      >
                        <Workspace2D />
                      </div>
                    )}
                    {(viewportMode === '3d' ||
                      viewportMode === 'split' ||
                      viewportMode === 'simulation') && (
                      <div
                        className={`${
                          viewportMode === 'split' ? 'h-1/2 md:h-full w-full md:w-1/2' : 'w-full h-full'
                        } min-w-0 min-h-0`}
                      >
                        <Suspense
                          fallback={
                            <div className="flex h-full items-center justify-center text-xs text-neutral-500">
                              {isAr ? 'جارٍ تحميل محرك 3D…' : 'Loading 3D Engine…'}
                            </div>
                          }
                        >
                          <Workspace3D />
                        </Suspense>
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          )}

          {/* Persistent Bottom Simulation Bar (hidden in 100% Fullscreen) */}
          {!isFullscreen && <BottomSimPanel />}
        </main>

        {/* Right Contextual Properties Panel (Docked on lg+, Slide-over Drawer on Mobile/Tablet) */}
        {!isFullscreen && !isFullPageModule && (
          <>
            <div className="hidden lg:block h-full">
              <PropertiesPanel />
            </div>
            {mobilePropsOpen && (
              <div className="fixed inset-y-12 end-0 z-40 flex h-[calc(100dvh-3rem)] max-w-[88vw] shadow-2xl lg:hidden">
                <PropertiesPanel />
              </div>
            )}
          </>
        )}
      </div>

      {/* Prominent Copyright & Contact Footer Bar (hidden in Fullscreen) */}
      {!isFullscreen && (
        <footer className="pb-safe flex flex-wrap min-h-9 shrink-0 items-center justify-between gap-2 sm:gap-3 border-t-2 border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-2.5 sm:px-4 py-1 text-[10px] sm:text-xs">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <ShieldCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-red-600 shrink-0" />
            <span className="font-semibold text-neutral-900 dark:text-white leading-snug break-words max-w-[58vw] sm:max-w-none">
              {t.copyright}
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <a
              href="tel:01200224513"
              className="flex items-center gap-1 rounded border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-2 py-0.5 font-semibold text-red-700 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/50 transition-colors"
              title={t.phoneLabel}
            >
              <Phone className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span className="hidden md:inline text-[11px]">{t.phoneLabel}:</span>
              <span className="font-mono-tabular font-bold tracking-wide" dir="ltr">
                {t.phoneNumber}
              </span>
            </a>
            <span className="hidden lg:inline font-mono-tabular text-[11px] font-semibold text-neutral-600 dark:text-neutral-400" dir="ltr">
              {t.brand} · {t.appName} v{APP_VERSION}
            </span>
          </div>
        </footer>
      )}

      {guideOpen && (
        <Suspense fallback={null}>
          <HelpGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
        </Suspense>
      )}
      {aiArchitectOpen && (
        <Suspense fallback={null}>
          <AiLineArchitectModal open={aiArchitectOpen} onClose={() => setAiArchitectOpen(false)} />
        </Suspense>
      )}

      <OfflineIndicator />

      {/* Transient Engineering Toast Feedback */}
      {toastMessage && (
        <div
          className={`fixed bottom-16 end-3 sm:end-5 z-50 max-w-[90vw] rounded border px-3.5 py-2 text-xs font-medium shadow-md ${
            toastMessage.type === 'error'
              ? 'border-red-300 bg-red-600 text-white'
              : toastMessage.type === 'success'
              ? 'border-emerald-300 bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
              : 'border-neutral-300 bg-neutral-900 text-white'
          }`}
        >
          {toastMessage.text}
        </div>
      )}
    </div>
  );
}
