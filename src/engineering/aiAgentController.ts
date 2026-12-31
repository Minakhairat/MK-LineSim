import {
  AppLanguage,
  FactoryEconomicsConfig,
  FactoryZone,
  LayoutObject,
  ProjectData,
  ScenarioRecord,
  SimulationResult,
  ViewportMode,
  WorkspaceModuleId,
  ZoneType,
} from '../types/project';
import { DecisionLabTabId } from '../store/useAppStore';
import { DiscreteEventSimulationEngine } from '../simulation/desEngine';
import { validateProject } from '../simulation/validator';
import { autoFixProjectIssues } from '../simulation/autoWire';
import { runMonteCarloReplicationsAsync, MonteCarloReport } from './monteCarloEngine';
import { runTocOptimizationStudyAsync, TocOptimizationReport } from './lineBalancingEngine';
import { AiLineBlueprint, AiStationRole, compileBlueprintToProject } from './aiBlueprintCompiler';
import {
  LineLayoutShape,
  SupermarketLayoutSpec,
  reshapeLayoutInPlace,
  rotateEntireLayoutInPlace,
} from './layoutReshaper';
import {
  EngineeringAuditReport,
  auditProjectAndSimulationIntegrity,
} from './aiAuditEngine';
import {
  CardinalPlacementSide,
  computeStationSidePlacement,
} from './conveyorWorkerAssignment';
import { exportExecutiveDecisionPdf } from '../utils/reportExporter';
import { RawCadBox, buildProjectFromCadGeometry } from './cadLayoutImporter';

export interface AiMasterPlanItem {
  label: string;
  layer: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotationDeg?: number;
}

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
      orientationDeg?: 0 | 90 | 180 | 270;
      legCounts?: [number, number, number];
      turnAfterStage?: number;
      aisleWidthM?: number;
      supermarket?: SupermarketLayoutSpec;
      finishedGoodsLocation?: 'center' | 'end' | 'left' | 'right';
    }
  | {
      type: 'rotate_layout';
      angleDeg: 90 | 180 | 270;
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
      name?: string;
      color?: string;
    }
  | {
      type: 'batch_transform_objects';
      transforms: Array<{
        objectMatch: string;
        x?: number;
        z?: number;
        dx?: number;
        dz?: number;
        rotationDeg?: number;
        length?: number;
        width?: number;
        height?: number;
        name?: string;
        color?: string;
      }>;
    }
  | {
      type: 'add_object';
      name: string;
      kind: LayoutObject['kind'];
      category?: LayoutObject['category'];
      x: number;
      z: number;
      length?: number;
      width?: number;
      height?: number;
      rotationDeg?: number;
      color?: string;
      stageMatch?: string;
      speedMps?: number;
      capacity?: number;
    }
  | {
      type: 'delete_object';
      objectMatch: string;
    }
  | {
      type: 'add_zone';
      name: string;
      zoneType?: ZoneType;
      x: number;
      z: number;
      length: number;
      width: number;
      color?: string;
    }
  | {
      type: 'update_zone';
      zoneMatch: string;
      name?: string;
      x?: number;
      z?: number;
      length?: number;
      width?: number;
      color?: string;
    }
  | {
      type: 'delete_zone';
      zoneMatch: string;
    }
  | {
      type: 'add_worker';
      name?: string;
      stageMatch: string;
      side?: CardinalPlacementSide;
    }
  | {
      type: 'remove_worker';
      workerMatch: string;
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
      type: 'build_master_plan';
      factoryName: string;
      lengthM: number;
      widthM: number;
      heightM?: number;
      industryType?: string;
      description?: string;
      workerCount?: number;
      shiftCount?: number;
      targetUnitsPerShift?: number;
      cycleTimeSec?: number;
      items: AiMasterPlanItem[];
    }
  | {
      type: 'toggle_guided_mode';
      enabled: boolean;
    }
  | {
      type: 'toggle_spaghetti_overlay';
      enabled: boolean;
    }
  | {
      type: 'toggle_walk_mode';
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
  setSpaghettiOverlayEnabled?: (enabled: boolean) => void;
  setWalkMode3D?: (enabled: boolean) => void;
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
    blueprint?: AiLineBlueprint;
    highlightsAr?: string[];
    highlightsEn?: string[];
    validationErrors: number;
  };
}

function yieldFrame(ms = 60): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findMatchingStageIndex(project: ProjectData, matchRaw: string): number {
  const q = (matchRaw || '').trim().toLowerCase();
  if (!q) return -1;
  if (q === 'bottleneck' || q === 'الخنق' || q === 'نقطة الخنق') {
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
    let maxIdx = 0;
    let maxCycle = -1;
    project.stages.forEach((s, i) => {
      const c = (s.processingTimeSec || 0) + (s.loadingTimeSec || 0) + (s.unloadingTimeSec || 0);
      if (c > maxCycle && s.batchMode !== 'collect_batch') {
        maxCycle = c;
        maxIdx = i;
      }
    });
    return project.stages.length > 0 ? maxIdx : -1;
  }

  // Exact ID or OP code
  let idx = project.stages.findIndex(
    (s) => s.id.toLowerCase() === q || s.code.toLowerCase() === q
  );
  if (idx >= 0) return idx;

  // Substring name match (check BEFORE bare digits so "welder 5" matches Welder 5, not stage index 5!)
  idx = project.stages.findIndex((s) => s.name.toLowerCase().includes(q));
  if (idx >= 0) return idx;

  // Pure 1-based stage index (e.g. "9", "stage 9", "مرحلة 9")
  const numMatch = q.match(/^(?:stage|op|مرحلة|مرحل[ةه]|محطة)?\s*#?(\d{1,2})$/i);
  if (numMatch) {
    const oneBased = Number(numMatch[1]);
    if (oneBased >= 1 && oneBased <= project.stages.length) return oneBased - 1;
  }

  return -1;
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
        let compiled = compileBlueprintToProject(cmd.blueprint);
        if (validateProject(compiled).length > 0) {
          compiled = autoFixProjectIssues(compiled);
        }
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
      } else if (cmd.type === 'build_master_plan') {
        const hallL = Math.max(16, Math.min(600, Math.round(Number(cmd.lengthM) || 80)));
        const hallW = Math.max(12, Math.min(400, Math.round(Number(cmd.widthM) || 50)));
        const planName = (cmd.factoryName || 'AI Mega Factory Master Plan').trim();
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `بناء مخطط المصنع الكبير (${hallL}م × ${hallW}م): ${planName}`,
          labelEn: `Build mega-factory master plan (${hallL}m × ${hallW}m): ${planName}`,
        });

        const rawBoxes: RawCadBox[] = (Array.isArray(cmd.items) ? cmd.items : [])
          .filter((it) => it && Number.isFinite(Number(it.cx)) && Number.isFinite(Number(it.cy)))
          .slice(0, 500)
          .map((it) => ({
            cx: Number(it.cx),
            cy: Number(it.cy),
            w: Math.max(0.6, Number(it.w) || 2.2),
            h: Math.max(0.5, Number(it.h) || 1.6),
            rotationDeg: Number.isFinite(Number(it.rotationDeg)) ? Number(it.rotationDeg) : 0,
            layer: String(it.layer || 'machine'),
            label: String(it.label || '').trim(),
            source: 'vision_ai' as const,
          }));

        if (rawBoxes.length === 0) {
          throw new Error('Master plan items array is empty.');
        }

        const summary = buildProjectFromCadGeometry({
          name: planName,
          rawBoxes,
          rawTexts: [],
          unitScaleToMeters: 1,
          detectedUnit: 'm',
          hasExplicitUnitHeader: true,
          format: 'ai_master_plan',
          invertY: false,
          explicitHallDims: { lengthM: hallL, widthM: hallW },
          engineLabel: 'AI Master-Plan Architect',
        });

        const compiled = summary.project;
        if (cmd.heightM && Number(cmd.heightM) >= 4) {
          compiled.factory.heightM = Math.min(24, Number(cmd.heightM));
        }
        if (cmd.industryType) compiled.industryType = cmd.industryType;
        if (cmd.description) compiled.description = cmd.description;

        // Honor requested shiftCount (1..3 consecutive 8h shifts)
        if (cmd.shiftCount && Number.isFinite(Number(cmd.shiftCount)) && Number(cmd.shiftCount) >= 1) {
          const shiftCnt = Math.max(1, Math.min(3, Math.round(Number(cmd.shiftCount))));
          const shiftDurSec = 28800; // 8h per shift
          compiled.simulationConfig.durationSec = shiftCnt * shiftDurSec;
          compiled.simulationConfig.shifts = Array.from({ length: shiftCnt }, (_, si) => ({
            id: `shift_${si + 1}`,
            name:
              si === 0
                ? 'Shift 1 (08:00–16:00)'
                : si === 1
                ? 'Shift 2 (16:00–00:00)'
                : 'Shift 3 (00:00–08:00)',
            startSec: si * shiftDurSec,
            durationSec: shiftDurSec,
            breaks: [
              {
                id: `brk_${si + 1}`,
                name: `Shift ${si + 1} Break (30m)`,
                startSec: si * shiftDurSec + 14400,
                durationSec: 1800,
              },
            ],
          }));
          // Keep workers assigned to valid shift 1 (or plant-wide empty shiftId so all shifts operate)
          for (const w of compiled.workers) {
            w.shiftId = shiftCnt > 1 ? '' : compiled.simulationConfig.shifts[0].id;
          }
        }

        // Honor requested targetUnitsPerShift (and tune arrival/cycle time proportionally so DES runs cleanly)
        if (
          cmd.targetUnitsPerShift &&
          Number.isFinite(Number(cmd.targetUnitsPerShift)) &&
          Number(cmd.targetUnitsPerShift) >= 10
        ) {
          const targetPerShift = Math.max(10, Math.min(250_000, Math.round(Number(cmd.targetUnitsPerShift))));
          const shiftCnt = Math.max(1, compiled.simulationConfig.shifts.length);
          const totalTarget = targetPerShift * shiftCnt;
          if (compiled.products[0]) {
            compiled.products[0].targetQuantity = totalTarget;
          }
          compiled.simulationConfig.maxPlannedUnits = totalTarget;
          const schedSecPerShift = 27000; // 7.5h scheduled per 8h shift
          const taktSec = Math.max(2, Math.min(180, schedSecPerShift / targetPerShift));
          compiled.simulationConfig.arrivalIntervalSec = Number(Math.max(2, taktSec).toFixed(2));
          for (const st of compiled.stages) {
            st.processingTimeSec = Number(Math.max(1.5, taktSec * 0.85).toFixed(2));
            st.loadingTimeSec = Number(Math.min(2, taktSec * 0.08).toFixed(2));
            st.unloadingTimeSec = Number(Math.min(2, taktSec * 0.08).toFixed(2));
          }
          for (const obj of compiled.layoutObjects) {
            if (obj.kind === 'machine' || obj.kind === 'workstation') {
              obj.operations.processingTimeSec = Number(Math.max(1.5, taktSec * 0.85).toFixed(2));
            }
          }
        }

        // Honor explicit requested cycleTimeSec (e.g. "25 s cycle time")
        if (cmd.cycleTimeSec && Number.isFinite(Number(cmd.cycleTimeSec)) && Number(cmd.cycleTimeSec) >= 1) {
          const reqCt = Math.max(1, Math.min(600, Number(cmd.cycleTimeSec)));
          const loadSec = Number(Math.min(2, reqCt * 0.1).toFixed(2));
          const unloadSec = Number(Math.min(2, reqCt * 0.1).toFixed(2));
          const procSec = Number(Math.max(0.5, reqCt - loadSec - unloadSec).toFixed(2));
          for (const st of compiled.stages) {
            st.processingTimeSec = procSec;
            st.loadingTimeSec = loadSec;
            st.unloadingTimeSec = unloadSec;
          }
          for (const obj of compiled.layoutObjects) {
            if (obj.kind === 'machine' || obj.kind === 'workstation') {
              obj.operations.processingTimeSec = procSec;
              obj.operations.loadingTimeSec = loadSec;
              obj.operations.unloadingTimeSec = unloadSec;
            }
          }
          if (!cmd.targetUnitsPerShift) {
            compiled.simulationConfig.arrivalIntervalSec = Number(Math.max(2, reqCt).toFixed(2));
            const schedSec = Math.max(3600, compiled.simulationConfig.durationSec * 0.9375);
            const achievable = Math.max(10, Math.floor((schedSec / reqCt) * 0.9));
            compiled.simulationConfig.maxPlannedUnits = achievable;
            if (compiled.products[0]) compiled.products[0].targetQuantity = achievable;
          }
        }

        // Preserve exact requested hall dimensions (never pad +4m over user-specified master plan)
        compiled.factory.lengthM = hallL;
        compiled.factory.widthM = hallW;

        // Honor requested workerCount (both upscaling and downscaling cleanly across active stages/machines)
        if (cmd.workerCount && Number.isFinite(Number(cmd.workerCount)) && Number(cmd.workerCount) >= 1) {
          const reqWorkers = Math.max(1, Math.min(500, Math.round(Number(cmd.workerCount))));
          const shiftCnt = compiled.simulationConfig.shifts.length;
          const workerShiftId = shiftCnt > 1 ? '' : compiled.simulationConfig.shifts[0]?.id || 'shift_1';
          const stagePool = compiled.stages;
          const machineObjs = compiled.layoutObjects.filter((o) => o.kind === 'machine' || o.kind === 'workstation');
          if (stagePool.length > 0 && reqWorkers < compiled.workers.length) {
            const trimmed = [];
            for (let wi = 0; wi < reqWorkers; wi++) {
              const assignedIds: string[] = [];
              for (let si = 0; si < stagePool.length; si++) {
                if (Math.floor((si * reqWorkers) / stagePool.length) === wi) {
                  assignedIds.push(stagePool[si].id);
                }
              }
              if (assignedIds.length === 0) assignedIds.push(stagePool[wi % stagePool.length].id);
              const anchorStage = stagePool.find((s) => s.id === assignedIds[0]) || stagePool[0];
              const hostObj =
                compiled.layoutObjects.find((o) => anchorStage.assignedObjectIds.includes(o.id)) ||
                machineObjs[wi % Math.max(1, machineObjs.length)];
              const wx = hostObj
                ? Math.max(1, Math.min(hallL - 1, hostObj.geometry.position.x))
                : Math.max(1, Math.min(hallL - 1, 4 + (wi % 20) * 2));
              const wz = hostObj
                ? Math.max(1, Math.min(hallW - 1, hostObj.geometry.position.z + (wi % 2 === 0 ? 1.35 : -1.35)))
                : Math.max(1, Math.min(hallW - 1, 4 + Math.floor(wi / 20) * 3));
              trimmed.push({
                id: `wrk_mp_${wi + 1}`,
                name: `Operator ${wi + 1}`,
                label: `W${wi + 1}`,
                color: '#2563EB',
                assignedStageIds: assignedIds,
                assignedStationId: hostObj?.id,
                assignedTo: hostObj?.id,
                placementSide: (wi % 2 === 0 ? 'south' : 'north') as 'south' | 'north',
                position: { x: Number(wx.toFixed(2)), y: 0, z: Number(wz.toFixed(2)) },
                rotation: wi % 2 === 0 ? 180 : 0,
                rotationDeg: wi % 2 === 0 ? 180 : 0,
                shiftId: workerShiftId,
                skillCategory: 'General Operator',
                skillLevel: 3,
                efficiencyFactor: 1,
                walkingSpeedMps: 1.2,
              });
            }
            compiled.workers = trimmed;
          } else if (stagePool.length > 0 && reqWorkers > compiled.workers.length) {
            for (let wi = compiled.workers.length; wi < reqWorkers; wi++) {
              const st = stagePool[wi % stagePool.length];
              const hostObj =
                machineObjs[wi % Math.max(1, machineObjs.length)] ||
                compiled.layoutObjects.find((o) => st.assignedObjectIds.includes(o.id));
              const wx = hostObj
                ? Math.max(1, Math.min(hallL - 1, hostObj.geometry.position.x + ((wi % 3) - 1) * 0.7))
                : Math.max(1, Math.min(hallL - 1, 4 + (wi % 20) * 2));
              const wz = hostObj
                ? Math.max(1, Math.min(hallW - 1, hostObj.geometry.position.z + (wi % 2 === 0 ? 1.35 : -1.35)))
                : Math.max(1, Math.min(hallW - 1, 4 + Math.floor(wi / 20) * 3));
              compiled.workers.push({
                id: `wrk_mp_${wi + 1}`,
                name: `Operator ${wi + 1}`,
                label: `W${wi + 1}`,
                color: '#2563EB',
                assignedStageIds: [st.id],
                assignedStationId: hostObj?.id,
                assignedTo: hostObj?.id,
                placementSide: wi % 2 === 0 ? 'south' : 'north',
                position: { x: Number(wx.toFixed(2)), y: 0, z: Number(wz.toFixed(2)) },
                rotation: wi % 2 === 0 ? 180 : 0,
                rotationDeg: wi % 2 === 0 ? 180 : 0,
                shiftId: workerShiftId,
                skillCategory: 'General Operator',
                skillLevel: 3,
                efficiencyFactor: 1,
                walkingSpeedMps: 1.2,
              });
            }
          }
        }

        // Keep productionLines metadata synchronized with final worker & target overrides
        if (compiled.productionLines.length > 0) {
          const shiftCnt = Math.max(1, compiled.simulationConfig.shifts.length);
          const totalTarget = compiled.products[0]?.targetQuantity ?? 450;
          const targetPerShift = cmd.targetUnitsPerShift
            ? Math.max(10, Math.min(250_000, Math.round(Number(cmd.targetUnitsPerShift))))
            : Math.max(1, Math.round(totalTarget / shiftCnt));
          const lineCount = compiled.productionLines.length;
          const objLineMap = new Map<string, string>();
          for (const obj of compiled.layoutObjects) {
            if (obj.productionLineId) objLineMap.set(obj.id, obj.productionLineId);
          }
          const stageLineMap = new Map<string, string>();
          for (const st of compiled.stages) {
            const lid = st.assignedObjectIds.map((oid) => objLineMap.get(oid)).find(Boolean);
            if (lid) stageLineMap.set(st.id, lid);
          }
          const lineWorkerCounts = new Map<string, number>();
          for (const w of compiled.workers) {
            const primaryStageId = w.assignedStageIds?.[0];
            const lid = (primaryStageId && stageLineMap.get(primaryStageId)) || compiled.productionLines[0].id;
            lineWorkerCounts.set(lid, (lineWorkerCounts.get(lid) || 0) + 1);
          }
          compiled.productionLines.forEach((line) => {
            line.targetCapacityPerShift = Math.max(1, Math.round(targetPerShift / lineCount));
            line.workerCount = lineWorkerCounts.get(line.id) ?? Math.max(0, Math.round(compiled.workers.length / lineCount));
          });
        }

        const extraSpecNotesAr: string[] = [];
        const extraSpecNotesEn: string[] = [];
        if (cmd.workerCount || cmd.shiftCount || cmd.targetUnitsPerShift) {
          const shiftCnt = compiled.simulationConfig.shifts.length;
          const totalTarget = compiled.products[0]?.targetQuantity ?? 500;
          const targetPerShift = cmd.targetUnitsPerShift
            ? Math.max(10, Math.min(250_000, Math.round(Number(cmd.targetUnitsPerShift))))
            : Math.round(totalTarget / Math.max(1, shiftCnt));
          const targetTxtAr =
            shiftCnt > 1
              ? `${targetPerShift.toLocaleString()} وحدة/وردية (${shiftCnt} ورديات = ${totalTarget.toLocaleString()} وحدة/يوم)`
              : `${targetPerShift.toLocaleString()} وحدة/وردية`;
          const targetTxtEn =
            shiftCnt > 1
              ? `${targetPerShift.toLocaleString()} units/shift (${shiftCnt} shifts = ${totalTarget.toLocaleString()} units/day)`
              : `${targetPerShift.toLocaleString()} units/shift`;
          extraSpecNotesAr.push(
            `العمالة والورديات: ${compiled.workers.length} عامل · ${shiftCnt} وردية (${Math.round(compiled.simulationConfig.durationSec / 3600)} ساعة) · المستهدف: ${targetTxtAr}.`
          );
          extraSpecNotesEn.push(
            `Workforce & Shifts: ${compiled.workers.length} workers · ${shiftCnt} shift(s) (${Math.round(compiled.simulationConfig.durationSec / 3600)}h) · Target: ${targetTxtEn}.`
          );
        }

        const issues = validateProject(compiled);
        const errCnt = issues.filter((x) => x.severity === 'error').length;
        const ok = await bridge.importProjectJson(JSON.stringify(compiled));
        if (!ok) throw new Error('Failed to import mega-factory master plan project.');
        builtProject = {
          project: compiled,
          highlightsAr: [...summary.notesAr, ...extraSpecNotesAr],
          highlightsEn: [...summary.notesEn, ...extraSpecNotesEn],
          validationErrors: errCnt,
        };
        bridge.setActiveModule('layout');
        bridge.setViewportMode('split');
        await yieldFrame(100);
        updateLog(entry, {
          status: 'done',
          detailAr: `${compiled.factory.lengthM}×${compiled.factory.widthM}م · ${compiled.layoutObjects.length} عنصر · ${compiled.factory.zones.length} منطقة · ${compiled.workers.length} عامل · ${errCnt} أخطاء`,
          detailEn: `${compiled.factory.lengthM}×${compiled.factory.widthM}m · ${compiled.layoutObjects.length} objects · ${compiled.factory.zones.length} zones · ${compiled.workers.length} workers · ${errCnt} errors`,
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
          u_shape_90: 'حرف U ملفوف 90° (جناح شمال ← وسط ← جناح يمين)',
          l_shape: 'حرف L (بزاوية 90°)',
          s_shape: 'حرف S (متعرج 3 صفوف)',
          straight: 'خط مستقيم',
          parallel_two_lines: 'صفين متوازيين',
        };
        const shapeNamesEn: Record<LineLayoutShape, string> = {
          u_shape: 'U-Shape (Lean U-Cell)',
          u_shape_90: '90°-Rotated 3-Wing U-Cell (Left → Middle → Right)',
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
          supermarketRacksCreated: 0,
          factoryLengthM: 0,
          factoryWidthM: 0,
        };
        bridge.commitProjectEdit((draft) => {
          outcome = reshapeLayoutInPlace(draft, {
            shape,
            orientationDeg: cmd.orientationDeg,
            legCounts: cmd.legCounts,
            turnAfterStage: cmd.turnAfterStage,
            aisleWidthM: cmd.aisleWidthM,
            supermarket: cmd.supermarket,
            finishedGoodsLocation: cmd.finishedGoodsLocation,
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
          detailAr: `نقل ${outcome.stagesRepositioned} مرحلة و${outcome.conveyorsUpdated} سير و${outcome.workersRepositioned} عامل${outcome.supermarketRacksCreated > 0 ? ` · سوبرماركت ${outcome.supermarketRacksCreated} رف مُعرّف` : ''}${cmd.finishedGoodsLocation === 'center' ? ' · المنتج التام بالمنتصف' : ''} · صالة ${outcome.factoryLengthM}×${outcome.factoryWidthM}م · ${errCnt} أخطاء / ${warnCnt} تنبيهات`,
          detailEn: `Moved ${outcome.stagesRepositioned} stages, ${outcome.conveyorsUpdated} conveyors, ${outcome.workersRepositioned} workers${outcome.supermarketRacksCreated > 0 ? ` · ${outcome.supermarketRacksCreated} Supermarket racks` : ''}${cmd.finishedGoodsLocation === 'center' ? ' · Center FG' : ''} · Hall ${outcome.factoryLengthM}×${outcome.factoryWidthM}m · ${errCnt} err / ${warnCnt} warn`,
        });
      } else if (cmd.type === 'rotate_layout') {
        const angle = (cmd.angleDeg === 180 || cmd.angleDeg === 270 ? cmd.angleDeg : 90) as 90 | 180 | 270;
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `لف تخطيط المصنع بالكامل ${angle}°`,
          labelEn: `Rotate entire factory layout ${angle}°`,
        });
        let rotOut = { objectsRotated: 0, workersRotated: 0, factoryLengthM: 0, factoryWidthM: 0 };
        bridge.commitProjectEdit((draft) => {
          rotOut = rotateEntireLayoutInPlace(draft, angle);
        });
        bridge.setActiveModule('layout');
        await yieldFrame(80);
        updateLog(entry, {
          status: 'done',
          detailAr: `تم لف ${rotOut.objectsRotated} عنصر و${rotOut.workersRotated} عامل · صالة ${rotOut.factoryLengthM}×${rotOut.factoryWidthM}م`,
          detailEn: `Rotated ${rotOut.objectsRotated} objects & ${rotOut.workersRotated} workers · Hall ${rotOut.factoryLengthM}×${rotOut.factoryWidthM}m`,
        });
      } else if (cmd.type === 'move_object') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `تحريك/تعديل العنصر "${cmd.objectMatch}"`,
          labelEn: `Move/edit "${cmd.objectMatch}"`,
        });
        let matchedName = '';
        bridge.commitProjectEdit((draft) => {
          const q = (cmd.objectMatch || '').trim().toLowerCase();
          let obj = draft.layoutObjects.find(
            (o) => o.id.toLowerCase() === q || o.name.toLowerCase().includes(q)
          );
          if (!obj) {
            const stIdx = findMatchingStageIndex(draft, cmd.objectMatch);
            if (stIdx >= 0) {
              const st = draft.stages[stIdx];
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
          if (cmd.name) obj.name = cmd.name;
          if (cmd.color) obj.rendering.color = cmd.color;
          // Auto-expand hall if object moved near edge
          draft.factory.lengthM = Math.max(draft.factory.lengthM, Math.ceil(obj.geometry.position.x + obj.geometry.dimensions.length + 2));
          draft.factory.widthM = Math.max(draft.factory.widthM, Math.ceil(obj.geometry.position.z + obj.geometry.dimensions.width + 2));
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
          detailAr: `تم تحديث "${matchedName}"`,
          detailEn: `Updated "${matchedName}"`,
        });
      } else if (cmd.type === 'batch_transform_objects') {
        const list = Array.isArray(cmd.transforms) ? cmd.transforms : [];
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `تعديل وتحريك ${list.length} عنصر دفعة واحدة في المخطط`,
          labelEn: `Batch-transform ${list.length} layout objects`,
        });
        let movedCount = 0;
        bridge.commitProjectEdit((draft) => {
          for (const tr of list) {
            const q = (tr.objectMatch || '').trim().toLowerCase();
            if (!q) continue;
            let obj = draft.layoutObjects.find(
              (o) => o.id.toLowerCase() === q || o.name.toLowerCase().includes(q)
            );
            if (!obj) {
              const stIdx = findMatchingStageIndex(draft, tr.objectMatch);
              if (stIdx >= 0) {
                const st = draft.stages[stIdx];
                obj = draft.layoutObjects.find((o) => st.assignedObjectIds.includes(o.id));
              }
            }
            if (!obj) continue;
            if (tr.x !== undefined) obj.geometry.position.x = Number(tr.x);
            if (tr.z !== undefined) obj.geometry.position.z = Number(tr.z);
            if (tr.dx !== undefined) obj.geometry.position.x = Number((obj.geometry.position.x + tr.dx).toFixed(2));
            if (tr.dz !== undefined) obj.geometry.position.z = Number((obj.geometry.position.z + tr.dz).toFixed(2));
            if (tr.rotationDeg !== undefined) obj.geometry.rotationDeg = Number(tr.rotationDeg);
            if (tr.length && tr.length > 0.2) obj.geometry.dimensions.length = Number(tr.length);
            if (tr.width && tr.width > 0.2) obj.geometry.dimensions.width = Number(tr.width);
            if (tr.height && tr.height > 0.2) obj.geometry.dimensions.height = Number(tr.height);
            if (tr.name) obj.name = tr.name;
            if (tr.color) obj.rendering.color = tr.color;
            draft.factory.lengthM = Math.max(draft.factory.lengthM, Math.ceil(obj.geometry.position.x + obj.geometry.dimensions.length + 2));
            draft.factory.widthM = Math.max(draft.factory.widthM, Math.ceil(obj.geometry.position.z + obj.geometry.dimensions.width + 2));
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
            movedCount++;
          }
        });
        bridge.setActiveModule('layout');
        await yieldFrame(70);
        updateLog(entry, {
          status: 'done',
          detailAr: `تم تعديل ${movedCount} عنصر بنجاح`,
          detailEn: `Transformed ${movedCount} object(s)`,
        });
      } else if (cmd.type === 'add_object') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `إضافة عنصر جديد "${cmd.name}" (${cmd.kind})`,
          labelEn: `Add new ${cmd.kind} "${cmd.name}"`,
        });
        bridge.commitProjectEdit((draft) => {
          const ts = Date.now();
          const stIdx = cmd.stageMatch ? findMatchingStageIndex(draft, cmd.stageMatch) : -1;
          const linkedStageId = stIdx >= 0 ? draft.stages[stIdx].id : undefined;
          const newObj: LayoutObject = {
            id: `obj_ai_${cmd.kind}_${ts}_${i}`,
            name: cmd.name,
            kind: cmd.kind || 'storage',
            category:
              cmd.category ||
              (cmd.kind === 'storage'
                ? 'storage_rack'
                : cmd.kind === 'conveyor'
                ? 'conveyor_belt'
                : cmd.kind === 'vehicle'
                ? 'agv_cart'
                : 'workstation'),
            templateId:
              cmd.kind === 'storage'
                ? 'tpl_storage_rack'
                : cmd.kind === 'conveyor'
                ? 'tpl_conveyor_belt'
                : cmd.kind === 'vehicle'
                ? 'tpl_agv_cart'
                : 'tpl_workstation',
            productionLineId: 'line_ai_main',
            stageId: linkedStageId,
            connectedToIds: [],
            geometry: {
              position: { x: Number(cmd.x) || 4, y: 0, z: Number(cmd.z) || 4 },
              dimensions: {
                length: Math.max(0.4, Number(cmd.length) || (cmd.kind === 'storage' ? 1.6 : 2.0)),
                width: Math.max(0.4, Number(cmd.width) || (cmd.kind === 'storage' ? 1.0 : 1.2)),
                height: Math.max(0.4, Number(cmd.height) || (cmd.kind === 'storage' ? 1.8 : 1.2)),
              },
              rotationDeg: Number(cmd.rotationDeg) || 0,
              clearanceM: 0.35,
            },
            operations: {
              processingTimeSec: 0,
              setupTimeSec: 0,
              loadingTimeSec: 0,
              unloadingTimeSec: 0,
              capacity: Math.max(1, Math.round(Number(cmd.capacity) || (cmd.kind === 'storage' ? 50 : 1))),
              speedMps: cmd.kind === 'conveyor' ? Math.max(0.05, Number(cmd.speedMps) || 0.25) : undefined,
              availability: 1,
              mtbfSec: 0,
              mttrSec: 0,
              requiredOperators: 0,
            },
            rendering: {
              color: cmd.color || (cmd.kind === 'storage' ? '#059669' : '#3B82F6'),
              visible: true,
              locked: false,
              layer: cmd.kind === 'conveyor' ? 'conveyors' : cmd.kind === 'storage' ? 'storage' : 'equipment',
            },
          };
          draft.layoutObjects.push(newObj);
          draft.factory.lengthM = Math.max(draft.factory.lengthM, Math.ceil(newObj.geometry.position.x + newObj.geometry.dimensions.length + 2));
          draft.factory.widthM = Math.max(draft.factory.widthM, Math.ceil(newObj.geometry.position.z + newObj.geometry.dimensions.width + 2));
        });
        bridge.setActiveModule('layout');
        await yieldFrame(60);
        updateLog(entry, { status: 'done' });
      } else if (cmd.type === 'delete_object') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `حذف العنصر "${cmd.objectMatch}"`,
          labelEn: `Delete object "${cmd.objectMatch}"`,
        });
        let deletedNames: string[] = [];
        bridge.commitProjectEdit((draft) => {
          const q = (cmd.objectMatch || '').trim().toLowerCase();
          if (!q) throw new Error('Empty objectMatch.');
          const matches = draft.layoutObjects.filter(
            (o) => o.id.toLowerCase() === q || o.name.toLowerCase().includes(q)
          );
          if (matches.length === 0) throw new Error(`No object matching "${cmd.objectMatch}".`);
          const ids = new Set(matches.map((m) => m.id));
          deletedNames = matches.map((m) => m.name);
          draft.layoutObjects = draft.layoutObjects.filter((o) => !ids.has(o.id));
          for (const o of draft.layoutObjects) {
            o.connectedToIds = (o.connectedToIds || []).filter((cid) => !ids.has(cid));
          }
          for (const st of draft.stages) {
            st.assignedObjectIds = st.assignedObjectIds.filter((oid) => !ids.has(oid));
            if (st.conveyorObjectId && ids.has(st.conveyorObjectId)) st.conveyorObjectId = undefined;
          }
        });
        await yieldFrame(60);
        updateLog(entry, {
          status: 'done',
          detailAr: `تم حذف: ${deletedNames.join('، ')}`,
          detailEn: `Deleted: ${deletedNames.join(', ')}`,
        });
      } else if (cmd.type === 'add_zone') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `إنشاء منطقة "${cmd.name}" في المصنع`,
          labelEn: `Create factory zone "${cmd.name}"`,
        });
        bridge.commitProjectEdit((draft) => {
          const z: FactoryZone = {
            id: `zone_ai_${Date.now()}_${i}`,
            name: cmd.name,
            type: cmd.zoneType || 'raw_storage',
            position: { x: Number(cmd.x) || 6, y: 0, z: Number(cmd.z) || 6 },
            dimensions: {
              length: Math.max(1.5, Number(cmd.length) || 5),
              width: Math.max(1.5, Number(cmd.width) || 4),
            },
            rotationDeg: 0,
            color: cmd.color || '#10B981',
            locked: false,
            visible: true,
          };
          draft.factory.zones.push(z);
          draft.factory.lengthM = Math.max(draft.factory.lengthM, Math.ceil(z.position.x + z.dimensions.length / 2 + 2));
          draft.factory.widthM = Math.max(draft.factory.widthM, Math.ceil(z.position.z + z.dimensions.width / 2 + 2));
        });
        bridge.setActiveModule('layout');
        await yieldFrame(60);
        updateLog(entry, { status: 'done' });
      } else if (cmd.type === 'update_zone') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `تعديل المنطقة "${cmd.zoneMatch}"`,
          labelEn: `Update zone "${cmd.zoneMatch}"`,
        });
        bridge.commitProjectEdit((draft) => {
          const q = (cmd.zoneMatch || '').trim().toLowerCase();
          const z = draft.factory.zones.find(
            (x) => x.id.toLowerCase() === q || x.name.toLowerCase().includes(q)
          );
          if (!z) throw new Error(`Zone "${cmd.zoneMatch}" not found.`);
          if (cmd.name) z.name = cmd.name;
          if (cmd.x !== undefined) z.position.x = Number(cmd.x);
          if (cmd.z !== undefined) z.position.z = Number(cmd.z);
          if (cmd.length && cmd.length >= 1) z.dimensions.length = Number(cmd.length);
          if (cmd.width && cmd.width >= 1) z.dimensions.width = Number(cmd.width);
          if (cmd.color) z.color = cmd.color;
        });
        await yieldFrame(50);
        updateLog(entry, { status: 'done' });
      } else if (cmd.type === 'delete_zone') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `حذف المنطقة "${cmd.zoneMatch}"`,
          labelEn: `Delete zone "${cmd.zoneMatch}"`,
        });
        let removedZones: string[] = [];
        bridge.commitProjectEdit((draft) => {
          const q = (cmd.zoneMatch || '').trim().toLowerCase();
          const matched = draft.factory.zones.filter(
            (z) => z.id.toLowerCase() === q || z.name.toLowerCase().includes(q) || z.type.toLowerCase().includes(q)
          );
          if (matched.length === 0) throw new Error(`No zone matching "${cmd.zoneMatch}".`);
          removedZones = matched.map((z) => z.name);
          const ids = new Set(matched.map((z) => z.id));
          draft.factory.zones = draft.factory.zones.filter((z) => !ids.has(z.id));
        });
        await yieldFrame(50);
        updateLog(entry, {
          status: 'done',
          detailAr: `تم حذف المنطقة: ${removedZones.join('، ')}`,
          detailEn: `Removed zone: ${removedZones.join(', ')}`,
        });
      } else if (cmd.type === 'add_worker') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `إضافة عامل جديد للمرحلة "${cmd.stageMatch}"`,
          labelEn: `Add worker to stage "${cmd.stageMatch}"`,
        });
        bridge.commitProjectEdit((draft) => {
          const stIdx = findMatchingStageIndex(draft, cmd.stageMatch);
          if (stIdx < 0) throw new Error(`Stage "${cmd.stageMatch}" not found.`);
          const st = draft.stages[stIdx];
          const obj = draft.layoutObjects.find((o) => st.assignedObjectIds.includes(o.id));
          const nIdx = draft.workers.length + 1;
          const pl = obj
            ? computeStationSidePlacement(obj, cmd.side || 'south', {
                lengthM: draft.factory.lengthM,
                widthM: draft.factory.widthM,
              })
            : { position: { x: 4, y: 0, z: 4 }, rotationDeg: 0, side: 'south' as const };
          const tpl = draft.workers[0];
          draft.workers.push({
            ...(tpl
              ? structuredClone(tpl)
              : {
                  skillCategory: 'Assembly',
                  skillLevel: 4,
                  efficiencyFactor: 1.0,
                  walkingSpeedMps: 1.25,
                  shiftId: draft.simulationConfig.shifts[0]?.id || 'shift_day',
                  color: '#1D4ED8',
                }),
            id: `wrk_ai_${Date.now()}_${nIdx}`,
            label: `W-${String(nIdx).padStart(2, '0')}`,
            name: cmd.name || `Op ${st.name}`,
            position: pl.position,
            rotation: pl.rotationDeg,
            rotationDeg: pl.rotationDeg,
            placementSide: pl.side,
            assignedStageIds: [st.id],
            assignedStationId: obj?.id,
            assignedTo: obj?.id,
          });
        });
        await yieldFrame(50);
        updateLog(entry, {
          status: 'done',
          detailAr: `إجمالي العمال الآن: ${bridge.getProject().workers.length}`,
          detailEn: `Total workers now: ${bridge.getProject().workers.length}`,
        });
      } else if (cmd.type === 'remove_worker') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: `إزالة العامل "${cmd.workerMatch}"`,
          labelEn: `Remove worker "${cmd.workerMatch}"`,
        });
        bridge.commitProjectEdit((draft) => {
          const q = (cmd.workerMatch || '').trim().toLowerCase();
          const idx = draft.workers.findIndex(
            (w) =>
              w.id.toLowerCase() === q ||
              w.label.toLowerCase() === q ||
              w.name.toLowerCase().includes(q)
          );
          if (idx < 0) throw new Error(`Worker "${cmd.workerMatch}" not found.`);
          draft.workers.splice(idx, 1);
        });
        await yieldFrame(50);
        updateLog(entry, {
          status: 'done',
          detailAr: `إجمالي العمال المتبقي: ${bridge.getProject().workers.length}`,
          detailEn: `Remaining workers: ${bridge.getProject().workers.length}`,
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
          labelAr: `حذف "${cmd.stageMatch}" وتنظيف التوصيلات`,
          labelEn: `Remove "${cmd.stageMatch}" & clean references`,
        });
        let removedLabelAr = '';
        let removedLabelEn = '';
        bridge.commitProjectEdit((draft) => {
          const q = (cmd.stageMatch || '').trim().toLowerCase();
          const idx = findMatchingStageIndex(draft, cmd.stageMatch);

          if (idx >= 0) {
            if (draft.stages.length <= 1) throw new Error('Cannot remove the only remaining stage.');
            const target = draft.stages[idx];
            const prevSt = idx > 0 ? draft.stages[idx - 1] : undefined;
            const nextSt = idx < draft.stages.length - 1 ? draft.stages[idx + 1] : undefined;
            if (prevSt) prevSt.successorIds = nextSt ? [nextSt.id] : [];
            if (nextSt) nextSt.predecessorIds = prevSt ? [prevSt.id] : [];
            draft.stages.splice(idx, 1);

            const objSet = new Set(target.assignedObjectIds);
            // Also remove any dedicated racks or orphaned conveyor tied exclusively to removed stage
            for (const o of draft.layoutObjects) {
              if (o.kind === 'storage' && o.stageId === target.id) objSet.add(o.id);
            }
            draft.layoutObjects = draft.layoutObjects.filter((o) => !objSet.has(o.id));
            // Reconnect upstream object -> downstream object cleanly
            const prevObjId = prevSt?.assignedObjectIds[0];
            const nextObjId = nextSt?.assignedObjectIds[0];
            for (const o of draft.layoutObjects) {
              const hadDeleted = (o.connectedToIds || []).some((cid) => objSet.has(cid));
              o.connectedToIds = (o.connectedToIds || []).filter((cid) => !objSet.has(cid));
              if (hadDeleted && nextObjId && o.id !== nextObjId && !o.connectedToIds.includes(nextObjId)) {
                o.connectedToIds.push(nextObjId);
              }
            }
            if (prevObjId && nextObjId) {
              const prevObj = draft.layoutObjects.find((o) => o.id === prevObjId);
              if (prevObj && (prevObj.connectedToIds || []).length === 0) {
                prevObj.connectedToIds = [nextObjId];
              }
            }

            draft.workers = draft.workers.filter((w) => !w.assignedStageIds.includes(target.id));
            for (const p of draft.products) {
              p.routeStageIds = p.routeStageIds.filter((sid) => sid !== target.id);
              if (p.entryStageIds) {
                p.entryStageIds = p.entryStageIds.filter((sid) => sid !== target.id);
                if (p.entryStageIds.length === 0 && draft.stages[0]) {
                  p.entryStageIds = [draft.stages[0].id];
                }
              }
            }
            if (draft.simulationConfig.changeoverMatrix) {
              draft.simulationConfig.changeoverMatrix = draft.simulationConfig.changeoverMatrix.filter(
                (co) => co.stageId !== target.id
              );
            }
            removedLabelAr = `تم حذف المرحلة "${target.name}" — المتبقي ${draft.stages.length} مرحلة`;
            removedLabelEn = `Removed stage "${target.name}" — ${draft.stages.length} stages remain`;
            return;
          }

          // No stage matched -> check if user asked to remove a Zone (e.g. "Paint" / "دهان" zone!) or non-stage Object!
          const paintAlias = /paint|دهان|طلاء/i.test(q);
          const matchedZones = draft.factory.zones.filter((z) => {
            const zn = `${z.name} ${z.type}`.toLowerCase();
            return zn.includes(q) || (paintAlias && /paint|دهان|طلاء|dispatch|staging/i.test(zn));
          });
          const matchedObjs = draft.layoutObjects.filter((o) => {
            const on = `${o.name} ${o.category}`.toLowerCase();
            return (
              !draft.stages.some((s) => s.assignedObjectIds.includes(o.id)) &&
              (on.includes(q) || (paintAlias && /paint|دهان|طلاء/i.test(on)))
            );
          });

          if (matchedZones.length > 0 || matchedObjs.length > 0) {
            const zIds = new Set(matchedZones.map((z) => z.id));
            const oIds = new Set(matchedObjs.map((o) => o.id));
            draft.factory.zones = draft.factory.zones.filter((z) => !zIds.has(z.id));
            draft.layoutObjects = draft.layoutObjects.filter((o) => !oIds.has(o.id));
            const names = [...matchedZones.map((z) => z.name), ...matchedObjs.map((o) => o.name)].join('، ');
            removedLabelAr = `تم حذف المنطقة/العنصر: ${names} (بدون المساس بأي مرحلة إنتاج)`;
            removedLabelEn = `Removed zone/object: ${names} (all production stages untouched)`;
            return;
          }

          throw new Error(
            `No stage, zone, or object matched "${cmd.stageMatch}" — nothing was deleted.`
          );
        });
        await yieldFrame(60);
        updateLog(entry, {
          status: 'done',
          detailAr: removedLabelAr,
          detailEn: removedLabelEn,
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
          labelAr: 'تشغيل الإصلاح التلقائي الشامل (الأبعاد، السيور، المسارات، والتداخلات)',
          labelEn: 'Run comprehensive auto-repair (bounds, conveyors, routes, overlaps)',
        });
        if (bridge.autoFixIssues) {
          bridge.autoFixIssues();
        } else {
          bridge.commitProjectEdit((draft) => {
            const fixed = autoFixProjectIssues(draft);
            Object.assign(draft, fixed);
          });
        }
        await yieldFrame(70);
        const remErrors = validateProject(bridge.getProject()).filter((x) => x.severity === 'error');
        const remPreview = remErrors.slice(0, 2).map((e) => e.message).join(' | ');
        updateLog(entry, {
          status: remErrors.length > 0 ? 'error' : 'done',
          detailAr:
            remErrors.length === 0
              ? 'تم الإصلاح الكامل — 0 أخطاء هندسية متبقية!'
              : `تبقى ${remErrors.length} أخطاء: ${remPreview}`,
          detailEn:
            remErrors.length === 0
              ? 'Fully repaired — 0 validation errors remaining!'
              : `${remErrors.length} error(s) remaining: ${remPreview}`,
        });
      } else if (cmd.type === 'toggle_spaghetti_overlay') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: cmd.enabled
            ? 'تفعيل خريطة الإسباجتي ومسار الميلك مان على المخطط 2D'
            : 'إخفاء طبقة خريطة الإسباجتي',
          labelEn: cmd.enabled
            ? 'Enable Spaghetti Diagram & Milk-Run 2D overlay'
            : 'Hide Spaghetti Diagram overlay',
        });
        bridge.setSpaghettiOverlayEnabled?.(Boolean(cmd.enabled));
        if (cmd.enabled) {
          bridge.setActiveModule('layout');
          bridge.setViewportMode('2d');
        }
        await yieldFrame(60);
        updateLog(entry, { status: 'done' });
      } else if (cmd.type === 'toggle_walk_mode') {
        const entry = pushLog({
          id: logId,
          type: cmd.type,
          status: 'running',
          labelAr: cmd.enabled
            ? 'تشغيل وضع التجول الميداني للمهندس داخل المصنع (3D First-Person Walk)'
            : 'إنهاء وضع التجول 3D والعودة للكاميرا العادية',
          labelEn: cmd.enabled
            ? 'Launch 3D First-Person Engineer Walkthrough Mode'
            : 'Exit 3D Walkthrough Mode',
        });
        if (cmd.enabled) {
          bridge.setActiveModule('layout');
          bridge.setViewportMode('3d');
        }
        bridge.setWalkMode3D?.(Boolean(cmd.enabled));
        await yieldFrame(70);
        updateLog(entry, { status: 'done' });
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
