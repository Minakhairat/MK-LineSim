import {
  ChangeoverMatrixEntry,
  LayoutObject,
  ProductDefinition,
  ProductionStage,
  ProjectData,
  WorkerDefinition,
} from '../types/project';
import { computeStationSidePlacement } from './conveyorWorkerAssignment';
import { migrateProjectSchema } from '../storage/indexedDb';

export type AiStationRole =
  | 'press'
  | 'welder'
  | 'cnc'
  | 'assembly'
  | 'inspection'
  | 'finishing'
  | 'packaging'
  | 'paint'
  | 'cart_loading';

export interface AiBlueprintStation {
  name: string;
  role: AiStationRole;
  cycleTimeSec: number;
  loadTimeSec?: number;
  unloadTimeSec?: number;
  requiredWorkers?: number;
  addsRawMaterial?: boolean;
  isFinishOnly?: boolean;
  scrapRate?: number;
  reworkProbability?: number;
  availability?: number;
  batchSize?: number;
  batchMode?: 'single' | 'collect_batch' | 'unbatch';
  batchTransferTimeSec?: number;
  conveyorAfterLengthM?: number;
  conveyorSpeedMps?: number;
  changeoverSec?: number;
}

export interface AiLineBlueprint {
  projectName: string;
  factoryName: string;
  industryType: string;
  description: string;
  productName: string;
  productCode: string;
  productDimensionsM: { length: number; width: number; height: number };
  productWeightKg: number;
  targetDailyUnits: number;
  /** Explicit period for targetDailyUnits when stated by the user ('shift' vs 'day'). */
  targetPeriod?: 'shift' | 'day';
  shiftDurationHours: number;
  breakDurationMin: number;
  totalLineScrapPct: number;
  enableBreakdowns: boolean;
  breakdownLevel: 'none' | 'low' | 'medium' | 'high';
  processingCv: number;
  /** 'point_to_point' = separate belts between machines; 'shared_long_conveyor' = one continuous belt with stations on both sides */
  layoutStyle?: 'point_to_point' | 'shared_long_conveyor';
  /** Total length in meters when layoutStyle === 'shared_long_conveyor' (e.g., 40m) */
  sharedConveyorLengthM?: number;
  sharedConveyorSpeedMps?: number;
  /** Optional explicit total worker headcount distributed across stations (e.g., 48 workers across 39 stages) */
  totalWorkers?: number;
  /** True when stations/workers alternate along both North & South sides of a shared conveyor */
  dualSided?: boolean;
  /** Optional distance from line end (meters) where a testing/inspection station sits on a shared conveyor (e.g., 15m before end) */
  testingDistanceFromEndM?: number;
  dispatchCartCapacity?: number;
  secondModelName?: string;
  totalModelChangeoverMin?: number;
  changeoverTargetRoles?: AiStationRole[];
  stations: AiBlueprintStation[];
}

interface RoleVisualPreset {
  kind: LayoutObject['kind'];
  category: LayoutObject['category'];
  templateId: string;
  length: number;
  width: number;
  height: number;
  color: string;
  finishOnlyColor?: string;
  skillCategory: string;
  defaultAvail: number;
}

const ROLE_PRESETS: Record<AiStationRole, RoleVisualPreset> = {
  press: {
    kind: 'machine',
    category: 'hydraulic_press',
    templateId: 'tpl_hydraulic_press',
    length: 2.6,
    width: 1.6,
    height: 2.4,
    color: '#0F766E',
    skillCategory: 'Sheet Metal',
    defaultAvail: 0.99,
  },
  welder: {
    kind: 'machine',
    category: 'welding_machine',
    templateId: 'tpl_welding_machine',
    length: 1.8,
    width: 1.5,
    height: 2.1,
    color: '#DC2626',
    finishOnlyColor: '#EA580C',
    skillCategory: 'Spot Welding',
    defaultAvail: 0.988,
  },
  cnc: {
    kind: 'machine',
    category: 'cnc_machine',
    templateId: 'tpl_cnc_machine',
    length: 2.4,
    width: 1.8,
    height: 2.2,
    color: '#2563EB',
    skillCategory: 'CNC Machining',
    defaultAvail: 0.985,
  },
  assembly: {
    kind: 'workstation',
    category: 'workstation',
    templateId: 'tpl_workstation',
    length: 2.2,
    width: 1.5,
    height: 1.2,
    color: '#0284C7',
    skillCategory: 'Assembly',
    defaultAvail: 0.995,
  },
  inspection: {
    kind: 'workstation',
    category: 'testing_machine',
    templateId: 'tpl_testing_machine',
    length: 2.0,
    width: 1.4,
    height: 1.3,
    color: '#7C3AED',
    skillCategory: 'Quality Inspection',
    defaultAvail: 0.996,
  },
  finishing: {
    kind: 'workstation',
    category: 'workstation',
    templateId: 'tpl_workstation',
    length: 2.4,
    width: 1.6,
    height: 1.2,
    color: '#0284C7',
    skillCategory: 'Surface Finishing',
    defaultAvail: 0.995,
  },
  packaging: {
    kind: 'machine',
    category: 'packaging_machine',
    templateId: 'tpl_packaging_machine',
    length: 2.4,
    width: 1.6,
    height: 1.8,
    color: '#059669',
    skillCategory: 'Packaging',
    defaultAvail: 0.99,
  },
  paint: {
    kind: 'machine',
    category: 'painting_equipment',
    templateId: 'tpl_painting_equipment',
    length: 3.0,
    width: 1.8,
    height: 2.4,
    color: '#D97706',
    skillCategory: 'Coating & Painting',
    defaultAvail: 0.985,
  },
  cart_loading: {
    kind: 'machine',
    category: 'material_handling',
    templateId: 'tpl_material_handling',
    length: 2.4,
    width: 1.8,
    height: 1.5,
    color: '#4F46E5',
    skillCategory: 'Material Handling',
    defaultAvail: 0.995,
  },
};

function resolveReliability(level: AiLineBlueprint['breakdownLevel'], role: AiStationRole) {
  const isManual = role === 'assembly' || role === 'finishing' || role === 'inspection' || role === 'cart_loading';
  if (level === 'none') {
    return { availability: 1, mtbfSec: 72000, mttrSec: 120 };
  }
  if (level === 'low') {
    return isManual
      ? { availability: 0.995, mtbfSec: 36000, mttrSec: 180 }
      : role === 'press'
      ? { availability: 0.99, mtbfSec: 21600, mttrSec: 216 }
      : { availability: 0.988, mtbfSec: 18000, mttrSec: 216 };
  }
  if (level === 'high') {
    return isManual
      ? { availability: 0.97, mtbfSec: 10800, mttrSec: 300 }
      : { availability: 0.92, mtbfSec: 3600, mttrSec: 310 };
  }
  return isManual
    ? { availability: 0.985, mtbfSec: 18000, mttrSec: 240 }
    : { availability: 0.96, mtbfSec: 7200, mttrSec: 300 };
}

function distributeWorkersAcrossStages(
  stations: AiBlueprintStation[],
  totalWorkersRequested?: number
): number[] {
  const base = stations.map((s) => Math.max(1, Math.round(Number(s.requiredWorkers) || 1)));
  if (!totalWorkersRequested || totalWorkersRequested <= 0) return base;

  const target = Math.max(stations.length, Math.min(stations.length * 4, Math.round(totalWorkersRequested)));
  const counts = stations.map(() => 1);
  let remaining = target - stations.length;
  if (remaining <= 0) return counts;

  // Spread extra workers evenly across non-batch stations (prioritizing inspection & assembly evenly)
  const eligibleIndices = stations
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => s.role !== 'cart_loading')
    .map(({ idx }) => idx);
  const pool = eligibleIndices.length > 0 ? eligibleIndices : stations.map((_, idx) => idx);

  let cursor = 0;
  const stride = Math.max(1, Math.floor(pool.length / Math.max(1, remaining)));
  while (remaining > 0) {
    const targetIdx = pool[cursor % pool.length];
    counts[targetIdx]++;
    remaining--;
    cursor += stride;
    if (cursor >= pool.length * 4) cursor = (cursor + 1) % pool.length;
  }
  return counts;
}

/**
 * Deterministic Parametric Factory Compiler:
 * Supports BOTH:
 * 1) Point-to-point separate inter-machine conveyors (e.g. 7 welders + 6x 3m sensor belts)
 * 2) Shared continuous long conveyor belt with dual-sided stations & multi-worker distribution
 *    (e.g. 40m belt, 39 stages on North & South sides, 48 workers, testing station 15m before end)
 */
export function compileBlueprintToProject(raw: AiLineBlueprint): ProjectData {
  const now = new Date().toISOString();
  const stations =
    raw.stations.length > 0
      ? raw.stations.slice(0, 60)
      : [{ name: 'Station 1', role: 'assembly' as AiStationRole, cycleTimeSec: 30 }];

  const prodL = Math.max(0.15, Math.min(2.5, Number(raw.productDimensionsM?.length) || 0.5));
  const prodW = Math.max(0.15, Math.min(2.0, Number(raw.productDimensionsM?.width) || 0.4));
  const prodH = Math.max(0.1, Math.min(2.0, Number(raw.productDimensionsM?.height) || 0.3));
  const prodWeight = Math.max(0.2, Number(raw.productWeightKg) || 5.0);

  const shiftHours = Math.max(1, Math.min(24, Number(raw.shiftDurationHours) || 8));
  const durationSec = Math.round(shiftHours * 3600);
  const breakMin = Math.max(
    0,
    Math.min(shiftHours * 20, Number(raw.breakDurationMin) || (shiftHours >= 10 ? 45 : 30))
  );
  const breakSec = Math.round(breakMin * 60);

  const breaks =
    breakSec <= 0
      ? []
      : shiftHours >= 10 && breakSec >= 2700
      ? [
          { id: 'brk_lunch', name: 'Meal Break (30m)', startSec: 14400, durationSec: 1800 },
          { id: 'brk_ot', name: 'Overtime Break', startSec: 28800, durationSec: breakSec - 1800 },
        ]
      : [
          {
            id: 'brk_main',
            name: `Shift Break (${Math.round(breakMin)}m)`,
            startSec: Math.round(durationSec / 2),
            durationSec: breakSec,
          },
        ];

  const totalLineScrap = Math.max(0, Math.min(0.25, (Number(raw.totalLineScrapPct) || 0) / 100));
  const mfgStationsCount = Math.max(
    1,
    stations.filter((s) => s.role !== 'cart_loading' && s.batchMode !== 'collect_batch').length
  );
  const distributedScrapPerStage =
    totalLineScrap > 0 ? Number((1 - Math.pow(1 - totalLineScrap, 1 / mfgStationsCount)).toFixed(5)) : 0;

  const isSharedBelt =
    raw.layoutStyle === 'shared_long_conveyor' ||
    ((raw.sharedConveyorLengthM ?? 0) >= 8 && stations.length >= 4);

  const workerCountsPerStage = distributeWorkersAcrossStages(stations, raw.totalWorkers);

  const objects: LayoutObject[] = [];
  const stageList: ProductionStage[] = [];
  const workers: WorkerDefinition[] = [];

  const includeSecondModel = Boolean(
    (raw.totalModelChangeoverMin && raw.totalModelChangeoverMin > 0) ||
      (raw.secondModelName && raw.secondModelName.trim().length > 0)
  );

  const hasCarts = (raw.dispatchCartCapacity ?? 0) > 1;
  const lineZ = isSharedBelt ? 9.0 : 8.0;

  let factoryL = 40;
  let factoryW = isSharedBelt ? 18 : 16;
  const factoryH = 6;
  let cartX = 35;

  if (isSharedBelt) {
    // === SHARED CONTINUOUS LONG CONVEYOR MODE (e.g., 40m belt, 39 stages, 48 workers on both sides) ===
    const dualSided = raw.dualSided !== false;
    const convWidth = 1.0;
    const convStartX = 5.0;
    const requestedBeltLen = Math.max(10, Number(raw.sharedConveyorLengthM) || stations.length * 1.2);
    const perSideCount = dualSided ? Math.ceil(stations.length / 2) : stations.length;
    const pitchPerSide = requestedBeltLen / Math.max(1, perSideCount);
    // Size stations compactly when dense (e.g., 39 stations along 40m or 60 stations along 80m => zero collisions & exact requested belt length!)
    const stationClearance = pitchPerSide < 2.2 ? 0.2 : pitchPerSide < 2.9 ? 0.25 : 0.35;
    const maxSafeStationLen = Math.max(0.75, Math.min(2.0, pitchPerSide - stationClearance * 2 - 0.15));
    const beltLen = Number(
      Math.max(requestedBeltLen, perSideCount * (maxSafeStationLen + stationClearance * 2 + 0.15)).toFixed(2)
    );
    const convCenterX = Number((convStartX + beltLen / 2).toFixed(2));
    const convEndX = convStartX + beltLen;
    cartX = Number((convEndX + 2.8).toFixed(2));
    factoryL = Math.max(24, Math.ceil(hasCarts ? cartX + 4.5 : convEndX + 5.5));
    factoryW = 18;

    const beltSpeed = Number(raw.sharedConveyorSpeedMps) > 0 ? Number(raw.sharedConveyorSpeedMps) : 0.18;
    const beltPhysCap = Math.max(
      stations.length,
      1 + Math.floor(Math.max(0, beltLen - prodL) / (prodL + 0.15))
    );

    const sharedConvId = 'conv_main_shared';
    objects.push({
      id: sharedConvId,
      name: `Main Assembly Conveyor (${beltLen}m)`,
      kind: 'conveyor',
      category: 'conveyor_belt',
      templateId: 'tpl_conveyor_belt',
      productionLineId: 'line_ai_main',
      connectedToIds: [],
      geometry: {
        position: { x: convCenterX, y: 0, z: lineZ },
        dimensions: { length: beltLen, width: convWidth, height: 0.85 },
        rotationDeg: 0,
        clearanceM: 0.15,
      },
      operations: {
        processingTimeSec: 0,
        setupTimeSec: 0,
        loadingTimeSec: 0,
        unloadingTimeSec: 0,
        capacity: beltPhysCap,
        availability: 0.996,
        requiredOperators: 0,
        speedMps: beltSpeed,
        productSpacingM: 0.15,
        direction: 1,
      },
      rendering: { color: '#334155', visible: true, locked: false, layer: 'conveyors' },
    });

    const stepX = beltLen / Math.max(1, stations.length);
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const preset = ROLE_PRESETS[st.role] || ROLE_PRESETS.assembly;
      const stageId = `stg_${i + 1}`;
      const objId = `obj_${st.role}_${i + 1}`;
      const isBatchStage = st.batchMode === 'collect_batch' && (st.batchSize ?? 1) > 1;
      const batchSize = isBatchStage ? Math.max(2, Math.round(st.batchSize!)) : 1;

      const stLen = Number(Math.min(preset.length, maxSafeStationLen).toFixed(2));
      const stWid = Number(Math.min(preset.width, 1.1).toFixed(2));
      const sideSign = dualSided ? (i % 2 === 0 ? -1 : 1) : 1; // -1 = North, +1 = South
      const sideName: 'north' | 'south' = sideSign < 0 ? 'north' : 'south';
      const x = Number((convStartX + (i + 0.5) * stepX).toFixed(2));
      const z = Number((lineZ + sideSign * (convWidth / 2 + stWid / 2 + 0.35)).toFixed(2));

      const totalCycle = Math.max(1, Number(st.cycleTimeSec) || 30);
      const loadSec = isBatchStage ? 0 : Number(Math.min(2, totalCycle * 0.1).toFixed(1));
      const unloadSec = isBatchStage ? 0 : Number(Math.min(2, totalCycle * 0.1).toFixed(1));
      const procSec = isBatchStage
        ? Math.max(20, Math.round(batchSize * 4))
        : Number(Math.max(0.5, totalCycle - loadSec - unloadSec).toFixed(2));

      const rel = resolveReliability(raw.breakdownLevel, st.role);
      const avail = st.availability ?? rel.availability;
      const reqWorkers = workerCountsPerStage[i];

      const obj: LayoutObject = {
        id: objId,
        name: st.name,
        kind: preset.kind,
        category: preset.category,
        templateId: preset.templateId,
        productionLineId: 'line_ai_main',
        stageId,
        connectedToIds: [],
        geometry: {
          position: { x, y: 0, z },
          dimensions: { length: stLen, width: stWid, height: preset.height },
          rotationDeg: sideSign < 0 ? 0 : 180,
          clearanceM: stationClearance,
        },
        operations: {
          processingTimeSec: procSec,
          setupTimeSec: 0,
          loadingTimeSec: loadSec,
          unloadingTimeSec: unloadSec,
          capacity: 1,
          availability: avail,
          mtbfSec: rel.mtbfSec,
          mttrSec: rel.mttrSec,
          failureModel: 'weibull',
          weibullShape: 1.5,
          repairModel: 'lognormal',
          mttrStdDevSec: Math.round(rel.mttrSec * 0.35),
          requiredOperators: reqWorkers,
          batchSize,
          batchMode: isBatchStage ? 'collect_batch' : 'single',
          batchTransferTimeSec: isBatchStage ? st.batchTransferTimeSec ?? 60 : 0,
        },
        rendering: {
          color: st.isFinishOnly && preset.finishOnlyColor ? preset.finishOnlyColor : preset.color,
          visible: true,
          locked: false,
          layer: 'equipment',
        },
      };
      objects.push(obj);

      stageList.push({
        id: stageId,
        code: `OP-${(i + 1) * 10}`,
        name: st.name,
        description: `${st.name} (${reqWorkers} op · ${totalCycle}s cycle · ${Math.round(x - convStartX)}m on ${beltLen}m belt)`,
        processingTimeSec: procSec,
        setupTimeSec: 0,
        loadingTimeSec: loadSec,
        unloadingTimeSec: unloadSec,
        requiredWorkers: reqWorkers,
        requiredMachines: 1,
        inputQty: 1,
        outputQty: 1,
        scrapRate: st.scrapRate ?? (isBatchStage ? 0 : distributedScrapPerStage),
        reworkProbability: st.reworkProbability ?? (st.role === 'inspection' ? 0.01 : 0),
        defectModel: 'unit',
        bufferCapacity: isBatchStage ? (includeSecondModel ? batchSize * 2 : batchSize) : 5,
        predecessorIds: [],
        successorIds: [],
        assignedObjectIds: [objId],
        conveyorObjectId: sharedConvId,
        batchSize,
        batchMode: isBatchStage ? 'collect_batch' : 'single',
        batchTransferTimeSec: isBatchStage ? st.batchTransferTimeSec ?? 60 : 0,
      });

      // Place reqWorkers ergonomically on the outer side of the station
      const basePlacement = computeStationSidePlacement(obj, sideName, {
        lengthM: factoryL,
        widthM: factoryW,
      });
      for (let wi = 0; wi < reqWorkers; wi++) {
        const wIdx = workers.length + 1;
        const xSpread = reqWorkers > 1 ? (wi - (reqWorkers - 1) / 2) * 0.55 : 0;
        workers.push({
          id: `wrk_${wIdx}`,
          label: `W-${String(wIdx).padStart(2, '0')}`,
          name: reqWorkers > 1 ? `Op ${st.name} #${wi + 1}` : `Op ${st.name}`,
          position: {
            x: Number(Math.max(1, Math.min(factoryL - 1, basePlacement.position.x + xSpread)).toFixed(2)),
            y: 0,
            z: basePlacement.position.z,
          },
          rotation: basePlacement.rotationDeg,
          rotationDeg: basePlacement.rotationDeg,
          placementSide: sideName,
          assignedStageIds: [stageId],
          assignedStationId: objId,
          assignedTo: objId,
          skillCategory: preset.skillCategory,
          skillLevel: 4,
          efficiencyFactor: 1.0,
          walkingSpeedMps: 1.25,
          shiftId: 'shift_main',
          color: st.role === 'inspection' ? '#7C3AED' : '#1D4ED8',
        });
      }
    }

    // Wire sequential predecessors/successors and object connectedToIds
    for (let i = 0; i < stageList.length - 1; i++) {
      stageList[i].successorIds = [stageList[i + 1].id];
      stageList[i + 1].predecessorIds = [stageList[i].id];
      const fromObj = objects.find((o) => o.id === stageList[i].assignedObjectIds[0]);
      const toObj = objects.find((o) => o.id === stageList[i + 1].assignedObjectIds[0]);
      if (fromObj && toObj) fromObj.connectedToIds = [toObj.id];
    }
  } else {
    // === POINT-TO-POINT SEPARATE INTER-MACHINE CONVEYOR MODE ===
    const stationPositionsX: number[] = [];
    let cursorX = 5.5;
    for (let i = 0; i < stations.length; i++) {
      const preset = ROLE_PRESETS[stations[i].role] || ROLE_PRESETS.assembly;
      if (i === 0) {
        cursorX = Math.max(5.5, 4.0 + preset.length / 2);
      } else {
        const prev = stations[i - 1];
        const prevPreset = ROLE_PRESETS[prev.role] || ROLE_PRESETS.assembly;
        const convLen = Math.max(0, Number(prev.conveyorAfterLengthM) || 0);
        if (convLen > 0) {
          cursorX += prevPreset.length / 2 + 0.15 + convLen + 0.15 + preset.length / 2;
        } else {
          cursorX += prevPreset.length / 2 + 1.4 + preset.length / 2;
        }
      }
      stationPositionsX.push(Number(cursorX.toFixed(2)));
    }

    const lastIdx = stations.length - 1;
    const lastPreset = ROLE_PRESETS[stations[lastIdx].role] || ROLE_PRESETS.assembly;
    const lastRightEdge = stationPositionsX[lastIdx] + lastPreset.length / 2;
    cartX = Number((lastRightEdge + 2.6).toFixed(2));
    factoryL = Math.max(24, Math.ceil(hasCarts ? cartX + 4.5 : lastRightEdge + 5.0));
    factoryW = 16;

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const preset = ROLE_PRESETS[st.role] || ROLE_PRESETS.assembly;
      const x = stationPositionsX[i];
      const stageId = `stg_${i + 1}`;
      const objId = `obj_${st.role}_${i + 1}`;
      const isBatchStage = st.batchMode === 'collect_batch' && (st.batchSize ?? 1) > 1;
      const batchSize = isBatchStage ? Math.max(2, Math.round(st.batchSize!)) : 1;
      const reqWorkers = workerCountsPerStage[i];

      const totalCycle = Math.max(1, Number(st.cycleTimeSec) || 30);
      let loadSec = st.loadTimeSec;
      let unloadSec = st.unloadTimeSec;
      let procSec = totalCycle;
      if (isBatchStage) {
        loadSec = 0;
        unloadSec = 0;
        procSec = Math.max(20, Math.round(batchSize * 4));
      } else {
        if (loadSec === undefined) loadSec = st.isFinishOnly ? 1.5 : st.addsRawMaterial ? 4.0 : 2.0;
        if (unloadSec === undefined) unloadSec = st.isFinishOnly ? 1.5 : 2.0;
        if (loadSec + unloadSec >= totalCycle * 0.7) {
          loadSec = Number((totalCycle * 0.1).toFixed(1));
          unloadSec = Number((totalCycle * 0.1).toFixed(1));
        }
        procSec = Number(Math.max(0.5, totalCycle - loadSec - unloadSec).toFixed(2));
      }

      const rel = resolveReliability(raw.breakdownLevel, st.role);
      const avail = st.availability ?? rel.availability;

      let bufferCap = 5;
      if (isBatchStage) {
        bufferCap = includeSecondModel ? batchSize * 2 : batchSize;
      } else if (i > 0 && (stations[i - 1].conveyorAfterLengthM ?? 0) > 0) {
        const inLen = stations[i - 1].conveyorAfterLengthM!;
        bufferCap = Math.max(2, 1 + Math.floor(Math.max(0, inLen - prodL) / (prodL + 0.15)));
      } else if (i === 0) {
        bufferCap = 6;
      }

      const scrapRate =
        st.scrapRate !== undefined
          ? Math.max(0, Math.min(0.2, st.scrapRate))
          : isBatchStage
          ? 0
          : distributedScrapPerStage;

      const reworkProb =
        st.reworkProbability !== undefined
          ? st.reworkProbability
          : st.role === 'welder' || st.role === 'finishing'
          ? 0.002
          : 0;

      const obj: LayoutObject = {
        id: objId,
        name: st.name,
        kind: preset.kind,
        category: preset.category,
        templateId: preset.templateId,
        productionLineId: 'line_ai_main',
        stageId,
        connectedToIds: [],
        geometry: {
          position: { x, y: 0, z: lineZ },
          dimensions: { length: preset.length, width: preset.width, height: preset.height },
          rotationDeg: 0,
          clearanceM: 0.45,
        },
        operations: {
          processingTimeSec: procSec,
          setupTimeSec: 0,
          loadingTimeSec: loadSec,
          unloadingTimeSec: unloadSec,
          capacity: 1,
          availability: avail,
          mtbfSec: rel.mtbfSec,
          mttrSec: rel.mttrSec,
          failureModel: 'weibull',
          weibullShape: 1.5,
          repairModel: 'lognormal',
          mttrStdDevSec: Math.round(rel.mttrSec * 0.35),
          requiredOperators: reqWorkers,
          batchSize,
          batchMode: isBatchStage ? 'collect_batch' : 'single',
          batchTransferTimeSec: isBatchStage ? st.batchTransferTimeSec ?? 60 : 0,
        },
        rendering: {
          color: st.isFinishOnly && preset.finishOnlyColor ? preset.finishOnlyColor : preset.color,
          visible: true,
          locked: false,
          layer: 'equipment',
        },
      };
      objects.push(obj);

      stageList.push({
        id: stageId,
        code: `OP-${(i + 1) * 10}`,
        name: st.name,
        description: `${st.name} (${isBatchStage ? `Batch ${batchSize}` : `${totalCycle}s cycle`})`,
        processingTimeSec: procSec,
        setupTimeSec: 0,
        loadingTimeSec: loadSec,
        unloadingTimeSec: unloadSec,
        requiredWorkers: reqWorkers,
        requiredMachines: 1,
        inputQty: 1,
        outputQty: 1,
        scrapRate,
        reworkProbability: reworkProb,
        defectModel: 'unit',
        bufferCapacity: bufferCap,
        predecessorIds: [],
        successorIds: [],
        assignedObjectIds: [objId],
        batchSize,
        batchMode: isBatchStage ? 'collect_batch' : 'single',
        batchTransferTimeSec: isBatchStage ? st.batchTransferTimeSec ?? 60 : 0,
      });

      const placement = computeStationSidePlacement(obj, 'south', {
        lengthM: factoryL,
        widthM: factoryW,
      });
      for (let wi = 0; wi < reqWorkers; wi++) {
        const wIdx = workers.length + 1;
        const xSpread = reqWorkers > 1 ? (wi - (reqWorkers - 1) / 2) * 0.6 : 0;
        workers.push({
          id: `wrk_${wIdx}`,
          label: `W-${String(wIdx).padStart(2, '0')}`,
          name: reqWorkers > 1 ? `Op ${st.name} #${wi + 1}` : `Op ${st.name}`,
          position: { x: Number((placement.position.x + xSpread).toFixed(2)), y: 0, z: placement.position.z },
          rotation: placement.rotationDeg,
          rotationDeg: placement.rotationDeg,
          placementSide: 'south',
          assignedStageIds: [stageId],
          assignedStationId: objId,
          assignedTo: objId,
          skillCategory: preset.skillCategory,
          skillLevel: 4,
          efficiencyFactor: 1.0,
          walkingSpeedMps: 1.25,
          shiftId: 'shift_main',
          color: '#1D4ED8',
        });
      }

      if (st.addsRawMaterial) {
        const nextStep = i < stations.length - 1 ? stationPositionsX[i + 1] - x : 5.0;
        const prevStep = i > 0 ? x - stationPositionsX[i - 1] : 5.0;
        const rackLen = Math.min(1.8, Math.max(1.0, Math.min(nextStep, prevStep) - 1.2));
        objects.push({
          id: `rack_${stageId}`,
          name: `Material Rack (OP-${(i + 1) * 10})`,
          kind: 'storage',
          category: 'storage_rack',
          templateId: 'tpl_storage_rack',
          connectedToIds: [],
          geometry: {
            position: { x, y: 0, z: 4.8 },
            dimensions: { length: Number(rackLen.toFixed(2)), width: 1.0, height: 2.0 },
            rotationDeg: 0,
            clearanceM: 0.3,
          },
          operations: {
            processingTimeSec: 0,
            setupTimeSec: 0,
            loadingTimeSec: 0,
            unloadingTimeSec: 0,
            capacity: 250,
            availability: 1,
            requiredOperators: 0,
          },
          rendering: { color: '#475569', visible: true, locked: false, layer: 'storage' },
        });
      }
    }

    for (let i = 0; i < stations.length - 1; i++) {
      const cur = stations[i];
      const fromObj = objects.find((o) => o.id === stageList[i].assignedObjectIds[0])!;
      const toObj = objects.find((o) => o.id === stageList[i + 1].assignedObjectIds[0])!;
      const convLen = Math.max(0, Number(cur.conveyorAfterLengthM) || 0);

      if (convLen > 0) {
        const safeConvLen = Math.max(convLen, Number((prodL + 0.35).toFixed(2)));
        const safeConvWidth = Math.max(0.75, Number((prodW + 0.25).toFixed(2)));
        const convId = `conv_${i + 1}_${i + 2}`;
        const fromRight = fromObj.geometry.position.x + fromObj.geometry.dimensions.length / 2;
        const toLeft = toObj.geometry.position.x - toObj.geometry.dimensions.length / 2;
        const convCenterX = Number(((fromRight + toLeft) / 2).toFixed(2));
        const physCap = Math.max(2, 1 + Math.floor(Math.max(0, safeConvLen - prodL) / (prodL + 0.15)));

        objects.push({
          id: convId,
          name: `Sensor Conveyor ${convLen}m (OP-${(i + 1) * 10} → OP-${(i + 2) * 10})`,
          kind: 'conveyor',
          category: 'conveyor_belt',
          templateId: 'tpl_conveyor_belt',
          productionLineId: 'line_ai_main',
          connectedToIds: [toObj.id],
          geometry: {
            position: { x: convCenterX, y: 0, z: lineZ },
            dimensions: { length: safeConvLen, width: safeConvWidth, height: 0.85 },
            rotationDeg: 0,
            clearanceM: 0.2,
          },
          operations: {
            processingTimeSec: 0,
            setupTimeSec: 0,
            loadingTimeSec: 0,
            unloadingTimeSec: 0,
            capacity: physCap,
            availability: 0.996,
            requiredOperators: 0,
            speedMps: Number(cur.conveyorSpeedMps) > 0 ? Number(cur.conveyorSpeedMps) : 0.25,
            productSpacingM: 0.15,
            direction: 1,
          },
          rendering: { color: '#334155', visible: true, locked: false, layer: 'conveyors' },
        });
        stageList[i].conveyorObjectId = convId;
        fromObj.connectedToIds = [convId];
      } else {
        fromObj.connectedToIds = [toObj.id];
      }

      stageList[i].successorIds = [stageList[i + 1].id];
      stageList[i + 1].predecessorIds = [stageList[i].id];
    }
  }

  if (hasCarts) {
    const cap = Math.round(raw.dispatchCartCapacity!);
    for (let c = 1; c <= 2; c++) {
      objects.push({
        id: `veh_cart_${c}`,
        name: `Transfer Cart #${c} (${cap} units)`,
        kind: 'vehicle',
        category: 'agv_cart',
        templateId: 'tpl_agv_cart',
        connectedToIds: [],
        geometry: {
          position: { x: cartX, y: 0, z: c === 1 ? lineZ - 2.0 : lineZ + 2.0 },
          dimensions: { length: 1.8, width: 1.1, height: 1.4 },
          rotationDeg: 0,
          clearanceM: 0.4,
        },
        operations: {
          processingTimeSec: 0,
          setupTimeSec: 0,
          loadingTimeSec: 0,
          unloadingTimeSec: 0,
          capacity: cap,
          availability: 0.98,
          requiredOperators: 0,
        },
        rendering: { color: '#F59E0B', visible: true, locked: false, layer: 'vehicles' },
      });
    }
  }

  // Honor explicit totalWorkers when fewer operators than stations (e.g., "10 stations, 2 operators"):
  // partition all stages across the exact requested worker count so every stage is staffed without inflating headcount.
  if (
    raw.totalWorkers !== undefined &&
    Number.isFinite(raw.totalWorkers) &&
    raw.totalWorkers >= 1 &&
    Math.round(raw.totalWorkers) < stageList.length &&
    workers.length > Math.round(raw.totalWorkers)
  ) {
    const exactCount = Math.max(1, Math.round(raw.totalWorkers));
    const roamingWorkers: WorkerDefinition[] = [];
    for (let wi = 0; wi < exactCount; wi++) {
      const assignedIds: string[] = [];
      for (let si = 0; si < stageList.length; si++) {
        if (Math.floor((si * exactCount) / stageList.length) === wi) {
          assignedIds.push(stageList[si].id);
        }
      }
      if (assignedIds.length === 0) assignedIds.push(stageList[wi % stageList.length].id);
      const anchorStage = stageList.find((s) => s.id === assignedIds[0]) || stageList[0];
      const anchorObj = objects.find((o) => anchorStage.assignedObjectIds.includes(o.id)) || objects[0];
      const placement = anchorObj
        ? computeStationSidePlacement(anchorObj, wi % 2 === 0 ? 'south' : 'north', {
            lengthM: factoryL,
            widthM: factoryW,
          })
        : { position: { x: 6 + wi * 3, z: lineZ + 1.8 }, rotationDeg: 180 };
      roamingWorkers.push({
        id: `wrk_${wi + 1}`,
        label: `W-${String(wi + 1).padStart(2, '0')}`,
        name: `Multi-Stage Operator #${wi + 1} (${assignedIds.length} stages)`,
        position: {
          x: Number(Math.max(1, Math.min(factoryL - 1, placement.position.x)).toFixed(2)),
          y: 0,
          z: Number(Math.max(1, Math.min(factoryW - 1, placement.position.z)).toFixed(2)),
        },
        rotation: placement.rotationDeg,
        rotationDeg: placement.rotationDeg,
        placementSide: wi % 2 === 0 ? 'south' : 'north',
        assignedStageIds: assignedIds,
        assignedStationId: anchorObj?.id,
        assignedTo: anchorObj?.id,
        skillCategory: 'Multi-Skilled Operator',
        skillLevel: 4,
        efficiencyFactor: 1.0,
        walkingSpeedMps: 1.25,
        shiftId: 'shift_main',
        color: '#1D4ED8',
      });
    }
    workers.length = 0;
    workers.push(...roamingWorkers);
  }

  const routeStageIds = stageList.map((s) => s.id);
  const targetUnits = Math.max(10, Math.round(Number(raw.targetDailyUnits) || 500));
  const releaseTargetWithScrap = Math.ceil(targetUnits * (1 + totalLineScrap + 0.03));

  const products: ProductDefinition[] = [
    {
      id: 'prod_model_a',
      code: raw.productCode || 'SKU-A',
      name: includeSecondModel ? `${raw.productName} (Model A)` : raw.productName,
      category: raw.industryType || 'Manufacturing',
      dimensions: { length: prodL, width: prodW, height: prodH },
      weightKg: prodWeight,
      color: '#94A3B8',
      targetQuantity: includeSecondModel ? Math.round(targetUnits / 2) : releaseTargetWithScrap,
      routeStageIds,
      modelShape: 'chassis',
      routingMode: 'auto',
      entryStageIds: [routeStageIds[0]],
      priority: 1,
      mixWeight: 1,
      cycleTimeMultiplier: 1,
    },
  ];

  const routes = [
    {
      id: 'route_model_a',
      name: 'Main Production Route (Model A)',
      productId: 'prod_model_a',
      stageIds: routeStageIds,
    },
  ];

  const changeoverMatrix: ChangeoverMatrixEntry[] = [];
  if (includeSecondModel) {
    products.push({
      id: 'prod_model_b',
      code: `${raw.productCode || 'SKU'}-B`,
      name: raw.secondModelName?.trim() || `${raw.productName} (Model B)`,
      category: raw.industryType || 'Manufacturing',
      dimensions: { length: prodL, width: prodW, height: prodH },
      weightKg: prodWeight,
      color: '#38BDF8',
      targetQuantity: Math.max(10, releaseTargetWithScrap - Math.round(targetUnits / 2)),
      routeStageIds,
      modelShape: 'chassis',
      routingMode: 'auto',
      entryStageIds: [routeStageIds[0]],
      priority: 2,
      mixWeight: 1,
      cycleTimeMultiplier: 1,
    });
    routes.push({
      id: 'route_model_b',
      name: 'Main Production Route (Model B)',
      productId: 'prod_model_b',
      stageIds: routeStageIds,
    });

    const totalCoSec = Math.max(0, Math.round((raw.totalModelChangeoverMin ?? 0) * 60));
    const targetRoles = new Set<AiStationRole>(
      raw.changeoverTargetRoles && raw.changeoverTargetRoles.length > 0
        ? raw.changeoverTargetRoles
        : ['welder', 'cnc', 'press']
    );
    const affectedIndices = stations
      .map((s, idx) => ({ s, idx }))
      .filter(({ s }) => targetRoles.has(s.role) || (s.changeoverSec ?? 0) > 0);
    const recipients =
      affectedIndices.length > 0
        ? affectedIndices
        : stations
            .map((s, idx) => ({ s, idx }))
            .filter(({ s }) => s.role !== 'cart_loading');

    const perStationCoSec =
      recipients.length > 0 ? Math.round(totalCoSec / recipients.length) : 0;

    for (const { s, idx } of recipients) {
      const sec = s.changeoverSec && s.changeoverSec > 0 ? Math.round(s.changeoverSec) : perStationCoSec;
      if (sec <= 0) continue;
      changeoverMatrix.push(
        {
          stageId: stageList[idx].id,
          fromProductId: 'prod_model_a',
          toProductId: 'prod_model_b',
          changeoverTimeSec: sec,
        },
        {
          stageId: stageList[idx].id,
          fromProductId: 'prod_model_b',
          toProductId: 'prod_model_a',
          changeoverTimeSec: sec,
        }
      );
    }
  }

  const mfgCycles = stations
    .filter((s) => s.role !== 'cart_loading' && s.batchMode !== 'collect_batch')
    .map((s) => Math.max(1, Number(s.cycleTimeSec) || 30));
  const arrivalIntervalSec = mfgCycles.length > 0 ? Math.min(...mfgCycles) : 30;

  const firstObj = objects.find((o) => o.id === stageList[0].assignedObjectIds[0])!;
  const lastObj = objects.find((o) => o.id === stageList[stageList.length - 1].assignedObjectIds[0])!;

  const rawProject: ProjectData = {
    schemaVersion: '2.0',
    id: `proj_ai_${Date.now()}`,
    name: raw.projectName || 'AI Generated Production Line',
    factoryName: raw.factoryName || 'Main Production Hall',
    industryType: raw.industryType || 'Discrete Manufacturing',
    description: raw.description || 'Generated by MK LineSim AI Line Architect.',
    createdAt: now,
    updatedAt: now,
    factory: {
      name: raw.factoryName || 'Main Production Hall',
      lengthM: factoryL,
      widthM: factoryW,
      heightM: factoryH,
      unit: 'm',
      gridSizeM: 0.5,
      snapToGrid: true,
      columns: [],
      openings: [
        {
          id: 'op_in',
          label: 'Raw Material Receiving',
          type: 'loading_bay',
          wall: 'west',
          offsetM: 5,
          widthM: 4,
          heightM: 4,
          sillHeightM: 0,
        },
        {
          id: 'op_out',
          label: 'Finished Goods Dispatch',
          type: 'loading_bay',
          wall: 'east',
          offsetM: 5,
          widthM: 4,
          heightM: 4,
          sillHeightM: 0,
        },
      ],
      zones: [
        {
          id: 'z_raw',
          name: 'Raw Material Storage',
          type: 'raw_storage',
          position: { x: 2.3, y: 0, z: 3.0 },
          dimensions: { length: 3.6, width: 4.0 },
          rotationDeg: 0,
          color: '#64748B',
          locked: false,
          visible: true,
        },
        {
          id: 'z_aisle',
          name: 'Material Supply Aisle',
          type: 'forklift_aisle',
          position: { x: Number((factoryL / 2).toFixed(1)), y: 0, z: 2.0 },
          dimensions: { length: Math.max(12, factoryL - 10), width: 2.2 },
          rotationDeg: 0,
          color: '#F59E0B',
          locked: false,
          visible: true,
        },
        ...(hasCarts
          ? [
              {
                id: 'z_disp',
                name: 'Cart Staging & Dispatch',
                type: 'dispatch' as const,
                position: { x: cartX, y: 0, z: lineZ },
                dimensions: { length: 4.8, width: 7.8 },
                rotationDeg: 0,
                color: '#0EA5E9',
                locked: false,
                visible: true,
              },
            ]
          : []),
      ],
    },
    productionLines: [
      {
        id: 'line_ai_main',
        name: raw.projectName || 'AI Main Line',
        type: 'straight',
        totalLengthM: isSharedBelt
          ? Math.max(8, Math.round(Number(raw.sharedConveyorLengthM) || lastObj.geometry.position.x - firstObj.geometry.position.x + 2))
          : Math.max(8, Math.round(lastObj.geometry.position.x - firstObj.geometry.position.x + 2)),
        totalWidthM: 4,
        conveyorHeightM: 0.85,
        conveyorSpeedMps: isSharedBelt ? raw.sharedConveyorSpeedMps || 0.18 : 0.25,
        direction: 'forward',
        targetCapacityPerShift: targetUnits,
        workstationCount: stageList.length,
        workerCount: workers.length,
        inputPoint: {
          x: Number((firstObj.geometry.position.x - firstObj.geometry.dimensions.length / 2).toFixed(2)),
          y: 0.85,
          z: lineZ,
        },
        outputPoint: {
          x: Number((lastObj.geometry.position.x + lastObj.geometry.dimensions.length / 2).toFixed(2)),
          y: 0.85,
          z: lineZ,
        },
        productId: 'prod_model_a',
      },
    ],
    layoutObjects: objects,
    products,
    stages: stageList,
    routes,
    workers,
    simulationConfig: {
      durationSec,
      warmupSec: Math.min(1800, Math.round(durationSec * 0.08)),
      arrivalIntervalSec,
      arrivalDistribution: 'fixed',
      processingTimeDistribution: (raw.processingCv ?? 0) > 0 ? 'lognormal' : 'fixed',
      processingTimeCv: Math.max(0, Math.min(0.4, Number(raw.processingCv) || 0)),
      maintenanceCrewSize: Math.max(1, Math.ceil(stageList.length / 15)),
      changeoverMatrix,
      defaultChangeoverSec: 0,
      maxPlannedUnits: 0,
      speedMultiplier: 30,
      enableBreakdowns: Boolean(raw.enableBreakdowns && raw.breakdownLevel !== 'none'),
      randomSeed: 2828,
      shifts: [
        {
          id: 'shift_main',
          name: `Shift (${shiftHours}h)`,
          startSec: 0,
          durationSec,
          breaks,
        },
      ],
      maintenanceWindows: [],
      dispatchingRule: 'fixed_sequence',
      productSequence: includeSecondModel ? ['prod_model_a', 'prod_model_b'] : ['prod_model_a'],
    },
    economics: {
      currency: 'EGP',
      sellingPricePerUnit: 420,
      rawMaterialCostPerUnit: 240,
      scrapCostPerUnit: 35,
      reworkCostPerCycle: 25,
      workerHourlyWage: 70,
      machineHourlyOperatingCost: 110,
      fixedOverheadPerShift: Math.round(550 * shiftHours),
      shiftsPerDay: 1,
      workingDaysPerYear: 300,
      annualDiscountRatePct: 18,
    },
    scenarios: [],
  };

  return migrateProjectSchema(rawProject);
}
