import { LayoutObject, ProjectData, SimulationResult, Vec3 } from '../types/project';

export interface FleetLogisticsConfig {
  unitsPerPallet: number;
  pickDropTimeSec: number;
  loadedSpeedMps: number;
  emptySpeedMps: number;
  batteryAvailabilityPct: number;
  targetMaxUtilizationPct: number;
  overrideVehicleCount?: number;
}

export interface VehicleWorkloadRow {
  id: string;
  name: string;
  category: string;
  tripsAssignedPerShift: number;
  totalTravelDistanceM: number;
  busyTimeSec: number;
  utilizationPct: number;
}

export type LogisticsRiskLevel = 'healthy' | 'tight' | 'saturated_starvation_risk';

export interface FleetLogisticsReport {
  config: FleetLogisticsConfig;
  detectedVehiclesCount: number;
  activeVehiclesCount: number;
  usingDefaultVirtualFleet: boolean;
  inboundRouteDistM: number;
  outboundRouteDistM: number;
  weightedRoundTripDistM: number;
  inboundTripsPerShift: number;
  outboundTripsPerShift: number;
  totalTripsPerShift: number;
  tripsPerHour: number;
  avgTripCycleSec: number;
  singleVehicleTripsPerHr: number;
  fleetCapacityTripsPerHr: number;
  fleetUtilizationPct: number;
  requiredVehiclesForTargetUtil: number;
  expectedPickupWaitSec: number;
  riskLevel: LogisticsRiskLevel;
  summaryEn: string;
  summaryAr: string;
  vehicles: VehicleWorkloadRow[];
}

function manhattan2D(a: Vec3, b: Vec3): number {
  return Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
}

function resolveZoneCentroid(
  project: ProjectData,
  zoneTypes: string[],
  fallback: Vec3
): Vec3 {
  const matched = project.factory.zones.filter((z) => z.visible && zoneTypes.includes(z.type));
  if (matched.length > 0) {
    const sx = matched.reduce((s, z) => s + z.position.x, 0) / matched.length;
    const sz = matched.reduce((s, z) => s + z.position.z, 0) / matched.length;
    return { x: sx, y: 0, z: sz };
  }
  return fallback;
}

function resolveStagePosition(project: ProjectData, stageIndex: number, fallback: Vec3): Vec3 {
  const st = project.stages[stageIndex];
  if (!st) return fallback;
  const obj = project.layoutObjects.find((o) => st.assignedObjectIds.includes(o.id));
  if (obj) return obj.geometry.position;
  return fallback;
}

function defaultVehicleSpeed(obj?: LayoutObject): number {
  if (!obj) return 1.5;
  if (obj.category === 'forklift') return 1.8;
  if (obj.category === 'agv_cart') return 1.2;
  if (obj.category === 'pallet_jack') return 0.95;
  return 1.5;
}

export function resolveDefaultFleetConfig(project: ProjectData): FleetLogisticsConfig {
  const lastStage = project.stages[project.stages.length - 1];
  const batchFromStage =
    lastStage && lastStage.batchSize && lastStage.batchSize > 1 ? lastStage.batchSize : 12;
  const vehicles = project.layoutObjects.filter((o) => o.rendering.visible && o.kind === 'vehicle');
  const loadedSpeedMps =
    vehicles.length > 0
      ? vehicles.reduce((s, v) => s + defaultVehicleSpeed(v), 0) / vehicles.length
      : 1.5;

  return {
    unitsPerPallet: Math.max(1, Math.round(batchFromStage)),
    pickDropTimeSec: 35,
    loadedSpeedMps: Number(loadedSpeedMps.toFixed(2)),
    emptySpeedMps: Number((loadedSpeedMps * 1.25).toFixed(2)),
    batteryAvailabilityPct: 88,
    targetMaxUtilizationPct: 80,
  };
}

/**
 * Evaluates dynamic intralogistics (Forklifts / AGVs / Pallet Jacks) using actual factory floor
 * Manhattan aisle distances, simulated shift volume, and Allen-Cunneen G/G/c queueing wait time.
 */
export function computeFleetLogisticsAnalysis(
  project: ProjectData,
  result: SimulationResult,
  override?: Partial<FleetLogisticsConfig>
): FleetLogisticsReport {
  const baseCfg = resolveDefaultFleetConfig(project);
  const cfg: FleetLogisticsConfig = {
    unitsPerPallet: Math.max(1, Math.round(Number(override?.unitsPerPallet ?? baseCfg.unitsPerPallet))),
    pickDropTimeSec: Math.max(5, Number(override?.pickDropTimeSec ?? baseCfg.pickDropTimeSec)),
    loadedSpeedMps: Math.max(0.2, Number(override?.loadedSpeedMps ?? baseCfg.loadedSpeedMps)),
    emptySpeedMps: Math.max(0.2, Number(override?.emptySpeedMps ?? baseCfg.emptySpeedMps)),
    batteryAvailabilityPct: Math.max(
      20,
      Math.min(100, Number(override?.batteryAvailabilityPct ?? baseCfg.batteryAvailabilityPct))
    ),
    targetMaxUtilizationPct: Math.max(
      30,
      Math.min(95, Number(override?.targetMaxUtilizationPct ?? baseCfg.targetMaxUtilizationPct))
    ),
    overrideVehicleCount: override?.overrideVehicleCount,
  };

  const L = Math.max(4, project.factory.lengthM || 30);
  const W = Math.max(4, project.factory.widthM || 20);

  const infeedPos = resolveStagePosition(project, 0, { x: L * 0.2, y: 0, z: W * 0.5 });
  const outfeedPos = resolveStagePosition(
    project,
    Math.max(0, project.stages.length - 1),
    { x: L * 0.8, y: 0, z: W * 0.5 }
  );

  // Storage objects nearest to infeed & outfeed as fallback if zones are absent
  const storageObjs = project.layoutObjects.filter(
    (o) => o.rendering.visible && o.kind === 'storage'
  );
  const rawStorageFallback =
    storageObjs.length > 0
      ? [...storageObjs].sort(
          (a, b) => manhattan2D(a.geometry.position, infeedPos) - manhattan2D(b.geometry.position, infeedPos)
        )[0].geometry.position
      : { x: 2, y: 0, z: W * 0.2 };
  const finishedStorageFallback =
    storageObjs.length > 0
      ? [...storageObjs].sort(
          (a, b) => manhattan2D(a.geometry.position, outfeedPos) - manhattan2D(b.geometry.position, outfeedPos)
        )[0].geometry.position
      : { x: L - 2, y: 0, z: W * 0.8 };

  const rawStoragePos = resolveZoneCentroid(project, ['raw_storage', 'receiving'], rawStorageFallback);
  const finishedStoragePos = resolveZoneCentroid(
    project,
    ['finished_storage', 'dispatch'],
    finishedStorageFallback
  );

  // Rectilinear aisle-following one-way distances (minimum 4m safety aisle floor)
  const inboundRouteDistM = Math.max(4, manhattan2D(rawStoragePos, infeedPos));
  const outboundRouteDistM = Math.max(4, manhattan2D(outfeedPos, finishedStoragePos));

  const k = result.kpis;
  const shiftActiveHours = Math.max(
    0.1,
    (k.scheduledProductionTimeSec || result.simTimeSec || 28800) / 3600
  );

  const inboundTripsPerShift =
    k.actualProduction > 0 ? Math.ceil(k.actualProduction / cfg.unitsPerPallet) : 0;
  const outboundTripsPerShift =
    k.goodUnits > 0 ? Math.ceil(k.goodUnits / cfg.unitsPerPallet) : 0;
  const totalTripsPerShift = inboundTripsPerShift + outboundTripsPerShift;
  const tripsPerHour = totalTripsPerShift / shiftActiveHours;

  const weightedOneWayDistM =
    totalTripsPerShift > 0
      ? (inboundTripsPerShift * inboundRouteDistM + outboundTripsPerShift * outboundRouteDistM) /
        totalTripsPerShift
      : (inboundRouteDistM + outboundRouteDistM) / 2;
  const weightedRoundTripDistM = weightedOneWayDistM * 2;

  const travelLoadedSec = weightedOneWayDistM / cfg.loadedSpeedMps;
  const travelEmptySec = weightedOneWayDistM / cfg.emptySpeedMps;
  const avgTripCycleSec = travelLoadedSec + travelEmptySec + cfg.pickDropTimeSec;

  const availFactor = cfg.batteryAvailabilityPct / 100;
  const singleVehicleTripsPerHr =
    avgTripCycleSec > 1e-6 ? (3600 / avgTripCycleSec) * availFactor : 0;

  const floorVehicles = project.layoutObjects.filter(
    (o) => o.rendering.visible && o.kind === 'vehicle'
  );
  const detectedVehiclesCount = floorVehicles.length;
  const usingDefaultVirtualFleet =
    cfg.overrideVehicleCount === undefined && detectedVehiclesCount === 0;
  const activeVehiclesCount = Math.max(
    1,
    cfg.overrideVehicleCount !== undefined
      ? Math.round(cfg.overrideVehicleCount)
      : detectedVehiclesCount > 0
      ? detectedVehiclesCount
      : 1
  );

  const fleetCapacityTripsPerHr = singleVehicleTripsPerHr * activeVehiclesCount;
  const rho = fleetCapacityTripsPerHr > 1e-6 ? tripsPerHour / fleetCapacityTripsPerHr : 0;
  const fleetUtilizationPct = rho * 100;

  const targetUtilFrac = cfg.targetMaxUtilizationPct / 100;
  const requiredVehiclesForTargetUtil =
    singleVehicleTripsPerHr > 1e-6 && tripsPerHour > 0
      ? Math.max(1, Math.ceil(tripsPerHour / (singleVehicleTripsPerHr * targetUtilFrac)))
      : 1;

  // Allen-Cunneen G/G/c expected pallet pickup queue wait time (Ca^2 = 0.5, Cs^2 = 0.25)
  let expectedPickupWaitSec = 0;
  if (rho >= 0.99) {
    expectedPickupWaitSec = avgTripCycleSec * 8; // saturated queue warning ceiling
  } else if (rho > 0.01) {
    const c = activeVehiclesCount;
    const exponent = Math.sqrt(2 * (c + 1)) - 1;
    const variabilityTerm = (0.5 + 0.25) / 2;
    expectedPickupWaitSec =
      variabilityTerm * (Math.pow(rho, exponent) / (c * Math.max(0.01, 1 - rho))) * avgTripCycleSec;
  }

  let riskLevel: LogisticsRiskLevel;
  let summaryEn: string;
  let summaryAr: string;
  if (fleetUtilizationPct >= 92) {
    riskLevel = 'saturated_starvation_risk';
    summaryEn = `Critical Intralogistics Bottleneck: Fleet utilization (${fleetUtilizationPct.toFixed(1)}%) exceeds safe capacity with ${totalTripsPerShift} pallet trips/shift. Increase fleet to at least ${requiredVehiclesForTargetUtil} vehicles or raise pallet load size to prevent line starvation/blocking.`;
    summaryAr = `اختناق لوجستي حرج: استغلال أسطول النقل (${fleetUtilizationPct.toFixed(1)}%) يتجاوز السعة الآمنة (${totalTripsPerShift} رحلة باليت/وردية). يُوصى بزيادة الأسطول إلى ${requiredVehiclesForTargetUtil} مركبة على الأقل لمنع توقف الخط بانتظار التغذية أو السحب.`;
  } else if (fleetUtilizationPct >= cfg.targetMaxUtilizationPct) {
    riskLevel = 'tight';
    summaryEn = `Tight Fleet Margin: Utilization (${fleetUtilizationPct.toFixed(1)}%) exceeds the ${cfg.targetMaxUtilizationPct}% industrial target. Adding 1 vehicle (recommended: ${requiredVehiclesForTargetUtil}) absorbs peak dispatch bursts and battery swaps.`;
    summaryAr = `هامش أمان ضيق للأسطول: الاستغلال (${fleetUtilizationPct.toFixed(1)}%) يتجاوز الحد الصناعي المستهدف (${cfg.targetMaxUtilizationPct}%). إضافة مركبة واحدة (الموصى به: ${requiredVehiclesForTargetUtil}) يؤمّن ذروات السحب وشحن البطاريات.`;
  } else {
    riskLevel = 'healthy';
    summaryEn = `Healthy Material Handling Capacity: ${activeVehiclesCount} vehicle(s) serve ${totalTripsPerShift} pallet trips/shift at ${fleetUtilizationPct.toFixed(1)}% utilization (expected pickup wait ${expectedPickupWaitSec.toFixed(0)}s).`;
    summaryAr = `سعة مناولة ولوجستيات صحية: ${activeVehiclesCount} مركبة تغطي ${totalTripsPerShift} رحلة باليت/وردية بنسبة استغلال ${fleetUtilizationPct.toFixed(1)}% (متوسط انتظار سحب الباليت ${expectedPickupWaitSec.toFixed(0)}ث).`;
  }

  const vehicles: VehicleWorkloadRow[] = [];
  const tripsPerVehicle = totalTripsPerShift / activeVehiclesCount;
  const busyPerVehicleSec = tripsPerVehicle * avgTripCycleSec;
  const distPerVehicleM = tripsPerVehicle * weightedRoundTripDistM;

  for (let i = 0; i < activeVehiclesCount; i++) {
    const floorObj = floorVehicles[i];
    vehicles.push({
      id: floorObj?.id || `veh_plan_${i + 1}`,
      name: floorObj?.name || `Planned Forklift / AGV #${i + 1}`,
      category: floorObj?.category || 'forklift',
      tripsAssignedPerShift: Number(tripsPerVehicle.toFixed(1)),
      totalTravelDistanceM: Number(distPerVehicleM.toFixed(0)),
      busyTimeSec: busyPerVehicleSec,
      utilizationPct: fleetUtilizationPct,
    });
  }

  return {
    config: cfg,
    detectedVehiclesCount,
    activeVehiclesCount,
    usingDefaultVirtualFleet,
    inboundRouteDistM,
    outboundRouteDistM,
    weightedRoundTripDistM,
    inboundTripsPerShift,
    outboundTripsPerShift,
    totalTripsPerShift,
    tripsPerHour,
    avgTripCycleSec,
    singleVehicleTripsPerHr,
    fleetCapacityTripsPerHr,
    fleetUtilizationPct,
    requiredVehiclesForTargetUtil,
    expectedPickupWaitSec,
    riskLevel,
    summaryEn,
    summaryAr,
    vehicles,
  };
}
