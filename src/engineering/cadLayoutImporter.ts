import {
  EquipmentCategory,
  FactoryZone,
  LayoutObject,
  LayoutObjectKind,
  ProductionStage,
  ProjectData,
  StructuralColumn,
  WorkerDefinition,
  ZoneType,
} from '../types/project';
import { createDesertAirCoolerProject } from '../data/sampleProject';
import { autoFixProjectIssues } from '../simulation/autoWire';
import { uid } from '../utils/units';

export interface CadImportSummary {
  format: 'dxf' | 'svg' | 'dwg' | 'pdf' | 'blueprint_image';
  project: ProjectData;
  detectedUnit: 'm' | 'cm' | 'mm' | 'in' | 'ft';
  entityCount: number;
  machineCount: number;
  conveyorCount: number;
  zoneCount: number;
  dwgVersion?: string;
  engineLabel?: string;
  notesAr: string[];
  notesEn: string[];
}

export interface RawCadBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotationDeg: number;
  layer: string;
  label?: string;
  source: 'polyline' | 'insert' | 'circle' | 'line_conveyor' | 'line_cluster' | 'svg_rect' | 'pdf_vector' | 'vision_ai';
}

export interface RawCadText {
  x: number;
  y: number;
  text: string;
  layer: string;
}

export interface RawCadSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: string;
}

export const DWG_VERSION_MAP: Record<string, string> = {
  AC1009: 'AutoCAD R11/R12',
  AC1012: 'AutoCAD R13',
  AC1014: 'AutoCAD R14',
  AC1015: 'AutoCAD 2000',
  AC1018: 'AutoCAD 2004',
  AC1021: 'AutoCAD 2007',
  AC1024: 'AutoCAD 2010',
  AC1027: 'AutoCAD 2013',
  AC1032: 'AutoCAD 2018–2025',
};

/**
 * Decodes AutoCAD MTEXT/TEXT formatting codes and Unicode escapes (\U+06xx Arabic, %%c, %%d, \P).
 */
export function decodeAutocadText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCharCode(cp) : '';
    })
    .replace(/\\M\+\d([0-9A-Fa-f]{4})/g, '')
    .replace(/\\P/gi, ' ')
    .replace(/%%c/gi, 'Ø')
    .replace(/%%d/gi, '°')
    .replace(/%%p/gi, '±')
    .replace(/\\[A-Za-z][^;]*;/g, '')
    .replace(/\\~/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const TITLE_BLOCK_RE =
  /^(?:scale|date|drawn\s*by|checked\s*by|approved|rev\.?|revision|sheet|dwg\s*no|drawing\s*no|project\s*no|title|notes?|legend|north|مقياس|التاريخ|رسم|مراجعة|لوحة|رقم اللوحة)\b/i;

export function isLikelyTitleBlockText(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 60) return true;
  if (/^\d+(?:\.\d+)?(?:\s*(?:mm|cm|m|in|ft))?$/i.test(t)) return true; // pure dimension number
  if (/^[A-Z]?\d{1,2}$/i.test(t)) return true; // grid bubble like A, B, 1, 2
  if (TITLE_BLOCK_RE.test(t)) return true;
  return false;
}

/**
 * Groups connected / touching CAD LINE segments on the same layer into rectangular bounding boxes
 * (machines, tables, rooms, conveyors) — essential for real AutoCAD files drawn with LINE entities.
 */
export function clusterLineSegmentsToBoxes(
  segments: RawCadSegment[],
  unitScaleToMeters: number
): RawCadBox[] {
  if (segments.length === 0) return [];
  const scale = unitScaleToMeters > 0 ? unitScaleToMeters : 1;
  const maxSegs = Math.min(segments.length, 6000);
  const segs = segments.slice(0, maxSegs);

  // Compute rough span for adaptive snap tolerance
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s.x1, s.x2);
    maxX = Math.max(maxX, s.x1, s.x2);
    minY = Math.min(minY, s.y1, s.y2);
    maxY = Math.max(maxY, s.y1, s.y2);
  }
  const span = Math.max(1e-3, Math.hypot(maxX - minX, maxY - minY));
  const tol = Math.max(0.08 / scale, span * 0.0025);
  const cellSize = Math.max(tol * 2, 1e-3);

  // Union-Find over segment indices
  const parent = new Int32Array(segs.length);
  for (let i = 0; i < segs.length; i++) parent[i] = i;
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const p = parent[x];
      parent[x] = r;
      x = p;
    }
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  // Spatial endpoint hash per layer
  const buckets = new Map<string, number[]>();
  const addPoint = (idx: number, layer: string, x: number, y: number) => {
    const gx = Math.floor(x / cellSize);
    const gy = Math.floor(y / cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const key = `${layer}|${gx + dx}|${gy + dy}`;
        const list = buckets.get(key);
        if (list) {
          for (const other of list) {
            const os = segs[other];
            if (
              Math.hypot(os.x1 - x, os.y1 - y) <= tol ||
              Math.hypot(os.x2 - x, os.y2 - y) <= tol
            ) {
              union(idx, other);
            }
          }
        }
      }
    }
    const homeKey = `${layer}|${gx}|${gy}`;
    const home = buckets.get(homeKey);
    if (home) home.push(idx);
    else buckets.set(homeKey, [idx]);
  };

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const lenM = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * scale;
    // Ignore tiny hatching / detail ticks (< 0.15m)
    if (lenM < 0.15) continue;
    addPoint(i, s.layer.toLowerCase(), s.x1, s.y1);
    addPoint(i, s.layer.toLowerCase(), s.x2, s.y2);
  }

  // Aggregate clusters
  const clusters = new Map<
    number,
    { minX: number; maxX: number; minY: number; maxY: number; count: number; layer: string; totalLen: number }
  >();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (len * scale < 0.15) continue;
    const root = find(i);
    const c = clusters.get(root);
    if (!c) {
      clusters.set(root, {
        minX: Math.min(s.x1, s.x2),
        maxX: Math.max(s.x1, s.x2),
        minY: Math.min(s.y1, s.y2),
        maxY: Math.max(s.y1, s.y2),
        count: 1,
        layer: s.layer,
        totalLen: len,
      });
    } else {
      c.minX = Math.min(c.minX, s.x1, s.x2);
      c.maxX = Math.max(c.maxX, s.x1, s.x2);
      c.minY = Math.min(c.minY, s.y1, s.y2);
      c.maxY = Math.max(c.maxY, s.y1, s.y2);
      c.count += 1;
      c.totalLen += len;
    }
  }

  const out: RawCadBox[] = [];
  for (const c of clusters.values()) {
    const w = c.maxX - c.minX;
    const h = c.maxY - c.minY;
    const wM = w * scale;
    const hM = h * scale;
    // Require at least 3 connected lines (e.g. rectangle/U-machine/room) with realistic physical footprint
    if (c.count >= 3 && Math.max(wM, hM) >= 0.45 && Math.min(wM, hM) >= 0.25) {
      out.push({
        cx: (c.minX + c.maxX) / 2,
        cy: (c.minY + c.maxY) / 2,
        w,
        h,
        rotationDeg: 0,
        layer: c.layer,
        source: 'line_cluster',
      });
    } else if (c.count <= 2 && /conv|belt|roller|سير|ناقل/i.test(c.layer) && Math.max(wM, hM) >= 1.2) {
      out.push({
        cx: (c.minX + c.maxX) / 2,
        cy: (c.minY + c.maxY) / 2,
        w: Math.max(w, 0.85 / scale),
        h: Math.max(h, 0.85 / scale),
        rotationDeg: 0,
        layer: c.layer,
        source: 'line_conveyor',
      });
    }
  }
  return out;
}

/**
 * Removes redundant nested detail polylines inside a single machine footprint and duplicate double-line boxes,
 * preserving useful labels from child entities.
 */
export function deduplicateNestedCadBoxes(boxes: RawCadBox[], scaleToMeters: number): RawCadBox[] {
  if (boxes.length <= 1) return boxes;
  const scale = scaleToMeters > 0 ? scaleToMeters : 1;

  // Filter out microscopic hardware/bolt geometry (< 0.30m on both axes)
  const sized = boxes.filter((b) => {
    const wM = b.w * scale;
    const hM = b.h * scale;
    return Math.max(wM, hM) >= 0.4 && Math.min(wM, hM) >= 0.22;
  });

  // Sort largest area first so parent machine footprints keep children merged
  const sorted = [...sized].sort((a, b) => b.w * b.h - a.w * a.h);
  const kept: RawCadBox[] = [];

  for (const cand of sorted) {
    const cMinX = cand.cx - cand.w / 2;
    const cMaxX = cand.cx + cand.w / 2;
    const cMinY = cand.cy - cand.h / 2;
    const cMaxY = cand.cy + cand.h / 2;
    const cArea = Math.max(1e-6, cand.w * cand.h);

    let absorbed = false;
    for (const parent of kept) {
      const pWm = parent.w * scale;
      const pHm = parent.h * scale;
      const pAreaM2 = pWm * pHm;

      // Never absorb machines inside huge room/zone/building footprints (> 20 m²)
      if (pAreaM2 > 22) continue;

      const pMinX = parent.cx - parent.w / 2;
      const pMaxX = parent.cx + parent.w / 2;
      const pMinY = parent.cy - parent.h / 2;
      const pMaxY = parent.cy + parent.h / 2;

      const interW = Math.max(0, Math.min(cMaxX, pMaxX) - Math.max(cMinX, pMinX));
      const interH = Math.max(0, Math.min(cMaxY, pMaxY) - Math.max(cMinY, pMinY));
      const interArea = interW * interH;

      // If candidate is >= 80% inside parent machine/equipment box, merge label & skip duplicate
      if (interArea / cArea >= 0.8) {
        if (!parent.label && cand.label) {
          parent.label = cand.label;
        }
        absorbed = true;
        break;
      }
    }
    if (!absorbed) kept.push({ ...cand });
  }
  return kept;
}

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
  isColumn?: boolean;
  zoneType?: ZoneType;
} {
  const combined = `${label} ${layer}`.toLowerCase();
  const maxDim = Math.max(wM, hM);
  const minDim = Math.max(0.05, Math.min(wM, hM));
  const aspect = maxDim / minDim;

  // Structural columns
  if (
    (/\b(?:cols?|columns?|pillars?|stanchions?|struct_col)\b|عمود|أعمدة/i.test(combined) && maxDim <= 1.4) ||
    (maxDim <= 0.75 && minDim >= 0.25 && aspect < 1.35 && /struct|grid|arch|wall/i.test(layer))
  ) {
    return {
      kind: 'buffer',
      category: 'buffer',
      color: '#475569',
      heightM: 6.5,
      isColumn: true,
    };
  }

  // Large floor zones
  if (
    /zone|area|storage|warehouse|supermarket|receiving|dispatch|shipping|aisle|office|qc_area|room|store|مخزن|سوبرماركت|شحن|ممر|مكتب|منطقة|استلام/i.test(
      combined
    ) ||
    (wM * hM > 26 && aspect < 3.6)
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
  if (/press|stamp|bend|punch|shear|brake|مكبس|تناي|ثني|مقص/i.test(combined)) {
    return { kind: 'machine', category: 'hydraulic_press', color: '#B91C1C', heightM: 2.4 };
  }
  if (/weld|spot|arc|لحام/i.test(combined)) {
    return { kind: 'machine', category: 'welding_machine', color: '#EA580C', heightM: 2.1 };
  }
  if (/cnc|mill|lathe|drill|cut|laser|مخرط|فريز|ليزر|تقطيع/i.test(combined)) {
    return { kind: 'machine', category: 'cnc_machine', color: '#1D4ED8', heightM: 2.2 };
  }
  if (/inject|mold|حقن/i.test(combined)) {
    return { kind: 'machine', category: 'injection_molding', color: '#0284C7', heightM: 2.2 };
  }
  if (/paint|coat|oven|spray|دهان|فرن|طلاء/i.test(combined)) {
    return { kind: 'machine', category: 'painting_equipment', color: '#D97706', heightM: 2.5 };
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

export function buildProjectFromCadGeometry(params: {
  name: string;
  rawBoxes: RawCadBox[];
  rawTexts: RawCadText[];
  unitScaleToMeters: number;
  detectedUnit: CadImportSummary['detectedUnit'];
  format: CadImportSummary['format'];
  invertY?: boolean;
  explicitHallDims?: { lengthM: number; widthM: number };
  extraNotesAr?: string[];
  extraNotesEn?: string[];
  dwgVersion?: string;
  engineLabel?: string;
  allowTextOnlyFallback?: boolean;
}): CadImportSummary {
  const { name, rawTexts, unitScaleToMeters, detectedUnit, format } = params;
  const invertY = params.invertY ?? (format === 'dxf' || format === 'dwg');
  const base = createDesertAirCoolerProject();
  const now = new Date().toISOString();

  // Reject extreme stray outlier boxes far outside the main drawing cluster (common in AutoCAD files)
  let filteredInputBoxes = params.rawBoxes;
  if (params.rawBoxes.length >= 6 && !params.explicitHallDims) {
    const sortedXs = params.rawBoxes.map((b) => b.cx).sort((a, b) => a - b);
    const sortedYs = params.rawBoxes.map((b) => b.cy).sort((a, b) => a - b);
    const q1x = sortedXs[Math.floor(sortedXs.length * 0.25)];
    const q3x = sortedXs[Math.floor(sortedXs.length * 0.75)];
    const q1y = sortedYs[Math.floor(sortedYs.length * 0.25)];
    const q3y = sortedYs[Math.floor(sortedYs.length * 0.75)];
    const iqrX = Math.max(q3x - q1x, 1e-3);
    const iqrY = Math.max(q3y - q1y, 1e-3);
    const padX = Math.max(iqrX * 4.5, iqrY * 2.5);
    const padY = Math.max(iqrY * 4.5, iqrX * 2.5);
    const inliers = params.rawBoxes.filter(
      (b) =>
        b.cx >= q1x - padX &&
        b.cx <= q3x + padX &&
        b.cy >= q1y - padY &&
        b.cy <= q3y + padY
    );
    if (inliers.length >= 2) {
      filteredInputBoxes = inliers;
    }
  }

  // Compute global bounds across all boxes (and texts if no boxes)
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of filteredInputBoxes) {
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
    throw new Error(
      'لم يتم العثور على أي عناصر هندسية أو نصوص صالحة داخل الملف. تأكد أن المخطط غير فارغ أو محمي.'
    );
  }

  // Auto-detect mm/cm if raw span looks gigantic while scale was 1
  let scale = unitScaleToMeters > 0 ? unitScaleToMeters : 1;
  let unit = detectedUnit;
  const spanRaw = Math.max(maxX - minX, maxY - minY);
  if (scale === 1 && !params.explicitHallDims && spanRaw > 250) {
    if (spanRaw > 2500) {
      scale = 0.001;
      unit = 'mm';
    } else {
      scale = 0.01;
      unit = 'cm';
    }
  }
  // Secondary guard: if span in meters still exceeds 260m (e.g. mm drawing tagged as meters), normalize cleanly
  if (spanRaw * scale > 260 && scale === 1 && !params.explicitHallDims) {
    scale = 0.001;
    unit = 'mm';
  }

  // Deduplicate nested detail boxes & filter tiny screws/hardware
  const rawBoxes = deduplicateNestedCadBoxes(filteredInputBoxes, scale);

  const marginM = 2.0;
  const rawSpanXM = (maxX - minX) * scale;
  const rawSpanYM = (maxY - minY) * scale;

  // Identify outer building boundary wall / paper frame
  const boundaryIndices = new Set<number>();
  if (rawBoxes.length >= 2) {
    rawBoxes.forEach((b, i) => {
      const bw = b.w * scale;
      const bh = b.h * scale;
      const isWallLayer = /wall|bound|hall|floor|building|perimeter|border|frame|title|حائط|صالة|مبنى/i.test(
        `${b.layer} ${b.label || ''}`
      );
      if (
        (isWallLayer && bw >= rawSpanXM * 0.65 && bh >= rawSpanYM * 0.65) ||
        (bw >= rawSpanXM * 0.85 && bh >= rawSpanYM * 0.85)
      ) {
        boundaryIndices.add(i);
      }
    });
  }

  const hallLengthM = params.explicitHallDims
    ? Math.max(12, Math.min(200, Math.ceil(params.explicitHallDims.lengthM)))
    : Math.max(16, Math.min(180, Math.ceil(rawSpanXM + marginM * 2)));
  const hallWidthM = params.explicitHallDims
    ? Math.max(10, Math.min(150, Math.ceil(params.explicitHallDims.widthM)))
    : Math.max(12, Math.min(140, Math.ceil(rawSpanYM + marginM * 2)));

  // Uniform fit-scale so oversized CAD drawings scale proportionally instead of clamping onto walls
  const useDirectHallCoords =
    Boolean(params.explicitHallDims) &&
    minX >= -0.5 &&
    minY >= -0.5 &&
    maxX <= hallLengthM + 1 &&
    maxY <= hallWidthM + 1;

  const usableW = Math.max(8, hallLengthM - marginM * 2);
  const usableH = Math.max(6, hallWidthM - marginM * 2);
  const fitScale = useDirectHallCoords
    ? 1
    : Math.min(
        1,
        rawSpanXM > usableW ? usableW / rawSpanXM : 1,
        rawSpanYM > usableH ? usableH / rawSpanYM : 1
      );
  const effectiveScale = scale * fitScale;

  const mapX = (x: number) =>
    useDirectHallCoords ? x : (x - minX) * effectiveScale + marginM;
  const mapZ = (y: number) =>
    useDirectHallCoords
      ? y
      : invertY
      ? (maxY - y) * effectiveScale + marginM
      : (y - minY) * effectiveScale + marginM;

  const usefulTexts = rawTexts.filter((t) => !isLikelyTitleBlockText(t.text));

  // Attach nearest CAD text labels to boxes
  const usedTextIdx = new Set<number>();
  const boxesWithLabels = rawBoxes
    .filter((_, idx) => !boundaryIndices.has(idx))
    .map((b) => {
      let label = (b.label || '').trim();
      const bxM = Math.max(0.6, Math.min(hallLengthM - 0.6, mapX(b.cx)));
      const bzM = Math.max(0.6, Math.min(hallWidthM - 0.6, mapZ(b.cy)));
      const bwM = Math.max(0.45, b.w * effectiveScale);
      const bhM = Math.max(0.4, b.h * effectiveScale);

      if (!label) {
        let bestDist = Math.max(3.5, Math.hypot(bwM, bhM) * 0.9);
        let bestIdx = -1;
        usefulTexts.forEach((t, ti) => {
          if (usedTextIdx.has(ti)) return;
          const txM = mapX(t.x);
          const tzM = mapZ(t.y);
          const d = Math.hypot(txM - bxM, tzM - bzM);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = ti;
          }
        });
        if (bestIdx >= 0) {
          usedTextIdx.add(bestIdx);
          label = usefulTexts[bestIdx].text;
        }
      }
      return { ...b, label, bxM, bzM, bwM, bhM };
    });

  const zones: FactoryZone[] = [];
  const columns: StructuralColumn[] = [];
  const layoutObjects: LayoutObject[] = [];
  const machineItems: Array<{ obj: LayoutObject; cx: number; cz: number }> = [];
  let machineIdx = 1;
  let convIdx = 1;
  let rackIdx = 1;

  for (const item of boxesWithLabels.slice(0, 120)) {
    const cls = classifyCadItem(item.label || '', item.layer, item.bwM, item.bhM);
    if (cls.isColumn) {
      columns.push({
        id: uid('col'),
        label: item.label || `C${columns.length + 1}`,
        x: Number(item.bxM.toFixed(2)),
        z: Number(item.bzM.toFixed(2)),
        width: Math.max(0.3, Math.min(1.0, Number(item.bwM.toFixed(2)))),
        depth: Math.max(0.3, Math.min(1.0, Number(item.bhM.toFixed(2)))),
      });
      continue;
    }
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
        color:
          cls.zoneType === 'raw_storage'
            ? '#10B981'
            : cls.zoneType === 'finished_storage'
            ? '#3B82F6'
            : cls.zoneType === 'forklift_aisle'
            ? '#F59E0B'
            : '#94A3B8',
        locked: false,
        visible: true,
      });
      continue;
    }

    const isVert = item.bhM > item.bwM * 1.15;
    const lenM = Math.max(0.6, Math.min(35, Number((isVert ? item.bhM : item.bwM).toFixed(2))));
    const widM = Math.max(0.5, Math.min(16, Number((isVert ? item.bwM : item.bhM).toFixed(2))));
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

  // If drawing had real spatial text labels (e.g. annotated CAD floorplan with only lines/text)
  // place stations at their ACTUAL text coordinates — never fabricate fake generic boxes!
  if (machineItems.length === 0 && usefulTexts.length > 0 && params.allowTextOnlyFallback !== false) {
    for (const txt of usefulTexts.slice(0, 24)) {
      const cx = Math.max(1.5, Math.min(hallLengthM - 1.5, mapX(txt.x)));
      const cz = Math.max(1.5, Math.min(hallWidthM - 1.5, mapZ(txt.y)));
      const cls = classifyCadItem(txt.text, txt.layer, 2.0, 1.5);
      if (cls.isZone) {
        zones.push({
          id: uid('zone'),
          name: txt.text,
          type: cls.zoneType || 'safety',
          position: { x: Number(cx.toFixed(2)), y: 0, z: Number(cz.toFixed(2)) },
          dimensions: { length: 4.5, width: 3.5 },
          rotationDeg: 0,
          color: cls.zoneType === 'raw_storage' ? '#10B981' : '#3B82F6',
          locked: false,
          visible: true,
        });
        continue;
      }
      const obj: LayoutObject = {
        id: uid('obj'),
        name: txt.text,
        kind: cls.kind === 'conveyor' ? 'conveyor' : cls.kind,
        category: cls.category,
        templateId: `cad_${cls.category}`,
        connectedToIds: [],
        geometry: {
          position: { x: Number(cx.toFixed(2)), y: 0, z: Number(cz.toFixed(2)) },
          dimensions: { length: 2.0, width: 1.5, height: cls.heightM },
          rotationDeg: 0,
          clearanceM: 0.45,
        },
        operations: {
          processingTimeSec: cls.kind === 'conveyor' ? 0 : 40,
          setupTimeSec: 0,
          loadingTimeSec: cls.kind === 'conveyor' ? 0 : 3,
          unloadingTimeSec: cls.kind === 'conveyor' ? 0 : 3,
          capacity: 1,
          availability: 0.97,
          requiredOperators: cls.kind === 'machine' || cls.kind === 'workstation' ? 1 : 0,
          mtbfSec: 18000,
          mttrSec: 360,
        },
        rendering: { color: cls.color, visible: true, locked: false, layer: 'equipment' },
      };
      layoutObjects.push(obj);
      if (cls.kind === 'machine' || cls.kind === 'workstation') {
        machineItems.push({ obj, cx, cz });
      }
    }
  }

  if (layoutObjects.length === 0 && zones.length === 0) {
    throw new Error(
      'لم يتم استخراج أي ماكينات أو مناطق واضحة من هذا الملف (قد يكون ملفاً ممسوحاً ضوئياً أو فارغاً). فعّل مفتاح Gemini Vision من الإعدادات لقراءة المخطط بصرياً بدقة.'
    );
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
      position: {
        x: Number(m.cx.toFixed(2)),
        y: 0,
        z: Number(Math.min(hallWidthM - 0.8, m.cz + 1.35).toFixed(2)),
      },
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
    description: `Imported from ${format.toUpperCase()} layout (${machineItems.length} machines, ${conveyors.length} conveyors, ${zones.length} zones).`,
    createdAt: now,
    updatedAt: now,
    factory: {
      ...base.factory,
      name,
      lengthM: hallLengthM,
      widthM: hallWidthM,
      heightM: 6.5,
      zones,
      columns,
    },
    layoutObjects,
    stages,
    workers,
    products: [product],
    scenarios: [],
    lastSimulationResult: undefined,
  };

  // Run 1-pass auto-fix so imported layout starts with 0 validation errors
  const project = autoFixProjectIssues(rawProject);

  const notesAr = [
    `تم استيراد المخطط الهندسي (${format.toUpperCase()}) بنجاح — أبعاد الصالة: ${project.factory.lengthM}م × ${project.factory.widthM}م (الوحدة: ${unit}).`,
    `تم بناء ${machineItems.length} ماكينة/مرحلة، ${conveyors.length} سيور ناقلة، ${zones.length} مناطق${columns.length > 0 ? `، ${columns.length} أعمدة إنشائية` : ''} في 2D و 3D جاهزة للتجوّل والمحاكاة.`,
    ...(params.extraNotesAr || []),
  ];
  const notesEn = [
    `Imported ${format.toUpperCase()} engineering layout — Hall: ${project.factory.lengthM}m × ${project.factory.widthM}m (unit: ${unit}).`,
    `Built ${machineItems.length} machines/stages, ${conveyors.length} conveyors, ${zones.length} zones${columns.length > 0 ? `, ${columns.length} structural columns` : ''} in 2D & 3D, ready for walkthrough and simulation.`,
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
    engineLabel: params.engineLabel,
    notesAr,
    notesEn,
  };
}

/**
 * Parses a standard ASCII AutoCAD DXF drawing into a live 2D + 3D simulatable ProjectData.
 * Reads $INSUNITS, LWPOLYLINE, POLYLINE, LINE clusters, CIRCLE, INSERT (blocks), and TEXT/MTEXT labels.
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
  const rawSegments: RawCadSegment[] = [];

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
          label: decodeAutocadText(blockName.replace(/[_-]+/g, ' ')),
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
        } else {
          rawSegments.push({ x1, y1, x2, y2, layer });
        }
      }
    } else if (entityType === 'TEXT' || entityType === 'MTEXT' || entityType === 'ATTRIB') {
      const x = Number(props.find((x) => x.code === 10)?.val);
      const y = Number(props.find((x) => x.code === 20)?.val);
      const txt = decodeAutocadText(
        props
          .filter((x) => x.code === 1 || x.code === 3)
          .map((x) => x.val)
          .join('')
      );
      if (Number.isFinite(x) && Number.isFinite(y) && txt) {
        rawTexts.push({ x, y, text: txt, layer });
      }
    }
  }

  if (rawSegments.length >= 3) {
    rawBoxes.push(...clusterLineSegmentsToBoxes(rawSegments, scale));
  }

  const cleanName = fileName.replace(/\.(dxf|dwg|svg)$/i, '').trim() || 'CAD Factory Layout';
  return buildProjectFromCadGeometry({
    name: cleanName,
    rawBoxes,
    rawTexts,
    unitScaleToMeters: scale,
    detectedUnit: unit,
    format: 'dxf',
    invertY: true,
    engineLabel: 'CAD DXF Importer',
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

  // Scale SVG pixels into realistic factory meters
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
    invertY: false,
    engineLabel: 'CAD SVG Importer',
  });
}

/**
 * Legacy synchronous binary DWG header inspector (retained for backwards compatibility in tests).
 * Live UI uses real GNU LibreDWG WASM parser (`parseDwgBinaryToProject` in `dwgRealParser.ts`).
 */
export function inspectDwgBinaryToProject(
  bytes: Uint8Array,
  fileName = 'DWG Factory Layout'
): CadImportSummary {
  const header = new TextDecoder('ascii', { fatal: false }).decode(bytes.slice(0, 6));
  const dwgVersion = DWG_VERSION_MAP[header] || (header.startsWith('AC10') ? `AutoCAD (${header})` : 'Binary CAD');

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
  });
}

export interface GeminiVisionLayoutPayload {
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
}

/**
 * Shared high-accuracy Gemini Vision / Multimodal PDF & Blueprint extractor with automatic model failover.
 * Supports image/png, image/jpeg, image/webp, AND native application/pdf inlineData.
 */
export async function callGeminiLayoutVision(params: {
  apiKey: string;
  model?: string;
  fallbackModels?: string[];
  prompt: string;
  attachments: Array<{ mimeType: string; data: string }>;
}): Promise<{
  ok: boolean;
  data?: GeminiVisionLayoutPayload;
  modelUsed?: string;
  errorMessage?: string;
}> {
  const key = params.apiKey.trim();
  if (!key) {
    return { ok: false, errorMessage: 'Missing Gemini API key.' };
  }

  const rawCandidates = [
    params.model || '',
    ...(params.fallbackModels || []),
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-1.5-pro',
  ]
    .map((m) => m.trim().replace(/^models\//, ''))
    .filter(Boolean);
  const candidates = Array.from(new Set(rawCandidates));

  let lastErr = 'Gemini API request failed.';
  for (const modelId of candidates) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelId
      )}:generateContent?key=${encodeURIComponent(key)}`;

      const parts: Array<Record<string, unknown>> = [{ text: params.prompt }];
      for (const att of params.attachments) {
        if (att.data) {
          parts.push({ inlineData: { mimeType: att.mimeType, data: att.data } });
        }
      }

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: { temperature: 0.15, responseMimeType: 'application/json' },
        }),
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        let detail = `HTTP ${resp.status}`;
        try {
          const j = JSON.parse(errBody) as { error?: { message?: string } };
          if (j.error?.message) detail = j.error.message;
        } catch {
          // ignore
        }
        lastErr = `${modelId}: ${detail}`;
        if (resp.status === 401 || resp.status === 403) {
          return { ok: false, errorMessage: lastErr };
        }
        continue;
      }

      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('\n')
        .trim();
      const cleaned = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      const jsonStr = firstBrace >= 0 && lastBrace > firstBrace ? cleaned.slice(firstBrace, lastBrace + 1) : cleaned;
      const parsed = JSON.parse(jsonStr) as GeminiVisionLayoutPayload;

      if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
        return { ok: true, data: parsed, modelUsed: modelId };
      }
      lastErr = `${modelId}: لم يعثر الموديل على عناصر ماكينات واضحة في المخطط.`;
    } catch (err) {
      lastErr = `${modelId}: ${err instanceof Error ? err.message : 'Network/parse error'}`;
    }
  }

  return { ok: false, errorMessage: lastErr };
}

/**
 * High-resolution blueprint encoder (up to 2048px) so Gemini Vision can read crisp CAD labels & dimensions.
 */
export async function encodeBlueprintImageHighRes(
  file: File,
  maxDim = 2048
): Promise<{ base64Data: string; mimeType: string; width: number; height: number }> {
  const dataUrl: string = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('فشل قراءة ملف الصورة'));
    reader.readAsDataURL(file);
  });

  const img: HTMLImageElement = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('تعذّر فك تشفير الصورة المرفوعة'));
    el.src = dataUrl;
  });

  const ratio = img.width > 0 && img.height > 0 ? img.width / img.height : 1.4;
  const targetW =
    Math.max(img.width, img.height) <= maxDim
      ? img.width
      : ratio >= 1
      ? maxDim
      : Math.max(128, Math.round(maxDim * ratio));
  const targetH =
    Math.max(img.width, img.height) <= maxDim
      ? img.height
      : ratio >= 1
      ? Math.max(128, Math.round(maxDim / ratio))
      : maxDim;

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      base64Data: dataUrl.split(',')[1] || '',
      mimeType: file.type || 'image/jpeg',
      width: img.width,
      height: img.height,
    };
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);
  const outUrl = canvas.toDataURL('image/jpeg', 0.9);
  return {
    base64Data: outUrl.split(',')[1] || '',
    mimeType: 'image/jpeg',
    width: targetW,
    height: targetH,
  };
}

export function buildBlueprintVisionPrompt(contextText: string): string {
  return `You are a Principal Industrial Architect digitizing a REAL factory layout drawing/blueprint into exact 2D/3D coordinates.
CRITICAL ACCURACY RULES:
1. Read EVERY visible wall dimension, room/zone label, machine/station block, conveyor belt, storage rack/supermarket, and aisle ONLY from what is ACTUALLY drawn in this file.
2. NEVER invent generic stations that do not exist in the drawing. Preserve exact Arabic or English labels written on the drawing.
3. Coordinate system: origin (0, 0) is TOP-LEFT corner of the factory hall; +cx goes RIGHT (0..lengthM); +cy goes DOWN (0..widthM). All units in METERS.
4. Preserve the exact spatial arrangement (straight line, U-shape, L-shape, parallel lines, separate departments, columns, aisles) matching the visual layout!
5. Estimate realistic factory hall lengthM (12..180) and widthM (10..120) from any printed dimensions/scale bar, or proportional to standard equipment sizes (machine ~2m, aisle ~3m).
6. Return STRICT RAW JSON ONLY (no markdown, no explanation):
{
  "factoryName": "string (title from drawing or filename)",
  "lengthM": number,
  "widthM": number,
  "items": [
    {
      "label": "Exact machine/zone/conveyor name from drawing",
      "layer": "press|welder|cnc|robot|injection|paint|pack|test|assembly|conveyor|roller_conveyor|rack|forklift|zone_raw|zone_fg|zone_dispatch|zone_receiving|zone_aisle|column",
      "cx": number,
      "cy": number,
      "w": number,
      "h": number,
      "rotationDeg": 0
    }
  ]
}
Context & hints: ${contextText}`;
}

/**
 * Converts an uploaded factory floorplan blueprint image (PNG/JPG/WebP) into a live 2D + 3D ProjectData.
 * Uses high-res Gemini Vision (up to 2048px) with model failover. Never silently hallucinates fake layouts when offline.
 */
export async function parseBlueprintImageToProject(params: {
  fileName: string;
  base64Data: string;
  mimeType: string;
  userNote?: string;
  apiKey?: string;
  model?: string;
  fallbackModels?: string[];
}): Promise<CadImportSummary> {
  const cleanName = params.fileName.replace(/\.(png|jpe?g|webp|bmp)$/i, '').trim() || 'Blueprint Factory';

  if (!params.apiKey?.trim()) {
    throw new Error(
      'قراءة صور المخططات (PNG/JPG) بدقة حقيقية تحتاج تفعيل مفتاح Gemini API (مجاني من AI Studio) من زر الإعدادات بالأعلى، أو ارفع ملف AutoCAD بصيغة DWG/DXF/SVG للقراءة الهندسية المباشرة بدون إنترنت.'
    );
  }

  const vision = await callGeminiLayoutVision({
    apiKey: params.apiKey,
    model: params.model,
    fallbackModels: params.fallbackModels,
    prompt: buildBlueprintVisionPrompt(params.userNote || params.fileName),
    attachments: [{ mimeType: params.mimeType || 'image/jpeg', data: params.base64Data }],
  });

  if (!vision.ok || !vision.data) {
    throw new Error(
      `تعذّر تحليل صورة المخطط عبر Gemini Vision (${vision.errorMessage || 'خطأ غير معروف'}). تأكد من صحة مفتاح Gemini API والموديل المختار في الإعدادات.`
    );
  }

  const parsed = vision.data;
  const rawBoxes: RawCadBox[] = (parsed.items || [])
    .filter((it) => Number.isFinite(Number(it.cx)) && Number.isFinite(Number(it.cy)))
    .map((it) => ({
      cx: Number(it.cx),
      cy: Number(it.cy),
      w: Math.max(0.5, Number(it.w) || 2.0),
      h: Math.max(0.45, Number(it.h) || 1.4),
      rotationDeg: Number(it.rotationDeg) || 0,
      layer: it.layer || 'machine',
      label: it.label || '',
      source: 'vision_ai' as const,
    }));

  if (rawBoxes.length === 0) {
    throw new Error('لم يجد Gemini Vision عناصر واضحة في الصورة. جرّب رفع صورة أوضح أو ملف DWG/DXF/PDF.');
  }

  return buildProjectFromCadGeometry({
    name: (parsed.factoryName || cleanName).trim(),
    rawBoxes,
    rawTexts: [],
    unitScaleToMeters: 1,
    detectedUnit: 'm',
    format: 'blueprint_image',
    invertY: false,
    explicitHallDims:
      Number.isFinite(Number(parsed.lengthM)) && Number.isFinite(Number(parsed.widthM))
        ? { lengthM: Number(parsed.lengthM), widthM: Number(parsed.widthM) }
        : undefined,
    engineLabel: `Gemini Vision (${vision.modelUsed})`,
    extraNotesAr: [
      `تمت قراءة صورة المخطط بدقة عالية عبر ${vision.modelUsed} واستخراج ${rawBoxes.length} عنصر فعلي كما هو مرسوم في الصورة.`,
    ],
    extraNotesEn: [
      `Reconstructed ${rawBoxes.length} real elements directly from high-resolution blueprint via ${vision.modelUsed}.`,
    ],
  });
}
