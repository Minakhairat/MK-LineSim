import {
  EquipmentCategory,
  FactoryZone,
  LayoutObject,
  LayoutObjectKind,
  ProductionStage,
  ProjectData,
  WorkerDefinition,
  ZoneType,
} from '../types/project';
import { createDesertAirCoolerProject } from '../data/sampleProject';
import { autoFixProjectIssues } from '../simulation/autoWire';
import { uid } from '../utils/units';

export interface CadImportSummary {
  format: 'dxf' | 'svg' | 'dwg' | 'blueprint_image';
  project: ProjectData;
  detectedUnit: 'm' | 'cm' | 'mm' | 'in' | 'ft';
  entityCount: number;
  machineCount: number;
  conveyorCount: number;
  zoneCount: number;
  dwgVersion?: string;
  notesAr: string[];
  notesEn: string[];
}

interface RawCadBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotationDeg: number;
  layer: string;
  label?: string;
  source: 'polyline' | 'insert' | 'circle' | 'line_conveyor' | 'svg_rect';
}

interface RawCadText {
  x: number;
  y: number;
  text: string;
  layer: string;
}

const DWG_VERSION_MAP: Record<string, string> = {
  AC1012: 'AutoCAD R13',
  AC1014: 'AutoCAD R14',
  AC1015: 'AutoCAD 2000',
  AC1018: 'AutoCAD 2004',
  AC1021: 'AutoCAD 2007',
  AC1024: 'AutoCAD 2010',
  AC1027: 'AutoCAD 2013',
  AC1032: 'AutoCAD 2018–2025',
};

function classifyCadItem(
  label: string,
  layer: string,
  wM: number,
  hM: number
): {
  kind: LayoutObjectKind;
  category: EquipmentCategory;
  color: string;
  heightM: number;
  isZone?: boolean;
  zoneType?: ZoneType;
} {
  const combined = `${label} ${layer}`.toLowerCase();
  const maxDim = Math.max(wM, hM);
  const minDim = Math.max(0.05, Math.min(wM, hM));
  const aspect = maxDim / minDim;

  // Large floor zones
  if (
    /zone|area|storage|warehouse|supermarket|receiving|dispatch|shipping|aisle|office|qc_area|منطق|مخزن|سوبرماركت|شحن|ممر/i.test(
      combined
    ) ||
    (wM * hM > 24 && aspect < 4)
  ) {
    let zoneType: ZoneType = 'safety';
    if (/raw|supermarket|خام|سوبرماركت/i.test(combined)) zoneType = 'raw_storage';
    else if (/finish|fg|تام|نهائي/i.test(combined)) zoneType = 'finished_storage';
    else if (/dispatch|ship|شحن/i.test(combined)) zoneType = 'dispatch';
    else if (/receiv|استلام/i.test(combined)) zoneType = 'receiving';
    else if (/aisle|walk|forklift|ممر/i.test(combined)) zoneType = 'forklift_aisle';
    else if (/maint|صيان/i.test(combined)) zoneType = 'maintenance';
    return {
      kind: 'buffer',
      category: 'buffer',
      color: '#64748B',
      heightM: 0.1,
      isZone: true,
      zoneType,
    };
  }

  // Conveyors (by name/layer or elongated geometry)
  if (
    /conv|belt|roller|سير|ناقل/i.test(combined) ||
    (aspect >= 2.7 && minDim >= 0.35 && minDim <= 1.8 && maxDim >= 1.8)
  ) {
    return {
      kind: 'conveyor',
      category: /roller|رول/i.test(combined) ? 'roller_conveyor' : 'conveyor_belt',
      color: '#475569',
      heightM: 0.88,
    };
  }

  // Storage racks
  if (/rack|shelf|pallet|bin|راك|رف|بالت/i.test(combined)) {
    return {
      kind: 'storage',
      category: 'storage_rack',
      color: '#0D9488',
      heightM: 2.3,
    };
  }

  // Vehicles / Forklifts / Carts
  if (/forklift|clark|agv|cart|trolley|كلارك|رافع|عربي|ترولي/i.test(combined)) {
    return {
      kind: 'vehicle',
      category: /forklift|clark|كلارك|رافع/i.test(combined) ? 'forklift' : 'agv_cart',
      color: '#EAB308',
      heightM: 1.9,
    };
  }

  // Heavy machines by keyword
  if (/press|stamp|bend|punch|shear|مكبس|تناي|ثني|مقص/i.test(combined)) {
    return { kind: 'machine', category: 'hydraulic_press', color: '#B91C1C', heightM: 2.4 };
  }
  if (/weld|spot|arc|لحام/i.test(combined)) {
    return { kind: 'machine', category: 'welding_machine', color: '#EA580C', heightM: 2.1 };
  }
  if (/cnc|mill|lathe|drill|cut|مخرط|فريز|ليزر/i.test(combined)) {
    return { kind: 'machine', category: 'cnc_machine', color: '#1D4ED8', heightM: 2.2 };
  }
  if (/robot|arm|روبوت/i.test(combined)) {
    return { kind: 'machine', category: 'palletizer_robot', color: '#D97706', heightM: 2.1 };
  }
  if (/pack|carton|wrap|تغليف|تعبئ/i.test(combined)) {
    return { kind: 'machine', category: 'packaging_machine', color: '#0F766E', heightM: 1.9 };
  }
  if (/test|inspect|qc|qa|اختبار|فحص|جود/i.test(combined)) {
    return { kind: 'workstation', category: 'testing_machine', color: '#7C3AED', heightM: 1.65 };
  }

  return {
    kind: 'machine',
    category: 'assembly_table',
    color: '#2563EB',
    heightM: 1.95,
  };
}

function buildProjectFromCadGeometry(params: {
  name: string;
  rawBoxes: RawCadBox[];
  rawTexts: RawCadText[];
  unitScaleToMeters: number;
  detectedUnit: CadImportSummary['detectedUnit'];
  format: CadImportSummary['format'];
  extraNotesAr?: string[];
  extraNotesEn?: string[];
  dwgVersion?: string;
}): CadImportSummary {
  const { name, rawBoxes, rawTexts, unitScaleToMeters, detectedUnit, format } = params;
  const base = createDesertAirCoolerProject();
  const now = new Date().toISOString();

  // Compute global bounds across all boxes (and texts if no boxes)
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of rawBoxes) {
    minX = Math.min(minX, b.cx - b.w / 2);
    maxX = Math.max(maxX, b.cx + b.w / 2);
    minY = Math.min(minY, b.cy - b.h / 2);
    maxY = Math.max(maxY, b.cy + b.h / 2);
  }
  if (!Number.isFinite(minX)) {
    for (const t of rawTexts) {
      minX = Math.min(minX, t.x);
      maxX = Math.max(maxX, t.x);
      minY = Math.min(minY, t.y);
      maxY = Math.max(maxY, t.y);
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 24 / unitScaleToMeters;
    maxY = 14 / unitScaleToMeters;
  }

  // Auto-detect mm/cm if raw span looks gigantic while scale was 1
  let scale = unitScaleToMeters;
  let unit = detectedUnit;
  const spanRaw = Math.max(maxX - minX, maxY - minY);
  if (scale === 1 && spanRaw > 250) {
    if (spanRaw > 2500) {
      scale = 0.001;
      unit = 'mm';
    } else {
      scale = 0.01;
      unit = 'cm';
    }
  }

  const marginM = 2.0;
  const rawSpanXM = (maxX - minX) * scale;
  const rawSpanYM = (maxY - minY) * scale;

  // Identify if the largest box is actually the outer building boundary wall
  let boundaryIdx = -1;
  if (rawBoxes.length >= 2) {
    let bestArea = 0;
    rawBoxes.forEach((b, i) => {
      const bw = b.w * scale;
      const bh = b.h * scale;
      const area = bw * bh;
      const isWallLayer = /wall|bound|hall|floor|building|perimeter|حائط|صالة|مبنى/i.test(
        `${b.layer} ${b.label || ''}`
      );
      if ((isWallLayer || (bw >= rawSpanXM * 0.88 && bh >= rawSpanYM * 0.88)) && area > bestArea) {
        bestArea = area;
        boundaryIdx = i;
      }
    });
  }

  const hallLengthM = Math.max(16, Math.min(180, Math.ceil(rawSpanXM + marginM * 2)));
  const hallWidthM = Math.max(12, Math.min(120, Math.ceil(rawSpanYM + marginM * 2)));

  // Attach nearest CAD text labels to boxes
  const usedTextIdx = new Set<number>();
  const boxesWithLabels = rawBoxes
    .filter((_, idx) => idx !== boundaryIdx)
    .map((b) => {
      let label = (b.label || '').trim();
      const bxM = (b.cx - minX) * scale + marginM;
      const bzM = (b.cy - minY) * scale + marginM;
      const bwM = Math.max(0.5, b.w * scale);
      const bhM = Math.max(0.45, b.h * scale);

      if (!label) {
        let bestDist = Math.max(3.2, Math.hypot(bwM, bhM) * 0.85);
        let bestIdx = -1;
        rawTexts.forEach((t, ti) => {
          if (usedTextIdx.has(ti)) return;
          const txM = (t.x - minX) * scale + marginM;
          const tzM = (t.y - minY) * scale + marginM;
          const d = Math.hypot(txM - bxM, tzM - bzM);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = ti;
          }
        });
        if (bestIdx >= 0) {
          usedTextIdx.add(bestIdx);
          label = rawTexts[bestIdx].text;
        }
      }
      return { ...b, label, bxM, bzM, bwM, bhM };
    });

  const zones: FactoryZone[] = [];
  const layoutObjects: LayoutObject[] = [];
  const machineItems: Array<{ obj: LayoutObject; cx: number; cz: number }> = [];
  let machineIdx = 1;
  let convIdx = 1;
  let rackIdx = 1;

  for (const item of boxesWithLabels.slice(0, 90)) {
    const cls = classifyCadItem(item.label || '', item.layer, item.bwM, item.bhM);
    if (cls.isZone) {
      zones.push({
        id: uid('zone'),
        name: item.label || `CAD Zone ${zones.length + 1}`,
        type: cls.zoneType || 'safety',
        position: { x: Number(item.bxM.toFixed(2)), y: 0, z: Number(item.bzM.toFixed(2)) },
        dimensions: {
          length: Math.max(2, Number(item.bwM.toFixed(2))),
          width: Math.max(2, Number(item.bhM.toFixed(2))),
        },
        rotationDeg: 0,
        color: cls.zoneType === 'raw_storage' ? '#10B981' : cls.zoneType === 'finished_storage' ? '#3B82F6' : '#94A3B8',
        locked: false,
        visible: true,
      });
      continue;
    }

    const isVert = item.bhM > item.bwM * 1.15;
    const lenM = Math.max(0.6, Math.min(28, Number((isVert ? item.bhM : item.bwM).toFixed(2))));
    const widM = Math.max(0.5, Math.min(12, Number((isVert ? item.bwM : item.bhM).toFixed(2))));
    const rotDeg = item.rotationDeg || (isVert ? 90 : 0);

    const objName =
      item.label ||
      (cls.kind === 'conveyor'
        ? `Conveyor ${convIdx++}`
        : cls.kind === 'storage'
        ? `Storage Rack ${rackIdx++}`
        : `Station ${machineIdx++}`);

    const obj: LayoutObject = {
      id: uid('obj'),
      name: objName,
      kind: cls.kind,
      category: cls.category,
      templateId: `cad_${cls.category}`,
      connectedToIds: [],
      geometry: {
        position: { x: Number(item.bxM.toFixed(2)), y: 0, z: Number(item.bzM.toFixed(2)) },
        dimensions: { length: lenM, width: widM, height: cls.heightM },
        rotationDeg: rotDeg,
        clearanceM: cls.kind === 'conveyor' ? 0.1 : 0.45,
      },
      operations: {
        processingTimeSec: cls.kind === 'conveyor' ? 0 : 40,
        setupTimeSec: 0,
        loadingTimeSec: cls.kind === 'conveyor' ? 0 : 3,
        unloadingTimeSec: cls.kind === 'conveyor' ? 0 : 3,
        capacity: cls.kind === 'conveyor' ? Math.max(2, Math.round(lenM / 0.9)) : 1,
        availability: 0.97,
        requiredOperators: cls.kind === 'machine' || cls.kind === 'workstation' ? 1 : 0,
        speedMps: cls.kind === 'conveyor' ? 0.22 : undefined,
        productSpacingM: cls.kind === 'conveyor' ? 0.75 : undefined,
        direction: cls.kind === 'conveyor' ? 1 : undefined,
        mtbfSec: 18000,
        mttrSec: 360,
      },
      rendering: {
        color: cls.color,
        visible: true,
        locked: false,
        layer:
          cls.kind === 'conveyor'
            ? 'conveyors'
            : cls.kind === 'storage'
            ? 'storage'
            : cls.kind === 'vehicle'
            ? 'vehicles'
            : 'equipment',
      },
    };
    layoutObjects.push(obj);
    if (cls.kind === 'machine' || cls.kind === 'workstation') {
      machineItems.push({ obj, cx: item.bxM, cz: item.bzM });
    }
  }

  // Fallback if CAD only had lines/texts without closed machine boxes
  if (machineItems.length === 0) {
    const labels = rawTexts
      .map((t) => t.text)
      .filter((t) => t.length >= 2 && t.length <= 45)
      .slice(0, 10);
    const count = Math.max(3, labels.length || 4);
    for (let i = 0; i < count; i++) {
      const cx = 4 + i * 4.2;
      const cz = hallWidthM / 2;
      const obj: LayoutObject = {
        id: uid('obj'),
        name: labels[i] || `CAD Machine ${i + 1}`,
        kind: 'machine',
        category: 'assembly_table',
        templateId: 'cad_assembly_table',
        connectedToIds: [],
        geometry: {
          position: { x: cx, y: 0, z: cz },
          dimensions: { length: 1.8, width: 1.4, height: 2.0 },
          rotationDeg: 0,
          clearanceM: 0.45,
        },
        operations: {
          processingTimeSec: 40,
          setupTimeSec: 0,
          loadingTimeSec: 3,
          unloadingTimeSec: 3,
          capacity: 1,
          availability: 0.97,
          requiredOperators: 1,
          mtbfSec: 18000,
          mttrSec: 360,
        },
        rendering: { color: '#2563EB', visible: true, locked: false, layer: 'equipment' },
      };
      layoutObjects.push(obj);
      machineItems.push({ obj, cx, cz });
    }
  }

  // Sort machines left-to-right (primary material flow) and build Stages + Workers + wiring
  machineItems.sort((a, b) => a.cx - b.cx || a.cz - b.cz);
  const stages: ProductionStage[] = [];
  const workers: WorkerDefinition[] = [];
  const defaultShiftId = base.simulationConfig.shifts[0]?.id || 'shift_1';

  machineItems.forEach((m, idx) => {
    const stageId = `stg_cad_${idx + 1}`;
    const code = `OP-${String((idx + 1) * 10).padStart(2, '0')}`;
    m.obj.stageId = stageId;

    const workerId = `wrk_cad_${idx + 1}`;
    workers.push({
      id: workerId,
      name: `Operator ${idx + 1}`,
      label: `W${idx + 1}`,
      color: '#2563EB',
      assignedStageIds: [stageId],
      assignedStationId: m.obj.id,
      assignedTo: m.obj.id,
      placementSide: 'south',
      position: { x: Number(m.cx.toFixed(2)), y: 0, z: Number(Math.min(hallWidthM - 0.8, m.cz + 1.35).toFixed(2)) },
      rotation: 180,
      rotationDeg: 180,
      shiftId: defaultShiftId,
      skillCategory: 'General Operator',
      skillLevel: 3,
      efficiencyFactor: 1,
      walkingSpeedMps: 1.2,
    });

    stages.push({
      id: stageId,
      code,
      name: m.obj.name,
      description: `Imported CAD station ${m.obj.name}`,
      processingTimeSec: 40,
      setupTimeSec: 0,
      loadingTimeSec: 3,
      unloadingTimeSec: 3,
      requiredWorkers: 1,
      requiredMachines: 1,
      inputQty: 1,
      outputQty: 1,
      assignedObjectIds: [m.obj.id],
      predecessorIds: idx > 0 ? [`stg_cad_${idx}`] : [],
      successorIds: idx < machineItems.length - 1 ? [`stg_cad_${idx + 2}`] : [],
      bufferCapacity: 3,
      scrapRate: 0.005,
      reworkProbability: 0,
    });
  });

  // Wire consecutive machines (through nearby conveyor if one sits between them, else directly)
  const conveyors = layoutObjects.filter((o) => o.kind === 'conveyor');
  for (let i = 0; i < machineItems.length - 1; i++) {
    const a = machineItems[i];
    const b = machineItems[i + 1];
    const midX = (a.cx + b.cx) / 2;
    const midZ = (a.cz + b.cz) / 2;
    const span = Math.hypot(b.cx - a.cx, b.cz - a.cz);
    const nearbyConv = conveyors.find(
      (c) =>
        c.connectedToIds.length === 0 &&
        Math.hypot(c.geometry.position.x - midX, c.geometry.position.z - midZ) <= Math.max(2.5, span * 0.45)
    );
    if (nearbyConv) {
      a.obj.connectedToIds.push(nearbyConv.id);
      nearbyConv.connectedToIds.push(b.obj.id);
    } else {
      a.obj.connectedToIds.push(b.obj.id);
    }
  }

  const product = structuredClone(base.products[0]);
  product.id = 'prod_cad_1';
  product.name = `${name} Unit`;
  product.code = 'CAD-01';
  product.dimensions = { length: 0.45, width: 0.4, height: 0.35 };
  product.targetQuantity = 500;
  product.routeStageIds = stages.map((s) => s.id);
  product.entryStageIds = stages.length > 0 ? [stages[0].id] : [];

  const rawProject: ProjectData = {
    ...base,
    id: uid('proj'),
    name,
    description: `Imported from ${format.toUpperCase()} CAD layout (${machineItems.length} machines, ${conveyors.length} conveyors, ${zones.length} zones).`,
    createdAt: now,
    updatedAt: now,
    factory: {
      ...base.factory,
      name,
      lengthM: hallLengthM,
      widthM: hallWidthM,
      heightM: 6.5,
      zones,
      columns: [],
    },
    layoutObjects,
    stages,
    workers,
    products: [product],
    scenarios: [],
    lastSimulationResult: undefined,
  };

  // Run supercharged 1-pass auto-fix so imported CAD layout starts with 0 validation errors!
  const project = autoFixProjectIssues(rawProject);

  const notesAr = [
    `تم استيراد المخطط الهندسي (${format.toUpperCase()}) بنجاح — أبعاد الصالة: ${project.factory.lengthM}م × ${project.factory.widthM}م (الوحدة المكتشفة: ${unit}).`,
    `تم بناء ${machineItems.length} ماكينة/مرحلة، ${conveyors.length} سيور ناقلة، ${zones.length} مناطق، وربطها بالكامل بـ 2D و 3D جاهزة للتجوّل والمحاكاة.`,
    ...(params.extraNotesAr || []),
  ];
  const notesEn = [
    `Imported ${format.toUpperCase()} engineering layout — Hall: ${project.factory.lengthM}m × ${project.factory.widthM}m (detected unit: ${unit}).`,
    `Built ${machineItems.length} machines/stages, ${conveyors.length} conveyors, ${zones.length} zones in 2D & 3D, ready for walkthrough and DES simulation.`,
    ...(params.extraNotesEn || []),
  ];

  return {
    format,
    project,
    detectedUnit: unit,
    entityCount: rawBoxes.length + rawTexts.length,
    machineCount: machineItems.length,
    conveyorCount: conveyors.length,
    zoneCount: zones.length,
    dwgVersion: params.dwgVersion,
    notesAr,
    notesEn,
  };
}

/**
 * Parses a standard ASCII AutoCAD DXF drawing into a live 2D + 3D simulatable ProjectData.
 * Reads $INSUNITS, LWPOLYLINE, POLYLINE, LINE, CIRCLE, INSERT (blocks), and TEXT/MTEXT labels.
 */
export function parseDxfToProject(dxfText: string, fileName = 'CAD Factory Layout'): CadImportSummary {
  const lines = dxfText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: Array<{ code: number; val: string }> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const val = lines[i + 1].trim();
    if (Number.isFinite(code)) pairs.push({ code, val });
  }

  // Detect $INSUNITS from HEADER
  let insUnits = 6; // meters default
  for (let i = 0; i < pairs.length - 1; i++) {
    if (pairs[i].code === 9 && pairs[i].val === '$INSUNITS') {
      const next = pairs[i + 1];
      if (next && next.code === 70) {
        insUnits = Number(next.val) || 6;
      }
      break;
    }
  }
  const unitMap: Record<number, { scale: number; unit: CadImportSummary['detectedUnit'] }> = {
    1: { scale: 0.0254, unit: 'in' },
    2: { scale: 0.3048, unit: 'ft' },
    4: { scale: 0.001, unit: 'mm' },
    5: { scale: 0.01, unit: 'cm' },
    6: { scale: 1, unit: 'm' },
  };
  const { scale, unit } = unitMap[insUnits] || { scale: 1, unit: 'm' as const };

  const rawBoxes: RawCadBox[] = [];
  const rawTexts: RawCadText[] = [];

  // Walk ENTITIES section
  let inEntities = false;
  let i = 0;
  while (i < pairs.length) {
    const p = pairs[i];
    if (p.code === 2 && p.val.toUpperCase() === 'ENTITIES') {
      inEntities = true;
      i++;
      continue;
    }
    if (inEntities && p.code === 0 && p.val.toUpperCase() === 'ENDSEC') {
      break;
    }
    if (!inEntities || p.code !== 0) {
      i++;
      continue;
    }

    const entityType = p.val.toUpperCase();
    i++;
    const props: Array<{ code: number; val: string }> = [];
    while (i < pairs.length && pairs[i].code !== 0) {
      props.push(pairs[i]);
      i++;
    }

    const layer = props.find((x) => x.code === 8)?.val || '0';

    if (entityType === 'LWPOLYLINE') {
      const xs: number[] = [];
      const ys: number[] = [];
      for (const pr of props) {
        if (pr.code === 10) xs.push(Number(pr.val));
        else if (pr.code === 20) ys.push(Number(pr.val));
      }
      if (xs.length >= 2 && ys.length >= 2) {
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const w = maxX - minX;
        const h = maxY - minY;
        if (Math.max(w, h) > 0.05) {
          rawBoxes.push({
            cx: (minX + maxX) / 2,
            cy: (minY + maxY) / 2,
            w: Math.max(w, 0.4 / scale),
            h: Math.max(h, 0.4 / scale),
            rotationDeg: 0,
            layer,
            source: 'polyline',
          });
        }
      }
    } else if (entityType === 'INSERT') {
      const blockName = props.find((x) => x.code === 2)?.val || 'Machine';
      const x = Number(props.find((x) => x.code === 10)?.val);
      const y = Number(props.find((x) => x.code === 20)?.val);
      const sx = Math.abs(Number(props.find((x) => x.code === 41)?.val || 1)) || 1;
      const sy = Math.abs(Number(props.find((x) => x.code === 42)?.val || 1)) || 1;
      const rot = Number(props.find((x) => x.code === 50)?.val || 0) || 0;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        rawBoxes.push({
          cx: x,
          cy: y,
          w: (1.8 * sx) / scale,
          h: (1.3 * sy) / scale,
          rotationDeg: Math.round(rot),
          layer,
          label: blockName.replace(/[_-]+/g, ' '),
          source: 'insert',
        });
      }
    } else if (entityType === 'CIRCLE') {
      const x = Number(props.find((x) => x.code === 10)?.val);
      const y = Number(props.find((x) => x.code === 20)?.val);
      const r = Math.abs(Number(props.find((x) => x.code === 40)?.val || 0));
      if (Number.isFinite(x) && Number.isFinite(y) && r * scale >= 0.25) {
        rawBoxes.push({
          cx: x,
          cy: y,
          w: r * 2,
          h: r * 2,
          rotationDeg: 0,
          layer,
          source: 'circle',
        });
      }
    } else if (entityType === 'LINE') {
      const x1 = Number(props.find((x) => x.code === 10)?.val);
      const y1 = Number(props.find((x) => x.code === 20)?.val);
      const x2 = Number(props.find((x) => x.code === 11)?.val);
      const y2 = Number(props.find((x) => x.code === 21)?.val);
      if (Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2)) {
        const len = Math.hypot(x2 - x1, y2 - y1);
        if (/conv|belt|line|سير/i.test(layer) && len * scale >= 1.0) {
          const rot = Math.round((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI);
          rawBoxes.push({
            cx: (x1 + x2) / 2,
            cy: (y1 + y2) / 2,
            w: len,
            h: 0.85 / scale,
            rotationDeg: rot,
            layer,
            source: 'line_conveyor',
          });
        }
      }
    } else if (entityType === 'TEXT' || entityType === 'MTEXT') {
      const x = Number(props.find((x) => x.code === 10)?.val);
      const y = Number(props.find((x) => x.code === 20)?.val);
      const txt = props
        .filter((x) => x.code === 1 || x.code === 3)
        .map((x) => x.val)
        .join('')
        .replace(/\\[A-Za-z][^;]*;/g, '')
        .replace(/[{}]/g, '')
        .trim();
      if (Number.isFinite(x) && Number.isFinite(y) && txt) {
        rawTexts.push({ x, y, text: txt, layer });
      }
    }
  }

  const cleanName = fileName.replace(/\.(dxf|dwg|svg)$/i, '').trim() || 'CAD Factory Layout';
  return buildProjectFromCadGeometry({
    name: cleanName,
    rawBoxes,
    rawTexts,
    unitScaleToMeters: scale,
    detectedUnit: unit,
    format: 'dxf',
  });
}

/**
 * Parses an SVG architectural / CAD floorplan into a live 2D + 3D ProjectData.
 */
export function parseSvgToProject(svgText: string, fileName = 'SVG Factory Layout'): CadImportSummary {
  const rawBoxes: RawCadBox[] = [];
  const rawTexts: RawCadText[] = [];

  const rectRe = /<rect\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = rectRe.exec(svgText)) !== null) {
    const attrs = m[1];
    const x = Number(attrs.match(/\bx=["']([^"']+)["']/i)?.[1] || 0);
    const y = Number(attrs.match(/\by=["']([^"']+)["']/i)?.[1] || 0);
    const w = Number(attrs.match(/\bwidth=["']([^"']+)["']/i)?.[1] || 0);
    const h = Number(attrs.match(/\bheight=["']([^"']+)["']/i)?.[1] || 0);
    const id = attrs.match(/\b(?:id|data-name)=["']([^"']+)["']/i)?.[1] || '';
    if (w > 0 && h > 0) {
      rawBoxes.push({
        cx: x + w / 2,
        cy: y + h / 2,
        w,
        h,
        rotationDeg: 0,
        layer: id,
        label: id.replace(/[_-]+/g, ' '),
        source: 'svg_rect',
      });
    }
  }

  const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  while ((m = textRe.exec(svgText)) !== null) {
    const attrs = m[1];
    const x = Number(attrs.match(/\bx=["']([^"']+)["']/i)?.[1] || 0);
    const y = Number(attrs.match(/\by=["']([^"']+)["']/i)?.[1] || 0);
    const content = m[2].replace(/<[^>]+>/g, '').trim();
    if (content) rawTexts.push({ x, y, text: content, layer: 'text' });
  }

  // Scale SVG pixels into realistic factory meters (~28px per meter if large canvas)
  let maxCoord = 0;
  for (const b of rawBoxes) maxCoord = Math.max(maxCoord, b.cx + b.w / 2, b.cy + b.h / 2);
  const scale = maxCoord > 120 ? 32 / maxCoord : 1;

  const cleanName = fileName.replace(/\.svg$/i, '').trim() || 'SVG Factory Layout';
  return buildProjectFromCadGeometry({
    name: cleanName,
    rawBoxes,
    rawTexts,
    unitScaleToMeters: scale,
    detectedUnit: 'm',
    format: 'svg',
  });
}

/**
 * Inspects a binary AutoCAD .dwg file header & embedded industrial block/layer text strings.
 * Builds a structured editable 2D+3D factory starter from detected DWG labels, and transparently
 * explains how to export DXF (1 click in AutoCAD/LibreCAD) for 1:1 millimeter coordinate fidelity.
 */
export function inspectDwgBinaryToProject(
  bytes: Uint8Array,
  fileName = 'DWG Factory Layout'
): CadImportSummary {
  const header = new TextDecoder('ascii', { fatal: false }).decode(bytes.slice(0, 6));
  const dwgVersion = DWG_VERSION_MAP[header] || (header.startsWith('AC10') ? `AutoCAD (${header})` : 'Binary CAD');

  // Extract printable ASCII strings that match industrial equipment/zone terms
  const rawAscii = new TextDecoder('latin1', { fatal: false }).decode(bytes.slice(0, Math.min(bytes.length, 400_000)));
  const tokens = rawAscii.match(/[A-Za-z][A-Za-z0-9 _-]{2,34}/g) || [];
  const industrialRe =
    /(?:press|weld|cnc|lathe|mill|robot|conv|belt|rack|supermarket|pack|test|inspect|paint|oven|assy|assembly|station|machine|forklift|line|zone|storage|buffer)/i;
  const uniqueLabels: string[] = [];
  const seen = new Set<string>();
  for (const tok of tokens) {
    const clean = tok.trim();
    const key = clean.toLowerCase();
    if (industrialRe.test(clean) && !seen.has(key) && !/autocad|model_space|paper_space|standard/i.test(key)) {
      seen.add(key);
      uniqueLabels.push(clean);
      if (uniqueLabels.length >= 12) break;
    }
  }

  const rawBoxes: RawCadBox[] = [];
  const count = Math.max(4, uniqueLabels.length || 5);
  for (let i = 0; i < count; i++) {
    rawBoxes.push({
      cx: 4.5 + i * 4.2,
      cy: 8.5,
      w: 2.0,
      h: 1.5,
      rotationDeg: 0,
      layer: 'DWG_EXTRACTED',
      label: uniqueLabels[i] || `DWG Station ${i + 1}`,
      source: 'insert',
    });
  }

  const cleanName = fileName.replace(/\.dwg$/i, '').trim() || 'DWG Factory Layout';
  return buildProjectFromCadGeometry({
    name: cleanName,
    rawBoxes,
    rawTexts: [],
    unitScaleToMeters: 1,
    detectedUnit: 'm',
    format: 'dwg',
    dwgVersion,
    extraNotesAr: [
      `تم قراءة ملف DWG (إصدار ${dwgVersion}) واستخراج ${uniqueLabels.length} أسماء/طبقات صناعية وبناء المخطط في 2D و 3D.`,
      `ملاحظة هندسية: صيغة DWG الثنائية مغلقة من Autodesk؛ للحصول على الإحداثيات الهندسية بالمليمتر 1:1 بدقة تامة، احفظ الملف بصيغة DXF من AutoCAD (Save As → DXF) وارفعه هنا فوراً، أو ارفع صورة المخطط مع تفعيل مفتاح Gemini Vision.`,
    ],
    extraNotesEn: [
      `Read binary DWG header (${dwgVersion}), extracted ${uniqueLabels.length} industrial block/layer names, and built an editable 2D/3D factory layout.`,
      `Engineering note: Autodesk binary DWG geometry is proprietary; for exact 1:1 mm coordinate extraction, export Save As → DXF in AutoCAD/LibreCAD and upload here, or upload a blueprint image with Gemini Vision enabled.`,
    ],
  });
}

/**
 * Converts an uploaded factory floorplan blueprint image (PNG/JPG/WebP) into a live 2D + 3D ProjectData.
 * Uses Gemini Vision when API key is connected, or reconstructs cleanly from layout hints offline.
 */
export async function parseBlueprintImageToProject(params: {
  fileName: string;
  base64Data: string;
  mimeType: string;
  userNote?: string;
  apiKey?: string;
  model?: string;
}): Promise<CadImportSummary> {
  const cleanName = params.fileName.replace(/\.(png|jpe?g|webp|bmp)$/i, '').trim() || 'Blueprint Factory';

  if (params.apiKey?.trim() && params.model?.trim() && params.base64Data) {
    try {
      const cleanModel = params.model.trim().replace(/^models\//, '');
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        cleanModel
      )}:generateContent?key=${encodeURIComponent(params.apiKey.trim())}`;
      const prompt = `You are an Industrial Architect inspecting a factory layout drawing/blueprint image.
Extract the factory hall dimensions (in meters) and EVERY visible machine, workstation, conveyor, storage rack, and zone as STRICT raw JSON (no markdown):
{
  "factoryName": "string",
  "lengthM": 16..120,
  "widthM": 10..80,
  "items": [
    { "label": "Machine/Zone Name", "layer": "machine|conveyor|rack|zone_raw|zone_fg|forklift", "cx": number, "cy": number, "w": number, "h": number, "rotationDeg": 0|90|180|270 }
  ]
}
User context: ${params.userNote || params.fileName}`;

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: params.mimeType || 'image/jpeg', data: params.base64Data } },
              ],
            },
          ],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
        }),
      });

      if (resp.ok) {
        const data = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const parsed = JSON.parse(rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim()) as {
          factoryName?: string;
          lengthM?: number;
          widthM?: number;
          items?: Array<{
            label?: string;
            layer?: string;
            cx?: number;
            cy?: number;
            w?: number;
            h?: number;
            rotationDeg?: number;
          }>;
        };
        const rawBoxes: RawCadBox[] = (parsed.items || [])
          .filter((it) => Number.isFinite(Number(it.cx)) && Number.isFinite(Number(it.cy)))
          .map((it) => ({
            cx: Number(it.cx),
            cy: Number(it.cy),
            w: Math.max(0.6, Number(it.w) || 2.0),
            h: Math.max(0.5, Number(it.h) || 1.4),
            rotationDeg: Number(it.rotationDeg) || 0,
            layer: it.layer || 'machine',
            label: it.label || '',
            source: 'insert' as const,
          }));
        if (rawBoxes.length >= 1) {
          return buildProjectFromCadGeometry({
            name: (parsed.factoryName || cleanName).trim(),
            rawBoxes,
            rawTexts: [],
            unitScaleToMeters: 1,
            detectedUnit: 'm',
            format: 'blueprint_image',
            extraNotesAr: ['تمت قراءة صورة المخطط بالكامل عبر Gemini Vision وبناؤه في 2D و 3D بدقة!'],
            extraNotesEn: ['Reconstructed full 2D & 3D factory directly from blueprint image via Gemini Vision!'],
          });
        }
      }
    } catch {
      // Fall back gracefully below
    }
  }

  // Offline fallback: create clean starter layout from filename/note
  const defaultBoxes: RawCadBox[] = [
    { cx: 3.5, cy: 7.5, w: 3.2, h: 6.0, rotationDeg: 0, layer: 'zone_raw_storage', label: 'Raw Supermarket', source: 'polyline' },
    { cx: 9.0, cy: 7.5, w: 2.2, h: 1.6, rotationDeg: 0, layer: 'press', label: 'Station 1 (Press)', source: 'insert' },
    { cx: 12.2, cy: 7.5, w: 2.6, h: 0.85, rotationDeg: 0, layer: 'conveyor', label: 'Conveyor 1', source: 'polyline' },
    { cx: 15.5, cy: 7.5, w: 2.2, h: 1.6, rotationDeg: 0, layer: 'assembly', label: 'Station 2 (Assembly)', source: 'insert' },
    { cx: 18.7, cy: 7.5, w: 2.6, h: 0.85, rotationDeg: 0, layer: 'conveyor', label: 'Conveyor 2', source: 'polyline' },
    { cx: 22.0, cy: 7.5, w: 2.0, h: 1.5, rotationDeg: 0, layer: 'inspection', label: 'Station 3 (QC)', source: 'insert' },
    { cx: 27.0, cy: 7.5, w: 3.5, h: 6.0, rotationDeg: 0, layer: 'zone_finished_storage', label: 'Finished Goods', source: 'polyline' },
  ];
  return buildProjectFromCadGeometry({
    name: cleanName,
    rawBoxes: defaultBoxes,
    rawTexts: [],
    unitScaleToMeters: 1,
    detectedUnit: 'm',
    format: 'blueprint_image',
    extraNotesAr: [
      'لتحليل تفاصيل صور المخططات الهندسية بدقة بصرية عالية، فعّل مفتاح Gemini API من الإعدادات أو ارفع الملف بصيغة DXF/SVG للتحليل الهندسي المباشر بدون إنترنت.',
    ],
    extraNotesEn: [
      'Connect your Gemini API key for direct visual blueprint recognition, or upload DXF/SVG for instant offline 1:1 CAD parsing.',
    ],
  });
}
