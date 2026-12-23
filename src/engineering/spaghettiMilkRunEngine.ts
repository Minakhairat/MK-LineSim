import { LayoutObject, ProjectData, SimulationResult } from '../types/project';

export type SpaghettiRoutingMetric = 'manhattan' | 'euclidean';
export type MilkRunDeliveryMode = 'milk_run_loop' | 'point_to_point';

export interface SpaghettiMilkRunOptions {
  mode?: MilkRunDeliveryMode;
  routing?: SpaghettiRoutingMetric;
  /** Units supplied per Milk-Run cart/tote cycle (e.g. 20 kits/trip) */
  unitsPerTrip?: number;
  /** Human walking stride length in meters (default 0.72 m/step) */
  stepLengthM?: number;
  /** Milk-Man loaded trolley walking speed in m/s (default 1.20 m/s) */
  walkingSpeedMps?: number;
  /** Bin-swap / Kanban pick-and-drop time per stage stop in seconds (default 12s) */
  handlingTimePerStopSec?: number;
  /** Optional explicit stage IDs fed by Milk-Man; omitted = smart auto-detection */
  includedStageIds?: string[];
}

export interface Point2D {
  x: number;
  z: number;
}

export interface SpaghettiPathSegment {
  id: string;
  kind: 'milk_run_loop' | 'point_to_point' | 'product_flow' | 'return_to_supermarket';
  fromLabel: string;
  toLabel: string;
  stageId?: string;
  stopOrder?: number;
  points: Point2D[];
  distanceM: number;
  steps: number;
  tripsPerShift: number;
  totalMetersShift: number;
  color: string;
}

export interface MilkRunStopReport {
  stageId: string;
  stageCode: string;
  stageName: string;
  stopOrder: number;
  included: boolean;
  autoReasonAr: string;
  autoReasonEn: string;
  stationPos: Point2D;
  sourcePos: Point2D;
  rackName?: string;
  distFromSupermarketM: number;
  roundTripDistM: number;
  legDistInLoopM: number;
  stepsPerTripLoop: number;
  stepsPerTripP2P: number;
  tripsPerShift: number;
  metersPerShiftActive: number;
  stepsPerShiftActive: number;
  workloadSharePct: number;
}

export interface SpaghettiMilkRunReport {
  mode: MilkRunDeliveryMode;
  routing: SpaghettiRoutingMetric;
  supermarketPos: Point2D;
  supermarketLabel: string;
  unitsPerShiftBasis: number;
  unitsPerTrip: number;
  stepLengthM: number;
  walkingSpeedMps: number;
  handlingTimePerStopSec: number;
  shiftDurationMin: number;
  activeStopCount: number;
  totalStageCount: number;

  // Consolidated Milk-Run Loop KPIs
  milkRunLoopDistM: number;
  milkRunStepsPerLoop: number;
  tripsPerShift: number;
  milkRunTotalDistShiftM: number;
  milkRunTotalDistShiftKm: number;
  milkRunTotalStepsShift: number;
  milkRunAnnualKm: number;
  milkRunWalkTimeMinShift: number;
  milkRunHandlingTimeMinShift: number;
  milkRunTotalWorkMinShift: number;
  milkManUtilizationPct: number;
  recommendedMilkMenCount: number;

  // Point-to-Point (unconsolidated Supermarket <-> each Machine) Comparison KPIs
  pointToPointCycleDistM: number;
  pointToPointTotalDistShiftM: number;
  pointToPointTotalDistShiftKm: number;
  pointToPointTotalStepsShift: number;
  pointToPointWalkTimeMinShift: number;

  // Active Mode Totals & Savings
  activeTotalDistShiftM: number;
  activeTotalStepsShift: number;
  distanceSavedByMilkRunM: number;
  distanceSavedPct: number;
  stepsSavedPerShift: number;

  // Product Material Flow Spaghetti Length
  productFlowDistM: number;
  farthestStageName: string;
  farthestStageDistM: number;

  stops: MilkRunStopReport[];
  milkRunSegments: SpaghettiPathSegment[];
  pointToPointSegments: SpaghettiPathSegment[];
  productFlowSegments: SpaghettiPathSegment[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeDistanceAndPath(
  a: Point2D,
  b: Point2D,
  routing: SpaghettiRoutingMetric,
  bendHorizontalFirst = true
): { distanceM: number; points: Point2D[] } {
  const dx = Math.abs(b.x - a.x);
  const dz = Math.abs(b.z - a.z);
  if (routing === 'euclidean' || dx < 0.05 || dz < 0.05) {
    return {
      distanceM: round2(Math.hypot(dx, dz)),
      points: [a, b],
    };
  }
  const elbow: Point2D = bendHorizontalFirst ? { x: b.x, z: a.z } : { x: a.x, z: b.z };
  return {
    distanceM: round2(dx + dz),
    points: [a, elbow, b],
  };
}

function findPrimaryStationObject(project: ProjectData, stageIdx: number): LayoutObject | undefined {
  const st = project.stages[stageIdx];
  if (!st) return undefined;
  return (
    project.layoutObjects.find(
      (o) => st.assignedObjectIds.includes(o.id) && (o.kind === 'machine' || o.kind === 'workstation')
    ) || project.layoutObjects.find((o) => st.assignedObjectIds.includes(o.id))
  );
}

/**
 * Determines whether a production stage normally receives external components / sheet metal
 * from the Milk-Man (automatically excludes finish-only welders, batch cart loading, pure inspection).
 */
export function isDefaultMaterialConsumingStage(
  stageName: string,
  batchMode?: string
): { consumes: boolean; reasonAr: string; reasonEn: string } {
  const lower = stageName.toLowerCase();
  if (batchMode === 'collect_batch' || /cart|pallet|dispatch|عربي|ترولي|شحن/i.test(lower)) {
    return {
      consumes: false,
      reasonAr: 'تجميع عربيات/شحن (لا يستهلك خامات)',
      reasonEn: 'Cart/dispatch batching (no raw parts)',
    };
  }
  if (/finish\s*weld|تكميل\s*لحام|بدون\s*صاج|no\s*sheet/i.test(lower)) {
    return {
      consumes: false,
      reasonAr: 'تكميل لحام بدون إضافة صاج جديد',
      reasonEn: 'Finish weld only (no new sheet)',
    };
  }
  if (/صنفر|grind|polish|test|اختبار|qc|inspect|فحص/i.test(lower)) {
    return {
      consumes: false,
      reasonAr: 'فحص/صنفرة (بدون تغذية مكونات)',
      reasonEn: 'Finishing/testing (no part feeding)',
    };
  }
  return {
    consumes: true,
    reasonAr: 'تغذية مكونات/صاج من السوبرماركت',
    reasonEn: 'Component/sheet feeding from Supermarket',
  };
}

/**
 * Finds the best Supermarket / Raw Material Origin on the factory floor.
 */
function resolveSupermarketOrigin(project: ProjectData): { pos: Point2D; label: string } {
  const smZone =
    project.factory.zones.find((z) => /supermarket|سوبرماركت|سوبر\s*ماركت/i.test(z.name)) ||
    project.factory.zones.find((z) => z.type === 'raw_storage' || z.type === 'receiving');
  if (smZone) {
    return {
      pos: { x: round2(smZone.position.x), z: round2(smZone.position.z) },
      label: smZone.name,
    };
  }

  const smRacks = project.layoutObjects.filter(
    (o) => o.kind === 'storage' && /supermarket|sm\b|سوبر/i.test(o.name)
  );
  if (smRacks.length > 0) {
    const avgX = smRacks.reduce((s, r) => s + r.geometry.position.x, 0) / smRacks.length;
    const avgZ = smRacks.reduce((s, r) => s + r.geometry.position.z, 0) / smRacks.length;
    return { pos: { x: round2(avgX), z: round2(avgZ) }, label: 'Raw Material Supermarket' };
  }

  const allRacks = project.layoutObjects.filter((o) => o.kind === 'storage');
  if (allRacks.length > 0) {
    // Pick leftmost / receiving-end rack centroid
    const sorted = [...allRacks].sort((a, b) => a.geometry.position.x - b.geometry.position.x);
    return {
      pos: { x: round2(Math.max(1.5, sorted[0].geometry.position.x - 1.5)), z: round2(sorted[0].geometry.position.z) },
      label: 'Raw Material Staging',
    };
  }

  return {
    pos: { x: 2.0, z: round2(project.factory.widthM / 2) },
    label: 'Receiving / Material Dock',
  };
}

/**
 * Nearest-Neighbor + 2-opt TSP loop optimization for Milk-Man delivery tour starting & ending at origin.
 */
function optimizeMilkRunStopOrder<T extends { pos: Point2D }>(
  origin: Point2D,
  stops: T[],
  routing: SpaghettiRoutingMetric
): T[] {
  if (stops.length <= 2) return [...stops];
  const dist = (a: Point2D, b: Point2D) => computeDistanceAndPath(a, b, routing).distanceM;

  // Greedy nearest-neighbor initial tour
  const remaining = [...stops];
  const tour: T[] = [];
  let cur = origin;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = dist(cur, remaining[i].pos);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0];
    tour.push(chosen);
    cur = chosen.pos;
  }

  // 2-opt local improvement passes
  const tourLength = (arr: T[]) => {
    let total = dist(origin, arr[0].pos);
    for (let i = 0; i < arr.length - 1; i++) total += dist(arr[i].pos, arr[i + 1].pos);
    total += dist(arr[arr.length - 1].pos, origin);
    return total;
  };

  for (let pass = 0; pass < 8; pass++) {
    let improved = false;
    let bestLen = tourLength(tour);
    for (let i = 0; i < tour.length - 1; i++) {
      for (let j = i + 1; j < tour.length; j++) {
        const candidate = [
          ...tour.slice(0, i),
          ...tour.slice(i, j + 1).reverse(),
          ...tour.slice(j + 1),
        ];
        const candLen = tourLength(candidate);
        if (candLen + 0.05 < bestLen) {
          tour.splice(0, tour.length, ...candidate);
          bestLen = candLen;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  return tour;
}

/**
 * Computes a complete Lean Spaghetti Diagram & Milk-Man (Water-Spider) Logistics Study
 * directly from the live 2D/3D coordinates of the factory floor, Supermarket racks, and stages.
 */
export function computeSpaghettiMilkRunAnalysis(
  project: ProjectData,
  simResult?: SimulationResult | null,
  options: SpaghettiMilkRunOptions = {}
): SpaghettiMilkRunReport {
  const mode: MilkRunDeliveryMode = options.mode ?? 'milk_run_loop';
  const routing: SpaghettiRoutingMetric = options.routing ?? 'manhattan';
  const stepLengthM = Math.max(0.4, Math.min(1.1, Number(options.stepLengthM) || 0.72));
  const walkingSpeedMps = Math.max(0.5, Math.min(2.2, Number(options.walkingSpeedMps) || 1.2));
  const handlingTimePerStopSec = Math.max(0, Math.min(120, Number(options.handlingTimePerStopSec ?? 12)));

  const shiftDurationSec = Math.max(600, project.simulationConfig.durationSec || 28800);
  const shiftDurationMin = round2(shiftDurationSec / 60);
  const workingDaysPerYear = project.economics?.workingDaysPerYear || 280;
  const shiftsPerDay = project.economics?.shiftsPerDay || 1;

  const res = simResult ?? project.lastSimulationResult;
  const plannedTarget = project.products.reduce((s, p) => s + (p.targetQuantity || 0), 0);
  const unitsPerShiftBasis = Math.max(
    1,
    Math.round(res?.kpis.goodUnits || plannedTarget || 400)
  );
  const unitsPerTrip = Math.max(1, Math.round(Number(options.unitsPerTrip) || 20));
  const tripsPerShift = Math.max(1, Math.ceil(unitsPerShiftBasis / unitsPerTrip));

  const smOrigin = resolveSupermarketOrigin(project);
  const includedSet = options.includedStageIds ? new Set(options.includedStageIds) : null;

  // Map dedicated Supermarket/Storage racks per stage if they exist
  const racksByStageId = new Map<string, LayoutObject>();
  for (const o of project.layoutObjects) {
    if (o.kind === 'storage' && o.stageId) {
      racksByStageId.set(o.stageId, o);
    }
  }

  // Build candidate stop info for every stage
  const stageEntries = project.stages
    .map((st, idx) => {
      const stObj = findPrimaryStationObject(project, idx);
      if (!stObj) return null;
      const stationPos: Point2D = {
        x: round2(stObj.geometry.position.x),
        z: round2(stObj.geometry.position.z),
      };
      const dedicatedRack = racksByStageId.get(st.id);
      const sourcePos: Point2D = dedicatedRack
        ? { x: round2(dedicatedRack.geometry.position.x), z: round2(dedicatedRack.geometry.position.z) }
        : smOrigin.pos;
      const auto = isDefaultMaterialConsumingStage(st.name, st.batchMode);
      // If a dedicated supermarket rack exists for this stage, default to included unless explicitly excluded
      const defaultIncluded = dedicatedRack ? true : auto.consumes;
      const included = includedSet ? includedSet.has(st.id) : defaultIncluded;
      const distRes = computeDistanceAndPath(sourcePos, stationPos, routing);
      return {
        stage: st,
        stationPos,
        sourcePos,
        rackName: dedicatedRack?.name,
        included,
        autoReasonAr: auto.reasonAr,
        autoReasonEn: auto.reasonEn,
        distFromSupermarketM: distRes.distanceM,
        p2pPathPoints: distRes.points,
        pos: stationPos,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // Optimize Milk-Run loop order among active stops
  const activeEntries = stageEntries.filter((e) => e.included);
  const orderedActive = optimizeMilkRunStopOrder(smOrigin.pos, activeEntries, routing);

  const milkRunSegments: SpaghettiPathSegment[] = [];
  const pointToPointSegments: SpaghettiPathSegment[] = [];
  const legDistByStageId = new Map<string, number>();
  const stopOrderByStageId = new Map<string, number>();

  let milkRunLoopDistM = 0;
  let curPos = smOrigin.pos;
  let curLabel = smOrigin.label;

  orderedActive.forEach((entry, idx) => {
    const order = idx + 1;
    stopOrderByStageId.set(entry.stage.id, order);
    const seg = computeDistanceAndPath(curPos, entry.stationPos, routing, idx % 2 === 0);
    milkRunLoopDistM += seg.distanceM;
    legDistByStageId.set(entry.stage.id, seg.distanceM);

    milkRunSegments.push({
      id: `mr_seg_${order}`,
      kind: 'milk_run_loop',
      fromLabel: curLabel,
      toLabel: entry.stage.name,
      stageId: entry.stage.id,
      stopOrder: order,
      points: seg.points,
      distanceM: seg.distanceM,
      steps: Math.round(seg.distanceM / stepLengthM),
      tripsPerShift,
      totalMetersShift: round2(seg.distanceM * tripsPerShift),
      color: '#F59E0B',
    });

    curPos = entry.stationPos;
    curLabel = entry.stage.name;
  });

  // Closing return leg back to Supermarket
  if (orderedActive.length > 0) {
    const ret = computeDistanceAndPath(curPos, smOrigin.pos, routing, false);
    milkRunLoopDistM += ret.distanceM;
    milkRunSegments.push({
      id: 'mr_seg_return',
      kind: 'return_to_supermarket',
      fromLabel: curLabel,
      toLabel: smOrigin.label,
      points: ret.points,
      distanceM: ret.distanceM,
      steps: Math.round(ret.distanceM / stepLengthM),
      tripsPerShift,
      totalMetersShift: round2(ret.distanceM * tripsPerShift),
      color: '#EF4444',
    });
  }
  milkRunLoopDistM = round2(milkRunLoopDistM);

  // Point-to-Point segments (each rack/supermarket directly to its stage and back)
  let pointToPointCycleDistM = 0;
  activeEntries.forEach((entry, idx) => {
    const rtDist = round2(entry.distFromSupermarketM * 2);
    pointToPointCycleDistM += rtDist;
    pointToPointSegments.push({
      id: `p2p_seg_${entry.stage.id}`,
      kind: 'point_to_point',
      fromLabel: entry.rackName || smOrigin.label,
      toLabel: entry.stage.name,
      stageId: entry.stage.id,
      stopOrder: idx + 1,
      points: entry.p2pPathPoints,
      distanceM: rtDist,
      steps: Math.round(rtDist / stepLengthM),
      tripsPerShift,
      totalMetersShift: round2(rtDist * tripsPerShift),
      color: '#0EA5E9',
    });
  });
  pointToPointCycleDistM = round2(pointToPointCycleDistM);

  // Product Material Flow Spaghetti Segments (Stage 1 -> Stage 2 -> ... -> Last Stage)
  const productFlowSegments: SpaghettiPathSegment[] = [];
  let productFlowDistM = 0;
  for (let i = 0; i < stageEntries.length - 1; i++) {
    const a = stageEntries[i];
    const b = stageEntries[i + 1];
    const seg = computeDistanceAndPath(a.stationPos, b.stationPos, routing);
    productFlowDistM += seg.distanceM;
    productFlowSegments.push({
      id: `pf_seg_${i}`,
      kind: 'product_flow',
      fromLabel: a.stage.name,
      toLabel: b.stage.name,
      points: seg.points,
      distanceM: seg.distanceM,
      steps: Math.round(seg.distanceM / stepLengthM),
      tripsPerShift: unitsPerShiftBasis,
      totalMetersShift: round2(seg.distanceM * unitsPerShiftBasis),
      color: '#6366F1',
    });
  }
  productFlowDistM = round2(productFlowDistM);

  // Totals & Milk-Man Workload Calculations
  const milkRunStepsPerLoop = Math.round(milkRunLoopDistM / stepLengthM);
  const milkRunTotalDistShiftM = round2(milkRunLoopDistM * tripsPerShift);
  const milkRunTotalDistShiftKm = round2(milkRunTotalDistShiftM / 1000);
  const milkRunTotalStepsShift = Math.round(milkRunTotalDistShiftM / stepLengthM);
  const milkRunAnnualKm = round2(milkRunTotalDistShiftKm * shiftsPerDay * workingDaysPerYear);

  const milkRunWalkTimeMinShift = round2(milkRunTotalDistShiftM / walkingSpeedMps / 60);
  // Handling = pick at supermarket (1 stop) + drop at each active stage
  const stopsPerTrip = orderedActive.length > 0 ? orderedActive.length + 1 : 0;
  const milkRunHandlingTimeMinShift = round2((stopsPerTrip * handlingTimePerStopSec * tripsPerShift) / 60);
  const milkRunTotalWorkMinShift = round2(milkRunWalkTimeMinShift + milkRunHandlingTimeMinShift);
  const milkManUtilizationPct = round2(Math.min(250, (milkRunTotalWorkMinShift / shiftDurationMin) * 100));
  const recommendedMilkMenCount = Math.max(1, Math.ceil(milkManUtilizationPct / 82));

  const pointToPointTotalDistShiftM = round2(pointToPointCycleDistM * tripsPerShift);
  const pointToPointTotalDistShiftKm = round2(pointToPointTotalDistShiftM / 1000);
  const pointToPointTotalStepsShift = Math.round(pointToPointTotalDistShiftM / stepLengthM);
  const pointToPointWalkTimeMinShift = round2(pointToPointTotalDistShiftM / walkingSpeedMps / 60);

  const activeTotalDistShiftM =
    mode === 'milk_run_loop' ? milkRunTotalDistShiftM : pointToPointTotalDistShiftM;
  const activeTotalStepsShift =
    mode === 'milk_run_loop' ? milkRunTotalStepsShift : pointToPointTotalStepsShift;

  const distanceSavedByMilkRunM = round2(Math.max(0, pointToPointTotalDistShiftM - milkRunTotalDistShiftM));
  const distanceSavedPct =
    pointToPointTotalDistShiftM > 0.1
      ? round2((distanceSavedByMilkRunM / pointToPointTotalDistShiftM) * 100)
      : 0;
  const stepsSavedPerShift = Math.max(0, pointToPointTotalStepsShift - milkRunTotalStepsShift);

  // Per-stop detailed report
  const stops: MilkRunStopReport[] = stageEntries.map((entry) => {
    const order = stopOrderByStageId.get(entry.stage.id) ?? 0;
    const legLoop = legDistByStageId.get(entry.stage.id) ?? 0;
    const rtDist = round2(entry.distFromSupermarketM * 2);
    const activeTripDist = !entry.included ? 0 : mode === 'milk_run_loop' ? legLoop : rtDist;
    const metersShift = round2(activeTripDist * tripsPerShift);
    const stepsShift = Math.round(metersShift / stepLengthM);
    const sharePct =
      activeTotalDistShiftM > 0.1 ? round2((metersShift / activeTotalDistShiftM) * 100) : 0;

    return {
      stageId: entry.stage.id,
      stageCode: entry.stage.code,
      stageName: entry.stage.name,
      stopOrder: order,
      included: entry.included,
      autoReasonAr: entry.autoReasonAr,
      autoReasonEn: entry.autoReasonEn,
      stationPos: entry.stationPos,
      sourcePos: entry.sourcePos,
      rackName: entry.rackName,
      distFromSupermarketM: entry.distFromSupermarketM,
      roundTripDistM: rtDist,
      legDistInLoopM: legLoop,
      stepsPerTripLoop: Math.round(legLoop / stepLengthM),
      stepsPerTripP2P: Math.round(rtDist / stepLengthM),
      tripsPerShift: entry.included ? tripsPerShift : 0,
      metersPerShiftActive: metersShift,
      stepsPerShiftActive: stepsShift,
      workloadSharePct: sharePct,
    };
  });

  const farthest = [...stops]
    .filter((s) => s.included)
    .sort((a, b) => b.distFromSupermarketM - a.distFromSupermarketM)[0];

  return {
    mode,
    routing,
    supermarketPos: smOrigin.pos,
    supermarketLabel: smOrigin.label,
    unitsPerShiftBasis,
    unitsPerTrip,
    stepLengthM,
    walkingSpeedMps,
    handlingTimePerStopSec,
    shiftDurationMin,
    activeStopCount: activeEntries.length,
    totalStageCount: stageEntries.length,
    milkRunLoopDistM,
    milkRunStepsPerLoop,
    tripsPerShift,
    milkRunTotalDistShiftM,
    milkRunTotalDistShiftKm,
    milkRunTotalStepsShift,
    milkRunAnnualKm,
    milkRunWalkTimeMinShift,
    milkRunHandlingTimeMinShift,
    milkRunTotalWorkMinShift,
    milkManUtilizationPct,
    recommendedMilkMenCount,
    pointToPointCycleDistM,
    pointToPointTotalDistShiftM,
    pointToPointTotalDistShiftKm,
    pointToPointTotalStepsShift,
    pointToPointWalkTimeMinShift,
    activeTotalDistShiftM,
    activeTotalStepsShift,
    distanceSavedByMilkRunM,
    distanceSavedPct,
    stepsSavedPerShift,
    productFlowDistM,
    farthestStageName: farthest?.stageName || '-',
    farthestStageDistM: farthest?.distFromSupermarketM || 0,
    stops,
    milkRunSegments,
    pointToPointSegments,
    productFlowSegments,
  };
}
