import {
  AppLanguage,
  ProjectData,
  ScenarioRecord,
  SimulationResult,
  ViewportMode,
  WorkspaceModuleId,
} from '../types/project';
import { DecisionLabTabId } from '../store/useAppStore';
import { DiscreteEventSimulationEngine } from '../simulation/desEngine';
import { validateProject } from '../simulation/validator';
import { runMonteCarloReplicationsAsync, MonteCarloReport } from './monteCarloEngine';
import { runTocOptimizationStudyAsync, TocOptimizationReport } from './lineBalancingEngine';
import { AiLineBlueprint, compileBlueprintToProject } from './aiBlueprintCompiler';
import { exportExecutiveDecisionPdf } from '../utils/reportExporter';

export type AiAppCommand =
  | {
      type: 'navigate';
      module: WorkspaceModuleId;
      viewportMode?: ViewportMode;
      decisionLabTab?: DecisionLabTabId;
    }
  | {
      type: 'run_simulation';
    }
  | {
      type: 'run_monte_carlo';
      replications?: number;
      slaTargetUnits?: number;
      enableBreakdowns?: boolean;
      processingCv?: number;
    }
  | {
      type: 'run_toc_optimizer';
    }
  | {
      type: 'apply_stage_patch';
      /** Stage name substring, OP code, 1-based stage number (e.g. "9"), or "bottleneck" */
      stageMatch: string;
      cycleTimeSec?: number;
      /** Multiply stage processing/load/unload times by this factor (e.g. 0.85 = -15% Kaizen) */
      cycleScale?: number;
      bufferCapacity?: number;
      requiredWorkers?: number;
      addParallelCapacity?: number;
      availability?: number;
      scrapRate?: number;
    }
  | {
      type: 'apply_global_patch';
      shiftDurationHours?: number;
      enableBreakdowns?: boolean;
      processingCv?: number;
      maintenanceCrewSize?: number;
      conveyorSpeedMps?: number;
      bufferCapacityAll?: number;
      arrivalIntervalSec?: number;
      totalChangeoverMin?: number;
      cycleScaleAll?: number;
    }
  | {
      type: 'save_scenario';
      name: string;
      description?: string;
      capexCost?: number;
      isBaseline?: boolean;
    }
  | {
      type: 'build_factory';
      blueprint: AiLineBlueprint;
    }
  | {
      type: 'toggle_guided_mode';
      enabled: boolean;
    }
  | {
      type: 'set_language';
      language: AppLanguage;
    }
  | {
      type: 'export_executive_pdf';
    };

export interface ExecutedActionLog {
  id: string;
  type: AiAppCommand['type'];
  status: 'running' | 'done' | 'error';
  labelAr: string;
  labelEn: string;
  detailAr?: string;
  detailEn?: string;
}

export interface AiExecutorBridge {
  getProject: () => ProjectData;
  getLanguage: () => AppLanguage;
  setActiveModule: (mod: WorkspaceModuleId) => void;
  setViewportMode: (vp: ViewportMode) => void;
  setDecisionLabTab: (tab: DecisionLabTabId) => void;
  setLatestMonteCarloReport: (rep: MonteCarloReport | null) => void;
  setLatestTocReport: (rep: TocOptimizationReport | null) => void;
  setGuidedModeOpen: (open: boolean) => void;
  setLanguage: (lang: AppLanguage) => void;
  commitProjectEdit: (updater: (draft: ProjectData) => void) => void;
  importProjectJson: (raw: string) => Promise<boolean>;
  runFullShiftSimulation: () => Promise<SimulationResult | null>;
  addScenario: (sc: ScenarioRecord) => void;
}

export interface AiExecutionBatchResult {
  logs: ExecutedActionLog[];
  latestSimResult?: SimulationResult | null;
  latestMcReport?: MonteCarloReport | null;
  latestTocReport?: TocOptimizationReport | null;
  builtProject?: {
    project: ProjectData;
    blueprint: AiLineBlueprint;
    validationErrors: number;
  };
}

function yieldFrame(ms = 60): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findMatchingStageIndex(project: ProjectData, matchRaw: string): number {
  const q = (matchRaw || '').trim().toLowerCase();
  if (!q || q === 'bottleneck' || q === 'الخنق' || q === 'نقطة الخنق') {
    const bnId = project.lastSimulationResult?.kpis.bottleneckStageId;
    if (bnId) {
      const idx = project.stages.findIndex((s) => s.id === bnId);
      if (idx >= 0) return idx;
    }
    const bnStage = project.lastSimulationResult?.stageAnalytics.find((s) => s.isBottleneck);
    if (bnStage) {
      const idx = project.stages.findIndex((s) => s.id === bnStage.stageId);
      if (idx >= 0) return idx;
    }
    // Fallback to slowest theoretical stage
    let maxIdx = 0;
    let maxCycle = -1;
    project.stages.forEach((s, i) => {
      const c = (s.processingTimeSec || 0) + (s.loadingTimeSec || 0) + (s.unloadingTimeSec || 0);
      if (c > maxCycle && s.batchMode !== 'collect_batch') {
        maxCycle = c;
        maxIdx = i;
      }
    });
    return maxIdx;
  }

  // Exact ID or OP code
  let idx = project.stages.findIndex(
    (s) => s.id.toLowerCase() === q || s.code.toLowerCase() === q
  );
  if (idx >= 0) return idx;

  // 1-based numeric index (e.g. "9" or "stage 9" or "مرحلة 9")
  const numMatch = q.match(/^\D*(\d{1,2})\D*$/);
  if (numMatch) {
    const oneBased = Number(numMatch[1]);
    if (oneBased >= 1 && oneBased <= project.stages.length) return oneBased - 1;
  }

  // Substring name match
  idx = project.stages.findIndex((s) => s.name.toLowerCase().includes(q));
  return idx >= 0 ? idx : 0;
}

/**
 * Executes a sequence of real agentic commands live against MK LineSim's Zustand store
 * and engineering engines, yielding between steps so the user watches the AI control the app live.
 */
export async function executeAiCommands(
  commands: AiAppCommand[],
  bridge: AiExecutorBridge,
  onProgress?: (logs: ExecutedActionLog[]) => void
): Promise<AiExecutionBatchResult> {
  const logs: ExecutedActionLog[] = [];
  let latestSimResult: SimulationResult | null = bridge.getProject().lastSimulationResult || null;
  let latestMcReport: MonteCarloReport | null = null;
  let latestTocReport: TocOptimizationReport | null = null;
  let builtProject: AiExecutionBatchResult['builtProject'];

  const pushLog = (entry: ExecutedActionLog) => {
    logs.push(entry);
    onProgress?.([...logs]);
    return entry;
  };
  const updateLog = (entry: ExecutedActionLog, patch: Partial<ExecutedActionLog>) => {
    Object.assign(entry, patch);
    onProgress?.([...logs]);
  };

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    const logId = `cmd_${Date.now()}_${i}`;

    try {
      if (cmd.type === 'navigate') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `فتح شاشة ${cmd.module}${cmd.decisionLabTab ? ` → ${cmd.decisionLabTab}` : ''}`,
          labelEn: `Open ${cmd.module}${cmd.decisionLabTab ? ` → ${cmd.decisionLabTab}` : ''}`,
        });
        bridge.setActiveModule(cmd.module);
        if (cmd.viewportMode) bridge.setViewportMode(cmd.viewportMode);
        if (cmd.decisionLabTab) bridge.setDecisionLabTab(cmd.decisionLabTab);
        await yieldFrame(80);
        updateLog(entry, { status: 'done' });
      } else if (cmd.type === 'toggle_guided_mode') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'done',
          labelAr: cmd.enabled ? 'تفعيل الوضع المرشد المبسط' : 'إغلاق الوضع المرشد',
          labelEn: cmd.enabled ? 'Enabled Guided Mode' : 'Closed Guided Mode',
        });
        bridge.setGuidedModeOpen(Boolean(cmd.enabled));
        await yieldFrame(50);
        updateLog(entry, { status: 'done' });
      } else if (cmd.type === 'set_language') {
        pushLog({
          id: logId,
          type: cmd.type,
          status: 'done',
          labelAr: cmd.language === 'ar' ? 'تبديل الواجهة للعربية' : 'Switched UI to English',
          labelEn: cmd.language === 'ar' ? 'Switched UI to Arabic' : 'Switched UI to English',
        });
        bridge.setLanguage(cmd.language);
        await yieldFrame(50);
      } else if (cmd.type === 'build_factory') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `بناء خط الإنتاج 2D/3D: ${cmd.blueprint.projectName}`,
          labelEn: `Build 2D/3D line: ${cmd.blueprint.projectName}`,
        });
        const compiled = compileBlueprintToProject(cmd.blueprint);
        const issues = validateProject(compiled);
        const errCnt = issues.filter((x) => x.severity === 'error').length;
        const ok = await bridge.importProjectJson(JSON.stringify(compiled));
        if (!ok) throw new Error('Failed to import compiled project.');
        builtProject = { project: compiled, blueprint: cmd.blueprint, validationErrors: errCnt };
        bridge.setActiveModule('layout');
        bridge.setViewportMode('split');
        await yieldFrame(100);
        updateLog(entry, {
          status: 'done',
          detailAr: `${compiled.stages.length} مرحلة · ${compiled.workers.length} عامل · ${errCnt} أخطاء`,
          detailEn: `${compiled.stages.length} stages · ${compiled.workers.length} workers · ${errCnt} errors`,
        });
      } else if (cmd.type === 'run_simulation') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: 'تشغيل محاكاة الوردية الكاملة (DES)',
          labelEn: 'Run full-shift DES simulation',
        });
        await yieldFrame(40);
        const simRes = await bridge.runFullShiftSimulation();
        latestSimResult = simRes || bridge.getProject().lastSimulationResult || null;
        updateLog(entry, {
          status: 'done',
          detailAr: latestSimResult
            ? `إنتاج سليم: ${latestSimResult.kpis.goodUnits.toLocaleString()} | OEE: ${(latestSimResult.kpis.oeePct ?? 0).toFixed(1)}% | خنق: ${latestSimResult.kpis.bottleneckStageName || '-'}`
            : undefined,
          detailEn: latestSimResult
            ? `Good: ${latestSimResult.kpis.goodUnits.toLocaleString()} | OEE: ${(latestSimResult.kpis.oeePct ?? 0).toFixed(1)}% | BN: ${latestSimResult.kpis.bottleneckStageName || '-'}`
            : undefined,
        });
      } else if (cmd.type === 'run_monte_carlo') {
        const proj = bridge.getProject();
        const defaultReps = proj.stages.length >= 25 ? 6 : proj.stages.length >= 15 ? 10 : 16;
        const requested = cmd.replications ? Math.round(Number(cmd.replications)) : defaultReps;
        const maxForSize = proj.stages.length >= 25 ? 10 : 50;
        const reps = Math.max(4, Math.min(maxForSize, requested));
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `تشغيل محاكاة Monte Carlo (${reps} تكرار) وفتح الرسوم البيانية`,
          labelEn: `Run Monte Carlo (${reps} replications) & open charts`,
          detailAr: `جاري البدء (0 / ${reps})...`,
          detailEn: `Starting (0 / ${reps})...`,
        });
        bridge.setActiveModule('decisionLab');
        bridge.setDecisionLabTab('monteCarlo');
        await yieldFrame(90);

        const defaultSla =
          cmd.slaTargetUnits && cmd.slaTargetUnits > 0
            ? cmd.slaTargetUnits
            : proj.simulationConfig.maxPlannedUnits > 0
            ? proj.simulationConfig.maxPlannedUnits
            : proj.products.reduce((s, p) => s + (p.targetQuantity || 0), 0) || 400;

        const mcProj = structuredClone(proj);
        mcProj.simulationConfig.enableBreakdowns = cmd.enableBreakdowns ?? true;
        mcProj.simulationConfig.processingTimeDistribution = 'lognormal';
        mcProj.simulationConfig.processingTimeCv =
          cmd.processingCv !== undefined
            ? cmd.processingCv
            : Math.max(0.05, proj.simulationConfig.processingTimeCv || 0.08);

        const rep = await runMonteCarloReplicationsAsync(mcProj, {
          replications: reps,
          slaTargetUnits: defaultSla,
          onProgress: (done, total) => {
            updateLog(entry, {
              detailAr: `جاري التكرار ${done} / ${total}...`,
              detailEn: `Replication ${done} / ${total}...`,
            });
          },
        });
        latestMcReport = rep;
        bridge.setLatestMonteCarloReport(rep);
        await yieldFrame(80);
        const topBn = rep.bottleneckFrequency[0];
        updateLog(entry, {
          status: 'done',
          detailAr: `المتوسط: ${rep.goodUnits.mean.toFixed(1)} ± ${rep.goodUnits.ci95HalfWidth.toFixed(1)} | P10: ${Math.round(rep.goodUnits.p10)} | P90: ${Math.round(rep.goodUnits.p90)} | SLA: ${rep.slaAttainmentProbabilityPct.toFixed(0)}%${topBn ? ` | أبرز خنق: ${topBn.stageName} (${topBn.pct.toFixed(0)}%)` : ''}`,
          detailEn: `Mean: ${rep.goodUnits.mean.toFixed(1)} ± ${rep.goodUnits.ci95HalfWidth.toFixed(1)} | P10: ${Math.round(rep.goodUnits.p10)} | P90: ${Math.round(rep.goodUnits.p90)} | SLA: ${rep.slaAttainmentProbabilityPct.toFixed(0)}%${topBn ? ` | Top BN: ${topBn.stageName} (${topBn.pct.toFixed(0)}%)` : ''}`,
        });
      } else if (cmd.type === 'run_toc_optimizer') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: 'تشغيل محرك تحسين القيود (TOC Optimizer) وYamazumi',
          labelEn: 'Run TOC Optimizer & Yamazumi analysis',
          detailAr: 'جاري تقييم سيناريوهات التحسين...',
          detailEn: 'Evaluating TOC optimization levers...',
        });
        bridge.setActiveModule('decisionLab');
        bridge.setDecisionLabTab('yamazumi');
        await yieldFrame(90);

        const proj = bridge.getProject();
        const baseRes =
          proj.lastSimulationResult || new DiscreteEventSimulationEngine(proj).runToCompletion();
        const toc = await runTocOptimizationStudyAsync(proj, baseRes, {
          onProgress: (done, total) => {
            updateLog(entry, {
              detailAr: `جاري اختبار السيناريو ${done} / ${total}...`,
              detailEn: `Testing lever ${done} / ${total}...`,
            });
          },
        });
        latestTocReport = toc;
        bridge.setLatestTocReport(toc);
        await yieldFrame(80);
        const best = toc.interventions[0];
        updateLog(entry, {
          status: 'done',
          detailAr: best
            ? `أفضل تدخل: ${best.titleAr} (${best.deltaGoodUnits >= 0 ? '+' : ''}${best.deltaGoodUnits} وحدة) · Buffer موصى به: ${toc.recommendedBufferCapacity}`
            : `Buffer موصى به: ${toc.recommendedBufferCapacity}`,
          detailEn: best
            ? `Top lever: ${best.titleEn} (${best.deltaGoodUnits >= 0 ? '+' : ''}${best.deltaGoodUnits} units) · Recommended buffer: ${toc.recommendedBufferCapacity}`
            : `Recommended buffer: ${toc.recommendedBufferCapacity}`,
        });
      } else if (cmd.type === 'apply_stage_patch') {
        const projBefore = bridge.getProject();
        const idx = findMatchingStageIndex(projBefore, cmd.stageMatch);
        const targetStage = projBefore.stages[idx];
        if (!targetStage) throw new Error(`Stage "${cmd.stageMatch}" not found.`);

        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `تعديل المرحلة "${targetStage.name}" مباشرة بدون مسح الخط`,
          labelEn: `Update stage "${targetStage.name}" in-place`,
        });

        const changesAr: string[] = [];
        const changesEn: string[] = [];

        bridge.commitProjectEdit((draft) => {
          const st = draft.stages[idx];
          if (!st) return;
          const assignedObjs = draft.layoutObjects.filter((o) => st.assignedObjectIds.includes(o.id));

          if (cmd.cycleScale && cmd.cycleScale > 0 && cmd.cycleScale !== 1) {
            const scale = Math.max(0.4, Math.min(2.0, cmd.cycleScale));
            st.processingTimeSec = Number((st.processingTimeSec * scale).toFixed(2));
            st.loadingTimeSec = Number((st.loadingTimeSec * scale).toFixed(2));
            st.unloadingTimeSec = Number((st.unloadingTimeSec * scale).toFixed(2));
            for (const o of assignedObjs) {
              o.operations.processingTimeSec = st.processingTimeSec;
              o.operations.loadingTimeSec = st.loadingTimeSec;
              o.operations.unloadingTimeSec = st.unloadingTimeSec;
            }
            const pct = Math.round((scale - 1) * 100);
            changesAr.push(`زمن الدورة ${pct >= 0 ? `+${pct}%` : `${pct}%`}`);
            changesEn.push(`cycle ${pct >= 0 ? `+${pct}%` : `${pct}%`}`);
          } else if (cmd.cycleTimeSec && cmd.cycleTimeSec > 0) {
            const oldTotal = Math.max(1, st.processingTimeSec + st.loadingTimeSec + st.unloadingTimeSec);
            const ratio = cmd.cycleTimeSec / oldTotal;
            st.processingTimeSec = Number((st.processingTimeSec * ratio).toFixed(2));
            st.loadingTimeSec = Number((st.loadingTimeSec * ratio).toFixed(2));
            st.unloadingTimeSec = Number((st.unloadingTimeSec * ratio).toFixed(2));
            for (const o of assignedObjs) {
              o.operations.processingTimeSec = st.processingTimeSec;
              o.operations.loadingTimeSec = st.loadingTimeSec;
              o.operations.unloadingTimeSec = st.unloadingTimeSec;
            }
            changesAr.push(`زمن الدورة = ${cmd.cycleTimeSec}ث`);
            changesEn.push(`cycle = ${cmd.cycleTimeSec}s`);
          }

          if (cmd.bufferCapacity !== undefined && cmd.bufferCapacity >= 1) {
            st.bufferCapacity = Math.round(cmd.bufferCapacity);
            changesAr.push(`Buffer = ${st.bufferCapacity}`);
            changesEn.push(`Buffer = ${st.bufferCapacity}`);
          }

          if (cmd.availability !== undefined && cmd.availability > 0.5 && cmd.availability <= 1) {
            for (const o of assignedObjs) {
              o.operations.availability = cmd.availability;
              if (o.operations.mtbfSec && cmd.availability > 0.98) {
                o.operations.mtbfSec = Math.round(o.operations.mtbfSec * 1.8);
              }
            }
            changesAr.push(`توافرية = ${(cmd.availability * 100).toFixed(1)}%`);
            changesEn.push(`availability = ${(cmd.availability * 100).toFixed(1)}%`);
          }

          if (cmd.scrapRate !== undefined && cmd.scrapRate >= 0 && cmd.scrapRate <= 0.3) {
            st.scrapRate = cmd.scrapRate;
            changesAr.push(`هالك = ${(cmd.scrapRate * 100).toFixed(2)}%`);
            changesEn.push(`scrap = ${(cmd.scrapRate * 100).toFixed(2)}%`);
          }

          const addCap = Math.max(0, Math.round(Number(cmd.addParallelCapacity) || 0));
          if (addCap > 0 && assignedObjs.length > 0) {
            assignedObjs[0].operations.capacity = (assignedObjs[0].operations.capacity || 1) + addCap;
            // Clone matching workers so parallel slots aren't worker-starved
            const existingStageWorkers = draft.workers.filter((w) => w.assignedStageIds.includes(st.id));
            const tplWorker = existingStageWorkers[0] || draft.workers[0];
            if (tplWorker) {
              for (let k = 0; k < addCap; k++) {
                const n = draft.workers.length + 1;
                draft.workers.push({
                  ...structuredClone(tplWorker),
                  id: `wrk_ai_${Date.now()}_${n}`,
                  label: `W-${String(n).padStart(2, '0')}`,
                  name: `${st.name} Parallel Op #${k + 1}`,
                  assignedStageIds: [st.id],
                  assignedStationId: assignedObjs[0].id,
                  assignedTo: assignedObjs[0].id,
                });
              }
            }
            changesAr.push(`+${addCap} سعة متوازية مع عمالة مطابقة`);
            changesEn.push(`+${addCap} parallel capacity + operator`);
          }

          if (cmd.requiredWorkers !== undefined && cmd.requiredWorkers >= 0) {
            const desired = Math.round(cmd.requiredWorkers);
            const currentAssigned = draft.workers.filter((w) => w.assignedStageIds.includes(st.id));
            st.requiredWorkers = desired;
            for (const o of assignedObjs) o.operations.requiredOperators = desired;
            if (desired > currentAssigned.length && assignedObjs.length > 0) {
              const tpl = currentAssigned[0] || draft.workers[0];
              if (tpl) {
                for (let k = currentAssigned.length; k < desired; k++) {
                  const n = draft.workers.length + 1;
                  draft.workers.push({
                    ...structuredClone(tpl),
                    id: `wrk_ai_${Date.now()}_${n}`,
                    label: `W-${String(n).padStart(2, '0')}`,
                    name: `${st.name} Op #${k + 1}`,
                    assignedStageIds: [st.id],
                    assignedStationId: assignedObjs[0].id,
                    assignedTo: assignedObjs[0].id,
                  });
                }
              }
            }
            changesAr.push(`العمال = ${desired}`);
            changesEn.push(`workers = ${desired}`);
          }
        });

        await yieldFrame(80);
        updateLog(entry, {
          status: 'done',
          detailAr: changesAr.join(' · ') || 'تم التحديث',
          detailEn: changesEn.join(' · ') || 'Updated',
        });
      } else if (cmd.type === 'apply_global_patch') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: 'تطبيق تعديل عام على إعدادات الخط والوردية',
          labelEn: 'Apply global line & shift parameter update',
        });
        const notesAr: string[] = [];
        const notesEn: string[] = [];

        bridge.commitProjectEdit((draft) => {
          if (cmd.shiftDurationHours && cmd.shiftDurationHours > 0) {
            const sec = Math.round(cmd.shiftDurationHours * 3600);
            draft.simulationConfig.durationSec = sec;
            if (draft.simulationConfig.shifts.length > 0) {
              draft.simulationConfig.shifts[0].durationSec = sec;
            }
            notesAr.push(`الوردية = ${cmd.shiftDurationHours} ساعة`);
            notesEn.push(`Shift = ${cmd.shiftDurationHours}h`);
          }
          if (cmd.enableBreakdowns !== undefined) {
            draft.simulationConfig.enableBreakdowns = Boolean(cmd.enableBreakdowns);
            notesAr.push(cmd.enableBreakdowns ? 'تفعيل الأعطال' : 'إيقاف الأعطال');
            notesEn.push(cmd.enableBreakdowns ? 'Breakdowns ON' : 'Breakdowns OFF');
          }
          if (cmd.processingCv !== undefined && cmd.processingCv >= 0) {
            draft.simulationConfig.processingTimeCv = Math.min(0.4, cmd.processingCv);
            draft.simulationConfig.processingTimeDistribution = cmd.processingCv > 0 ? 'lognormal' : 'fixed';
            notesAr.push(`التذبذب CV = ${Math.round(cmd.processingCv * 100)}%`);
            notesEn.push(`CV = ${Math.round(cmd.processingCv * 100)}%`);
          }
          if (cmd.maintenanceCrewSize !== undefined && cmd.maintenanceCrewSize >= 0) {
            draft.simulationConfig.maintenanceCrewSize = Math.round(cmd.maintenanceCrewSize);
            notesAr.push(`فنيين صيانة = ${draft.simulationConfig.maintenanceCrewSize}`);
            notesEn.push(`Maint crew = ${draft.simulationConfig.maintenanceCrewSize}`);
          }
          if (cmd.conveyorSpeedMps && cmd.conveyorSpeedMps > 0) {
            for (const o of draft.layoutObjects) {
              if (o.kind === 'conveyor') o.operations.speedMps = cmd.conveyorSpeedMps;
            }
            notesAr.push(`سرعة السير = ${cmd.conveyorSpeedMps} م/ث`);
            notesEn.push(`Belt speed = ${cmd.conveyorSpeedMps} m/s`);
          }
          if (cmd.bufferCapacityAll && cmd.bufferCapacityAll >= 1) {
            const cap = Math.round(cmd.bufferCapacityAll);
            for (const st of draft.stages) {
              if (st.batchMode !== 'collect_batch') st.bufferCapacity = cap;
            }
            notesAr.push(`Buffer لكل المراحل = ${cap}`);
            notesEn.push(`All buffers = ${cap}`);
          }
          if (cmd.arrivalIntervalSec && cmd.arrivalIntervalSec > 0) {
            draft.simulationConfig.arrivalIntervalSec = cmd.arrivalIntervalSec;
            notesAr.push(`فاصل الدخول = ${cmd.arrivalIntervalSec}ث`);
            notesEn.push(`Arrival = ${cmd.arrivalIntervalSec}s`);
          }
          if (cmd.totalChangeoverMin !== undefined && cmd.totalChangeoverMin >= 0) {
            const matrix = draft.simulationConfig.changeoverMatrix || [];
            const uniqueStages = Array.from(new Set(matrix.map((m) => m.stageId)));
            const perStageSec =
              uniqueStages.length > 0 ? Math.round((cmd.totalChangeoverMin * 60) / uniqueStages.length) : 0;
            for (const m of matrix) {
              m.changeoverTimeSec = perStageSec;
            }
            notesAr.push(`تغيير الموديل (SMED) = ${cmd.totalChangeoverMin} دقيقة`);
            notesEn.push(`Changeover (SMED) = ${cmd.totalChangeoverMin} min`);
          }
          if (cmd.cycleScaleAll && cmd.cycleScaleAll > 0 && cmd.cycleScaleAll !== 1) {
            const sc = Math.max(0.5, Math.min(2.0, cmd.cycleScaleAll));
            for (const st of draft.stages) {
              if (st.batchMode === 'collect_batch') continue;
              st.processingTimeSec = Number((st.processingTimeSec * sc).toFixed(2));
              st.loadingTimeSec = Number((st.loadingTimeSec * sc).toFixed(2));
              st.unloadingTimeSec = Number((st.unloadingTimeSec * sc).toFixed(2));
              for (const oid of st.assignedObjectIds) {
                const o = draft.layoutObjects.find((x) => x.id === oid);
                if (o) {
                  o.operations.processingTimeSec = st.processingTimeSec;
                  o.operations.loadingTimeSec = st.loadingTimeSec;
                  o.operations.unloadingTimeSec = st.unloadingTimeSec;
                }
              }
            }
            draft.simulationConfig.arrivalIntervalSec = Number(
              (draft.simulationConfig.arrivalIntervalSec * sc).toFixed(2)
            );
            const pct = Math.round((sc - 1) * 100);
            notesAr.push(`أزمنة الخط ${pct >= 0 ? `+${pct}%` : `${pct}%`}`);
            notesEn.push(`Line cycles ${pct >= 0 ? `+${pct}%` : `${pct}%`}`);
          }
        });
        await yieldFrame(80);
        updateLog(entry, {
          status: 'done',
          detailAr: notesAr.join(' · ') || 'تم التحديث',
          detailEn: notesEn.join(' · ') || 'Updated',
        });
      } else if (cmd.type === 'save_scenario') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `حفظ سيناريو "${cmd.name}" للمقارنة`,
          labelEn: `Save scenario "${cmd.name}"`,
        });
        const proj = bridge.getProject();
        const res =
          proj.lastSimulationResult ||
          latestSimResult ||
          new DiscreteEventSimulationEngine(proj).runToCompletion();
        const firstConv = proj.layoutObjects.find((o) => o.kind === 'conveyor');
        const targetProd =
          proj.products.reduce((s, p) => s + (p.targetQuantity || 0), 0) ||
          proj.simulationConfig.maxPlannedUnits ||
          500;
        const scen: ScenarioRecord = {
          id: `scn_ai_${Date.now()}_${i}`,
          name: cmd.name,
          description: cmd.description || 'Created live by MK LineSim AI Consultant',
          createdAt: new Date().toISOString(),
          isBaseline: Boolean(cmd.isBaseline ?? proj.scenarios.length === 0),
          overrides: {
            workerCount: proj.workers.length,
            processingTimeScale: 1.0,
            conveyorSpeedMps: firstConv?.operations.speedMps || 0.25,
            shiftDurationSec: proj.simulationConfig.durationSec,
            enableBreakdowns: proj.simulationConfig.enableBreakdowns,
            targetProduction: targetProd,
            capexCost: cmd.capexCost ?? 0,
          },
          result: res,
        };
        bridge.addScenario(scen);
        await yieldFrame(60);
        updateLog(entry, {
          status: 'done',
          detailAr: `${res.kpis.goodUnits.toLocaleString()} وحدة · OEE ${(res.kpis.oeePct ?? 0).toFixed(1)}%`,
          detailEn: `${res.kpis.goodUnits.toLocaleString()} units · OEE ${(res.kpis.oeePct ?? 0).toFixed(1)}%`,
        });
      } else if (cmd.type === 'export_executive_pdf') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: 'تصدير التقرير الاستشاري التنفيذي (PDF)',
          labelEn: 'Export Executive Decision PDF',
        });
        const proj = bridge.getProject();
        const res = proj.lastSimulationResult || latestSimResult;
        if (!res) throw new Error('Run a simulation before exporting PDF.');
        exportExecutiveDecisionPdf(proj, res, {
          isAr: bridge.getLanguage() === 'ar',
          orientation: 'landscape',
          paperSize: 'a4',
          monteCarlo: latestMcReport || undefined,
          tocReport: latestTocReport || undefined,
        });
        await yieldFrame(60);
        updateLog(entry, { status: 'done' });
      }
    } catch (err) {
      pushLog({
        id: `${logId}_err`,
        type: cmd.type,
        status: 'error',
        labelAr: `تعذّر تنفيذ ${cmd.type}`,
        labelEn: `Failed ${cmd.type}`,
        detailAr: err instanceof Error ? err.message : 'Unknown error',
        detailEn: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }

  return {
    logs,
    latestSimResult,
    latestMcReport,
    latestTocReport,
    builtProject,
  };
}
