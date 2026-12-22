import {
  AppLanguage,
  FactoryEconomicsConfig,
  LayoutObject,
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
import { AiLineBlueprint, AiStationRole, compileBlueprintToProject } from './aiBlueprintCompiler';
import { LineLayoutShape, reshapeLayoutInPlace } from './layoutReshaper';
import {
  EngineeringAuditReport,
  auditProjectAndSimulationIntegrity,
} from './aiAuditEngine';
import { computeStationSidePlacement } from './conveyorWorkerAssignment';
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
      type: 'reshape_layout';
      shape: LineLayoutShape;
      turnAfterStage?: number;
      aisleWidthM?: number;
    }
  | {
      type: 'move_object';
      objectMatch: string;
      x?: number;
      z?: number;
      dx?: number;
      dz?: number;
      rotationDeg?: number;
      length?: number;
      width?: number;
      height?: number;
    }
  | {
      type: 'add_stage';
      name: string;
      role?: AiStationRole;
      cycleTimeSec?: number;
      requiredWorkers?: number;
      insertAfterStage?: string;
      conveyorLengthM?: number;
    }
  | {
      type: 'remove_stage';
      stageMatch: string;
    }
  | {
      type: 'update_factory_hall';
      lengthM?: number;
      widthM?: number;
      heightM?: number;
      factoryName?: string;
    }
  | {
      type: 'update_product';
      productMatch?: string;
      name?: string;
      targetQuantity?: number;
      weightKg?: number;
      lengthM?: number;
      widthM?: number;
      heightM?: number;
    }
  | {
      type: 'update_economics';
      currency?: FactoryEconomicsConfig['currency'];
      sellingPricePerUnit?: number;
      rawMaterialCostPerUnit?: number;
      scrapCostPerUnit?: number;
      workerHourlyWage?: number;
      machineHourlyOperatingCost?: number;
      fixedOverheadPerShift?: number;
      shiftsPerDay?: number;
      workingDaysPerYear?: number;
    }
  | {
      type: 'auto_fix_layout';
    }
  | {
      type: 'audit_model';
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
  autoFixIssues?: () => void;
}

export interface AiExecutionBatchResult {
  logs: ExecutedActionLog[];
  latestSimResult?: SimulationResult | null;
  latestMcReport?: MonteCarloReport | null;
  latestTocReport?: TocOptimizationReport | null;
  auditReport: EngineeringAuditReport;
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
      } else if (cmd.type === 'reshape_layout') {
        const shapeNamesAr: Record<LineLayoutShape, string> = {
          u_shape: 'حرف U (خلية إنتاج رشيقة U-Cell)',
          l_shape: 'حرف L (بزاوية 90°)',
          s_shape: 'حرف S (متعرج 3 صفوف)',
          straight: 'خط مستقيم',
          parallel_two_lines: 'صفين متوازيين',
        };
        const shapeNamesEn: Record<LineLayoutShape, string> = {
          u_shape: 'U-Shape (Lean U-Cell)',
          l_shape: 'L-Shape (90° Turn)',
          s_shape: 'S-Shape (Serpentine)',
          straight: 'Straight Line',
          parallel_two_lines: 'Parallel Two Lines',
        };
        const shape = cmd.shape || 'u_shape';
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `إعادة تشكيل تخطيط الخط هندسياً إلى شكل ${shapeNamesAr[shape] || shape}`,
          labelEn: `Reshape factory layout to ${shapeNamesEn[shape] || shape}`,
        });
        let outcome = {
          stagesRepositioned: 0,
          conveyorsUpdated: 0,
          workersRepositioned: 0,
          racksRepositioned: 0,
          factoryLengthM: 0,
          factoryWidthM: 0,
        };
        bridge.commitProjectEdit((draft) => {
          outcome = reshapeLayoutInPlace(draft, {
            shape,
            turnAfterStage: cmd.turnAfterStage,
            aisleWidthM: cmd.aisleWidthM,
          });
        });
        bridge.setActiveModule('layout');
        bridge.setViewportMode('split');
        await yieldFrame(90);
        const postIssues = validateProject(bridge.getProject());
        const errCnt = postIssues.filter((x) => x.severity === 'error').length;
        const warnCnt = postIssues.filter((x) => x.severity === 'warning').length;
        updateLog(entry, {
          status: 'done',
          detailAr: `تم نقل ${outcome.stagesRepositioned} مرحلة و${outcome.conveyorsUpdated} سير و${outcome.workersRepositioned} عامل · صالة ${outcome.factoryLengthM}×${outcome.factoryWidthM}م · ${errCnt} أخطاء / ${warnCnt} تنبيهات`,
          detailEn: `Moved ${outcome.stagesRepositioned} stages, ${outcome.conveyorsUpdated} conveyors, ${outcome.workersRepositioned} workers · Hall ${outcome.factoryLengthM}×${outcome.factoryWidthM}m · ${errCnt} err / ${warnCnt} warn`,
        });
      } else if (cmd.type === 'move_object') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `تحريك/تعديل العنصر "${cmd.objectMatch}"`,
          labelEn: `Move/resize "${cmd.objectMatch}"`,
        });
        let matchedName = '';
        bridge.commitProjectEdit((draft) => {
          const q = (cmd.objectMatch || '').trim().toLowerCase();
          let obj = draft.layoutObjects.find(
            (o) => o.id.toLowerCase() === q || o.name.toLowerCase().includes(q)
          );
          if (!obj) {
            const stIdx = findMatchingStageIndex(draft, cmd.objectMatch);
            const st = draft.stages[stIdx];
            if (st) {
              obj = draft.layoutObjects.find((o) => st.assignedObjectIds.includes(o.id));
            }
          }
          if (!obj) throw new Error(`Object "${cmd.objectMatch}" not found.`);
          matchedName = obj.name;
          if (cmd.x !== undefined) obj.geometry.position.x = Number(cmd.x);
          if (cmd.z !== undefined) obj.geometry.position.z = Number(cmd.z);
          if (cmd.dx !== undefined) obj.geometry.position.x = Number((obj.geometry.position.x + cmd.dx).toFixed(2));
          if (cmd.dz !== undefined) obj.geometry.position.z = Number((obj.geometry.position.z + cmd.dz).toFixed(2));
          if (cmd.rotationDeg !== undefined) obj.geometry.rotationDeg = Number(cmd.rotationDeg);
          if (cmd.length && cmd.length > 0.2) obj.geometry.dimensions.length = Number(cmd.length);
          if (cmd.width && cmd.width > 0.2) obj.geometry.dimensions.width = Number(cmd.width);
          if (cmd.height && cmd.height > 0.2) obj.geometry.dimensions.height = Number(cmd.height);
          // Re-seat workers assigned to this object
          const assignedWorkers = draft.workers.filter((w) => w.assignedStationId === obj!.id);
          assignedWorkers.forEach((w, wi) => {
            const pl = computeStationSidePlacement(
              obj!,
              w.placementSide === 'custom' ? 'south' : w.placementSide || 'south',
              { lengthM: draft.factory.lengthM, widthM: draft.factory.widthM },
              wi,
              assignedWorkers.length
            );
            w.position = pl.position;
            w.rotation = pl.rotationDeg;
            w.rotationDeg = pl.rotationDeg;
          });
        });
        bridge.setActiveModule('layout');
        await yieldFrame(70);
        updateLog(entry, {
          status: 'done',
          detailAr: `تم تحديث موضع/أبعاد "${matchedName}"`,
          detailEn: `Updated "${matchedName}" transform`,
        });
      } else if (cmd.type === 'add_stage') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `إضافة مرحلة جديدة "${cmd.name}" وتوصيلها بالخط`,
          labelEn: `Add new stage "${cmd.name}" and wire into line`,
        });
        bridge.commitProjectEdit((draft) => {
          const insertPos = cmd.insertAfterStage
            ? Math.min(draft.stages.length, findMatchingStageIndex(draft, cmd.insertAfterStage) + 1)
            : draft.stages.length;
          const prevSt = insertPos > 0 ? draft.stages[insertPos - 1] : undefined;
          const nextSt = insertPos < draft.stages.length ? draft.stages[insertPos] : undefined;
          const prevObj = prevSt
            ? draft.layoutObjects.find((o) => prevSt.assignedObjectIds.includes(o.id))
            : undefined;
          const ts = Date.now();
          const newStageId = `stg_ai_${ts}`;
          const newObjId = `obj_ai_${ts}`;
          const cycle = Math.max(1, Number(cmd.cycleTimeSec) || 35);
          const reqOps = Math.max(0, Math.round(cmd.requiredWorkers ?? 1));
          const x = prevObj ? Number((prevObj.geometry.position.x + 3.2).toFixed(2)) : 6;
          const z = prevObj ? prevObj.geometry.position.z : Math.round(draft.factory.widthM / 2);

          const isMach = cmd.role === 'welder' || cmd.role === 'press' || cmd.role === 'cnc' || cmd.role === 'packaging';
          const newObj: LayoutObject = {
            id: newObjId,
            name: cmd.name,
            kind: isMach ? 'machine' : 'workstation',
            category: cmd.role === 'welder' ? 'welding_machine' : cmd.role === 'inspection' ? 'testing_machine' : 'workstation',
            templateId: isMach ? 'tpl_welding_machine' : 'tpl_workstation',
            productionLineId: prevObj?.productionLineId || 'line_ai_main',
            stageId: newStageId,
            connectedToIds: nextSt && nextSt.assignedObjectIds[0] ? [nextSt.assignedObjectIds[0]] : [],
            geometry: {
              position: { x, y: 0, z },
              dimensions: { length: 2.0, width: 1.5, height: 1.5 },
              rotationDeg: prevObj?.geometry.rotationDeg || 0,
              clearanceM: 0.45,
            },
            operations: {
              processingTimeSec: Number((cycle * 0.85).toFixed(2)),
              setupTimeSec: 0,
              loadingTimeSec: Number((cycle * 0.08).toFixed(2)),
              unloadingTimeSec: Number((cycle * 0.07).toFixed(2)),
              capacity: 1,
              availability: 0.99,
              mtbfSec: 18000,
              mttrSec: 180,
              failureModel: 'weibull',
              requiredOperators: reqOps,
              batchSize: 1,
              batchMode: 'single',
              batchTransferTimeSec: 0,
            },
            rendering: { color: '#2563EB', visible: true, locked: false, layer: 'equipment' },
          };

          draft.layoutObjects.push(newObj);
          if (prevObj) prevObj.connectedToIds = [newObjId];

          const newStage = {
            id: newStageId,
            code: `OP-${String((draft.stages.length + 1) * 10).padStart(2, '0')}`,
            name: cmd.name,
            description: 'Added live by MK LineSim AI Consultant',
            processingTimeSec: newObj.operations.processingTimeSec,
            setupTimeSec: 0,
            loadingTimeSec: newObj.operations.loadingTimeSec,
            unloadingTimeSec: newObj.operations.unloadingTimeSec,
            requiredWorkers: reqOps,
            requiredMachines: 1,
            inputQty: 1,
            outputQty: 1,
            scrapRate: 0.002,
            reworkProbability: 0,
            defectModel: 'unit' as const,
            bufferCapacity: 5,
            predecessorIds: prevSt ? [prevSt.id] : [],
            successorIds: nextSt ? [nextSt.id] : [],
            assignedObjectIds: [newObjId],
            conveyorObjectId: prevSt?.conveyorObjectId,
            batchSize: 1,
            batchMode: 'single' as const,
            batchTransferTimeSec: 0,
          };

          if (prevSt) prevSt.successorIds = [newStageId];
          if (nextSt) nextSt.predecessorIds = [newStageId];
          draft.stages.splice(insertPos, 0, newStage);

          // Update product routes
          for (const prod of draft.products) {
            prod.routeStageIds = draft.stages.map((s) => s.id);
          }

          // Add matching operator(s)
          const tplW = draft.workers[0];
          for (let wi = 0; wi < reqOps; wi++) {
            const nIdx = draft.workers.length + 1;
            const pl = computeStationSidePlacement(newObj, 'south', {
              lengthM: draft.factory.lengthM,
              widthM: draft.factory.widthM,
            });
            draft.workers.push({
              ...(tplW
                ? structuredClone(tplW)
                : {
                    skillCategory: 'Assembly',
                    skillLevel: 4,
                    efficiencyFactor: 1.0,
                    walkingSpeedMps: 1.25,
                    shiftId: draft.simulationConfig.shifts[0]?.id || 'shift_day',
                    color: '#1D4ED8',
                  }),
              id: `wrk_ai_add_${ts}_${nIdx}`,
              label: `W-${String(nIdx).padStart(2, '0')}`,
              name: `Op ${cmd.name}`,
              position: pl.position,
              rotation: pl.rotationDeg,
              rotationDeg: pl.rotationDeg,
              placementSide: pl.side,
              assignedStageIds: [newStageId],
              assignedStationId: newObjId,
              assignedTo: newObjId,
            });
          }

          // Keep hall large enough & prevent overlap
          draft.factory.lengthM = Math.max(draft.factory.lengthM, Math.ceil(x + 4));
        });
        bridge.setActiveModule('layout');
        await yieldFrame(70);
        updateLog(entry, {
          status: 'done',
          detailAr: `إجمالي المراحل الآن: ${bridge.getProject().stages.length}`,
          detailEn: `Total stages now: ${bridge.getProject().stages.length}`,
        });
      } else if (cmd.type === 'remove_stage') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `حذف المرحلة "${cmd.stageMatch}" وإعادة توصيل الخط`,
          labelEn: `Remove stage "${cmd.stageMatch}" & reconnect flow`,
        });
        let removedName = '';
        bridge.commitProjectEdit((draft) => {
          if (draft.stages.length <= 1) throw new Error('Cannot remove the only remaining stage.');
          const idx = findMatchingStageIndex(draft, cmd.stageMatch);
          const target = draft.stages[idx];
          if (!target) throw new Error(`Stage "${cmd.stageMatch}" not found.`);
          removedName = target.name;
          const prevSt = idx > 0 ? draft.stages[idx - 1] : undefined;
          const nextSt = idx < draft.stages.length - 1 ? draft.stages[idx + 1] : undefined;
          if (prevSt) prevSt.successorIds = nextSt ? [nextSt.id] : [];
          if (nextSt) nextSt.predecessorIds = prevSt ? [prevSt.id] : [];
          draft.stages.splice(idx, 1);
          const objSet = new Set(target.assignedObjectIds);
          draft.layoutObjects = draft.layoutObjects.filter((o) => !objSet.has(o.id));
          draft.workers = draft.workers.filter((w) => !w.assignedStageIds.includes(target.id));
          for (const p of draft.products) {
            p.routeStageIds = p.routeStageIds.filter((sid) => sid !== target.id);
          }
        });
        await yieldFrame(60);
        updateLog(entry, {
          status: 'done',
          detailAr: `تم حذف "${removedName}" — المتبقي ${bridge.getProject().stages.length} مرحلة`,
          detailEn: `Removed "${removedName}" — ${bridge.getProject().stages.length} stages remain`,
        });
      } else if (cmd.type === 'update_factory_hall') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: 'تحديث أبعاد صالة المصنع',
          labelEn: 'Update factory hall dimensions',
        });
        bridge.commitProjectEdit((draft) => {
          if (cmd.lengthM && cmd.lengthM >= 8) draft.factory.lengthM = Number(cmd.lengthM);
          if (cmd.widthM && cmd.widthM >= 6) draft.factory.widthM = Number(cmd.widthM);
          if (cmd.heightM && cmd.heightM >= 3) draft.factory.heightM = Number(cmd.heightM);
          if (cmd.factoryName) draft.factory.name = cmd.factoryName;
        });
        const f = bridge.getProject().factory;
        await yieldFrame(50);
        updateLog(entry, {
          status: 'done',
          detailAr: `${f.lengthM}م × ${f.widthM}م × ارتفاع ${f.heightM}م`,
          detailEn: `${f.lengthM}m × ${f.widthM}m × ${f.heightM}m H`,
        });
      } else if (cmd.type === 'update_product') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: 'تحديث بيانات المنتج والهدف الإنتاجي',
          labelEn: 'Update product specs & production target',
        });
        let pName = '';
        bridge.commitProjectEdit((draft) => {
          const q = (cmd.productMatch || '').trim().toLowerCase();
          const prod =
            (q && draft.products.find((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase() === q)) ||
            draft.products[0];
          if (!prod) throw new Error('No product defined in project.');
          if (cmd.name) prod.name = cmd.name;
          if (cmd.targetQuantity && cmd.targetQuantity > 0) prod.targetQuantity = Math.round(cmd.targetQuantity);
          if (cmd.weightKg && cmd.weightKg > 0) prod.weightKg = Number(cmd.weightKg);
          if (cmd.lengthM && cmd.lengthM > 0.05) prod.dimensions.length = Number(cmd.lengthM);
          if (cmd.widthM && cmd.widthM > 0.05) prod.dimensions.width = Number(cmd.widthM);
          if (cmd.heightM && cmd.heightM > 0.05) prod.dimensions.height = Number(cmd.heightM);
          pName = `${prod.name} (هدف ${prod.targetQuantity})`;
        });
        await yieldFrame(50);
        updateLog(entry, { status: 'done', detailAr: pName, detailEn: pName });
      } else if (cmd.type === 'update_economics') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: 'تحديث بيانات التكلفة والاقتصاديات (CAPEX/ROI)',
          labelEn: 'Update factory economics & cost model',
        });
        bridge.commitProjectEdit((draft) => {
          if (!draft.economics) {
            draft.economics = {
              currency: 'EGP',
              sellingPricePerUnit: 500,
              rawMaterialCostPerUnit: 250,
              scrapCostPerUnit: 120,
              reworkCostPerCycle: 25,
              workerHourlyWage: 45,
              machineHourlyOperatingCost: 60,
              fixedOverheadPerShift: 2500,
              shiftsPerDay: 1,
              workingDaysPerYear: 280,
              annualDiscountRatePct: 12,
            };
          }
          if (cmd.currency) draft.economics.currency = cmd.currency;
          if (cmd.sellingPricePerUnit !== undefined) draft.economics.sellingPricePerUnit = cmd.sellingPricePerUnit;
          if (cmd.rawMaterialCostPerUnit !== undefined) draft.economics.rawMaterialCostPerUnit = cmd.rawMaterialCostPerUnit;
          if (cmd.scrapCostPerUnit !== undefined) draft.economics.scrapCostPerUnit = cmd.scrapCostPerUnit;
          if (cmd.workerHourlyWage !== undefined) draft.economics.workerHourlyWage = cmd.workerHourlyWage;
          if (cmd.machineHourlyOperatingCost !== undefined) draft.economics.machineHourlyOperatingCost = cmd.machineHourlyOperatingCost;
          if (cmd.fixedOverheadPerShift !== undefined) draft.economics.fixedOverheadPerShift = cmd.fixedOverheadPerShift;
          if (cmd.shiftsPerDay !== undefined) draft.economics.shiftsPerDay = cmd.shiftsPerDay;
          if (cmd.workingDaysPerYear !== undefined) draft.economics.workingDaysPerYear = cmd.workingDaysPerYear;
        });
        bridge.setActiveModule('decisionLab');
        bridge.setDecisionLabTab('economics');
        await yieldFrame(60);
        updateLog(entry, { status: 'done' });
      } else if (cmd.type === 'auto_fix_layout') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: 'تشغيل الإصلاح التلقائي للتخطيط والتوصيلات والحدود',
          labelEn: 'Run automatic layout & wiring repair',
        });
        if (bridge.autoFixIssues) {
          bridge.autoFixIssues();
        } else {
          bridge.commitProjectEdit((draft) => {
            reshapeLayoutInPlace(draft, { shape: 'straight' });
          });
        }
        await yieldFrame(70);
        const rem = validateProject(bridge.getProject()).filter((x) => x.severity === 'error').length;
        updateLog(entry, {
          status: 'done',
          detailAr: `الأخطاء المتبقية بعد الإصلاح: ${rem}`,
          detailEn: `Remaining errors after fix: ${rem}`,
        });
      } else if (cmd.type === 'audit_model') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: 'فحص وتدقيق حسابات وفيزياء النموذج الهندسي',
          labelEn: 'Audit model physics, math & layout integrity',
        });
        const audit = auditProjectAndSimulationIntegrity(
          bridge.getProject(),
          latestSimResult || bridge.getProject().lastSimulationResult
        );
        await yieldFrame(60);
        updateLog(entry, {
          status: audit.criticalCount > 0 ? 'error' : 'done',
          detailAr: audit.summaryAr,
          detailEn: audit.summaryEn,
        });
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

  // Always run an independent Engineering & Physics Self-Audit after executing commands
  const finalProject = bridge.getProject();
  const auditReport = auditProjectAndSimulationIntegrity(
    finalProject,
    latestSimResult || finalProject.lastSimulationResult
  );

  return {
    logs,
    latestSimResult,
    latestMcReport,
    latestTocReport,
    auditReport,
    builtProject,
  };
}
