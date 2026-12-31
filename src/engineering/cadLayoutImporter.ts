import {
  EquipmentCategory,
  FactoryBlueprintUnderlay,
  FactoryZone,
  LayoutObject,
  LayoutObjectKind,
  ProductionLine,
  ProductionStage,
  ProjectData,
  StructuralColumn,
  WorkerDefinition,
  ZoneType,
} from '../types/project';
import { createDesertAirCoolerProject } from '../data/sampleProject';
import { autoFixProjectIssues } from '../simulation/autoWire';
import { uid } from '../utils/units';
import { sha256HexSync } from '../utils/appVersion';

export type CadUnitOption = 'auto' | 'm' | 'cm' | 'mm' | 'in' | 'ft';

export class LocalizedCadError extends Error {
  readonly messageEn: string;
  readonly messageAr: string;

  constructor(messageEn: string, messageAr: string, language: 'en' | 'ar' = 'en') {
    super(language === 'ar' ? messageAr : messageEn);
    this.name = 'LocalizedCadError';
    this.messageEn = messageEn;
    this.messageAr = messageAr;
  }
}

export function formatCadErrorMessage(err: unknown, isAr: boolean): string {
  if (err instanceof LocalizedCadError) {
    return isAr ? err.messageAr : err.messageEn;
  }
  if (err instanceof Error) return err.message;
  return isAr ? 'خطأ غير معروف' : 'Unknown error';
}

export interface CadImportDropReport {
  rawCandidateCount: number;
  placedCount: number;
  droppedTooSmallCount: number;
  mergedDuplicateCount: number;
  cappedCount: number;
  boundaryRemovedCount: number;
  hasSevereDrop: boolean;
}

export interface CadImportSummary {
  format: 'dxf' | 'svg' | 'dwg' | 'pdf' | 'blueprint_image' | 'ai_master_plan';
  project: ProjectData;
  detectedUnit: 'm' | 'cm' | 'mm' | 'in' | 'ft';
  unitSource?: 'override' | 'header' | 'inferred';
  unitWasGuessed?: boolean;
  requiresUnitConfirmation?: boolean;
  unscaledLayout?: boolean;
  assumedScaleDescEn?: string;
  assumedScaleDescAr?: string;
  unresolvedBlockRefs?: string[];
  unclassifiedEntities?: string[];
  entityCount: number;
  machineCount: number;
  conveyorCount: number;
  zoneCount: number;
  dropReport?: CadImportDropReport;
  hasSevereDrop?: boolean;
  dwgVersion?: string;
  engineLabel?: string;
  notesAr: string[];
  notesEn: string[];
  warningsAr?: string[];
  warningsEn?: string[];
}

/**
 * Item 15: Layers representing hatch, fill, dimensions, annotations, borders, or viewports
 * must never be promoted into placed floor equipment.
 */
export const NON_EQUIPMENT_CAD_LAYER_RE =
  /(?:^|[\s_\-/])(?:hatch(?:es|ing)?|fill(?:s|ed)?|solid(?:_?fill)?|patt(?:ern)?|annot(?:ation)?s?|dims?|dimensions?|defpoints|viewports?|title\s*block|titleblock|border|frame|notes?|legend|grid(?:line)?s?|axis|center(?:line)?s?|construction|hidden|xref)(?:$|[\s_\-/])/i;

export const NON_EQUIPMENT_DXF_ENTITY_TYPES = new Set([
  'HATCH',
  'SOLID',
  '3DFACE',
  'DIMENSION',
  'LEADER',
  'MLEADER',
  'MULTILEADER',
  'VIEWPORT',
  'XLINE',
  'RAY',
  'POINT',
  'WIPEOUT',
  'IMAGE',
]);

export function isNonEquipmentCadLayer(layer: string): boolean {
  const clean = (layer || '').trim();
  if (!clean || clean === '0') return false;
  return NON_EQUIPMENT_CAD_LAYER_RE.test(clean);
}

export interface RawCadBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotationDeg: number;
  layer: string;
  label?: string;
  source:
    | 'polyline'
    | 'insert'
    | 'circle'
    | 'line_conveyor'
    | 'line_cluster'
    | 'svg_rect'
    | 'pdf_vector'
    | 'semantic_text'
    | 'vision_ai';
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

const SHX_ARABIC_FIXES: Array<[RegExp, string]> = [
  [/بتاكم\s+ريرادا\s+و\s+بمابم/g, 'مكاتب إدارية ومعامل'],
  [/بتاكم\s+ريرادا/g, 'مكاتب إدارية'],
  [/بزنم\s+بينرزيم/g, 'مخزن ميزانين'],
  [/ربيم\s+بزنم/g, 'مخزن'],
  [/بمعم\s+ةويج|ةويج\s+بمعم/g, 'معمل جودة'],
  [/تعيياع/g, 'تعبئة'],
  [/ةعاتا/g, 'إدارة'],
  [/بزنم/g, 'مخزن'],
  [/نزخم/g, 'مخزن'],
  [/بتكم/g, 'مكتب'],
  [/لمعم/g, 'معمل'],
  [/سبكم/g, 'مكبس'],
  [/ماحل/g, 'لحام'],
];

/**
 * Cleans AutoCAD / PDF text labels and repairs reversed/legacy SHX Arabic industrial words.
 */
export function cleanAndFixCadLabel(raw: string): string {
  let s = decodeAutocadText(raw);
  if (!s) return '';
  for (const [re, replacement] of SHX_ARABIC_FIXES) {
    s = s.replace(re, replacement);
  }
  return s.replace(/\s+/g, ' ').trim();
}

const TITLE_BLOCK_RE =
  /^(?:scale|date|drawn\s*by|checked\s*by|approved|rev\.?|revision|sheet|dwg\s*no|drawing\s*no|project\s*no|title|notes?|legend|north|area\s*=|copyright|confidential|projection|part\s*no|مقياس|التاريخ|رسم|مراجعة|لوحة|رقم اللوحة)\b/i;

const CAD_ENTITY_OR_CALLOUT_RE =
  /(?:polyline\s+outline|outline\s+of\s+separate\s+entities|separate\s+entities|lwpolyline|3dface|mtext|title\s*block|drawing\s*no|approved\s+by|checked\s+by|drawn\s+by|\/\/\s*design\s+intent|design\s+intent|mag\s+volvo|\b(?:hatch|spline|ellipse|viewport|defpoints)\b)/i;

export function isLikelyTitleBlockText(text: string): boolean {
  const t = cleanAndFixCadLabel(text);
  if (!t || t.length > 70) return true;
  // Pure dimension numbers (supports dot or comma decimals, optional units)
  if (/^\d+(?:[.,]\d+)?(?:\s*(?:mm|cm|m|m2|m²|in|ft))?$/i.test(t)) return true;
  // Standalone electrical power annotations like "10KW", "(82KW)", "(82.8KW)", "(220KW)"
  if (/^\(?\s*\d+(?:[.,]\d+)?\s*k?w\s*\)?$/i.test(t)) return true;
  // Grid bubble / drawing reference codes like A, B, 1, 2, CM-16, A-01
  if (/^[A-Z]?\d{1,2}$/i.test(t)) return true;
  if (/^[A-Z]{1,3}-\d{1,3}$/i.test(t)) return true;
  // Comment-prefixed or slash callouts like "// Design Intent"
  if (/^\/\//.test(t)) return true;
  // Pure single CJK character or punctuation noise
  if (/^[\u4e00-\u9fff\s]{1,12}$/.test(t)) return true;
  // Prose sentences / question notes / commentary annotations (e.g. "Jen teksto simpla, cxu ne?")
  if (/[?!؟]/.test(t)) return true;
  if (
    /[,;]/.test(t) &&
    t.split(/\s+/).length >= 3 &&
    !/(?:press|weld|cnc|mill|lathe|oven|paint|epoxy|pack|test|qc|assembly|station|line|conveyor|belt|rack|warehouse|office|zone|bay|dock|ماكين|مكبس|لحام|خط|سير|مخزن|محط)/i.test(
      t
    )
  ) {
    return true;
  }
  if (TITLE_BLOCK_RE.test(t)) return true;
  if (CAD_ENTITY_OR_CALLOUT_RE.test(t)) return true;
  return false;
}

/**
 * Merges spatially adjacent multi-line CAD text fragments (e.g. "Aircooler components" + "warehouse",
 * "Air cooler" + "line 1", "Plastic" + "Warehouse", "Mc1000T/Heaters" + "(82KW)") into unified labels
 * at their true centroid coordinates, and deduplicates stacked identical micro-labels.
 */
export function mergeNearbyCadTexts(
  rawTexts: RawCadText[],
  maxGapX: number,
  maxGapY: number
): RawCadText[] {
  const cleaned = rawTexts
    .map((t) => ({ ...t, text: cleanAndFixCadLabel(t.text) }))
    .filter((t) => t.text.length > 0 && !isLikelyTitleBlockText(t.text));

  if (cleaned.length <= 1) return cleaned;

  // Sort top-to-bottom, left-to-right so multi-line phrases read naturally
  const sorted = [...cleaned].sort((a, b) => a.y - b.y || a.x - b.x);
  const used = new Uint8Array(sorted.length);
  const merged: RawCadText[] = [];

  const isContinuationFragment = (a: string, b: string): boolean => {
    const al = a.toLowerCase().trim();
    const bl = b.toLowerCase().trim();
    // Never merge two distinct machines, lines, racks, mixers, or electrical panels
    if (/\bmc\s*\d+/i.test(al) && /\bmc\s*\d+/i.test(bl)) return false;
    if (/\bline\s*\d/i.test(al) && /\bline\s*\d/i.test(bl)) return false;
    if (/\bline\s*\d/i.test(al) && !/^\(\d+/.test(bl)) return false;
    if (al === 'rack' || bl === 'rack' || al === 'mixer' || bl === 'mixer') return false;
    if (/welding|bending/i.test(bl) && !/^(?:front|rear|wave\s*guid|top\s*plate|motor\s*bracket)/i.test(al)) return false;
    if (/super\s*market|supermarket/i.test(al)) return false;
    if (/workshop|warehouse|ckd|printing|ميزانين|مخزن|مكاتب/i.test(al) && !/^(?:warehouse|good|\(\d+)/i.test(bl)) return false;
    if (/clarks?\s*room|raw\s*material|^raw$|^material$|^platform$/i.test(bl) && !/^raw$|^clarks?$/i.test(al)) return false;
    if (/^lv\s*panel|^p\.?f\s*panel|^transformer/i.test(al) && /^lv\s*panel|^p\.?f\s*panel|^transformer/i.test(bl)) return false;

    // Merge exact multi-line continuations ("finished good" + "warehouse", "Air cooler" + "supermarket", "Air cooler" + "line 1", etc.)
    if (/^(?:warehouse|good|super\s*market|supermarket|line\s*\d+|workshop|rest\s*room|entry|s\.?v|towers?\s*area|components|material|box\s*welding|edge\s*welding)$/i.test(bl)) {
      if (bl === 'warehouse' && !/(?:components|finished\s*good|plastic|aircooler|microwave)/i.test(al)) return false;
      if (bl === 'workshop' && !/(?:maintenance|molds)/i.test(al)) return false;
      if (bl === 'material' && al !== 'raw') return false;
      return true;
    }
    if (bl === 'room' && /^(?:clarks?|labor\s*rest|crushers?)$/i.test(al)) return true;
    if (/^(?:air\s*cooler|aircooler|microwave|sda\s*finished|plastic|finished\s*good|maintenance|molds|labor|data|production|clarks?|cooling|raw|front\s*(?:short|long)|rear\s*(?:short|long)|wave\s*guid)$/i.test(al)) {
      if (/^(?:good|warehouse|super\s*market|supermarket|line\s*\d+|workshop|room|rest\s*room|entry|s\.?v|towers?\s*area|components|material|box\s*welding|edge\s*welding)$/i.test(bl)) {
        return true;
      }
    }
    return false;
  };

  // Also support rotated vertical CAD labels where the second line sorts slightly earlier in X or Y
  // (e.g. "supermarket" at x=459 next to "Air cooler" at x=473 -> "Air cooler supermarket")
  const isReversedContinuation = (first: string, second: string): boolean => {
    const f = first.toLowerCase().trim();
    const s = second.toLowerCase().trim();
    if (/^super\s*market$|^supermarket$/i.test(f) && /^(?:air\s*cooler|aircooler|microwave)$/i.test(s)) return true;
    if (/^warehouse$/i.test(f) && /^(?:plastic|finished\s*good|aircooler\s*components|microwave\s*components)$/i.test(s)) return true;
    return false;
  };

  for (let i = 0; i < sorted.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const base = sorted[i];
    const parts: RawCadText[] = [base];

    for (let j = i + 1; j < sorted.length; j++) {
      if (used[j]) continue;
      const cand = sorted[j];
      const dx = Math.abs(cand.x - base.x);
      const dy = Math.abs(cand.y - base.y);

      // Deduplicate identical labels stacked almost on top of each other (e.g. 6x "Raw Material" 2pt apart)
      if (
        cand.text.toLowerCase() === base.text.toLowerCase() &&
        dx <= maxGapX * 0.45 &&
        dy <= maxGapY * 0.45 &&
        !/\bmc\s*\d+|rack|mixer/i.test(base.text)
      ) {
        used[j] = 1;
        continue;
      }

      const allowWideWarehouseJoin =
        /^warehouse$/i.test(cand.text) &&
        /(?:components|finished\s*good|plastic)/i.test(parts.map((p) => p.text).join(' ')) &&
        dx <= maxGapX * 3.8 &&
        dy <= maxGapY * 3.2;

      const joinedSoFar = parts.map((p) => p.text).join(' ');
      if (dx <= maxGapX && dy <= maxGapY && isReversedContinuation(joinedSoFar, cand.text)) {
        used[j] = 1;
        parts.unshift(cand);
      } else if (
        ((dx <= maxGapX && dy <= maxGapY) || allowWideWarehouseJoin) &&
        isContinuationFragment(joinedSoFar, cand.text)
      ) {
        used[j] = 1;
        parts.push(cand);
      }
    }

    const cx = parts.reduce((s, p) => s + p.x, 0) / parts.length;
    const cy = parts.reduce((s, p) => s + p.y, 0) / parts.length;
    const combinedText = parts
      .map((p) => p.text)
      .join(' ')
      // Clean repeated duplicate words like "Raw Material Raw Material"
      .replace(/\b(\w+(?:\s+\w+)?)\s+\1\b/gi, '$1')
      .replace(/\s+/g, ' ')
      .trim();

    if (combinedText && !isLikelyTitleBlockText(combinedText)) {
      merged.push({ x: cx, y: cy, text: combinedText, layer: base.layer });
    }
  }

  return merged;
}

/**
 * Estimates realistic physical dimensions (in drawing units) for a semantic CAD label
 * when reconstructing a dense architectural AutoCAD master-plan drawing from its exact text map.
 */
export function buildSemanticBoxesFromCadTexts(
  mergedTexts: RawCadText[],
  unitScaleToMeters: number
): RawCadBox[] {
  const scale = unitScaleToMeters > 0 ? unitScaleToMeters : 1;
  const boxes: RawCadBox[] = [];

  for (const t of mergedTexts) {
    const label = t.text;
    const low = label.toLowerCase();

    // Skip tiny repeated "Raw Material" or "Platform" micro-sublabels inside Mixing Area
    if (/^(?:raw\s*material|platform|مخزن)$/i.test(low)) continue;

    // 1. Injection Molding Machines by tonnage: Mc 1400T .. Mc 90T
    const tonMatch = label.match(/\bMc\s*(\d{2,4})\s*T\b/i);
    if (tonMatch) {
      const tons = Number(tonMatch[1]) || 300;
      const lenM = tons >= 1000 ? 9.5 : tons >= 600 ? 7.5 : tons >= 350 ? 6.0 : 4.5;
      const widM = tons >= 1000 ? 3.4 : tons >= 600 ? 2.8 : tons >= 350 ? 2.3 : 1.9;
      boxes.push({
        cx: t.x,
        cy: t.y,
        w: widM / scale,
        h: lenM / scale,
        rotationDeg: 90,
        layer: 'INJECTION_MOLDING',
        label: `Mc ${tons}T Injection`,
        source: 'semantic_text',
      });
      continue;
    }

    // 2. Production / Assembly Conveyor Lines (Arabic & English multi-department lines)
    if (
      /\b(?:microwave|air\s*cooler|sda|epoxy|extrusion|assembly|packing|packaging|production|welding|paint(?:ing)?|filling|bottling|sorting|main)\s+line\b|خط\s*(?:إنتاج|انتاج|تجميع|لحام|دهان|تعبئة|تغليف|فرز|إيبوكسي|ايبوكسي)/i.test(
        low
      )
    ) {
      const isLongAssembly = /microwave|air\s*cooler|sda|assembly|production|filling|bottling|تجميع|إنتاج|انتاج|تعبئة/i.test(
        low
      );
      const lenM = isLongAssembly ? 32 : /epoxy|paint|دهان|إيبوكسي|ايبوكسي/i.test(low) ? 18 : 14;
      const widM = isLongAssembly ? 2.4 : 2.0;
      boxes.push({
        cx: t.x,
        cy: t.y,
        w: lenM / scale,
        h: widM / scale,
        rotationDeg: 0,
        layer: /epoxy|paint|دهان|إيبوكسي|ايبوكسي/i.test(low) ? 'EPOXY_LINE' : 'CONVEYOR_LINE',
        label,
        source: 'semantic_text',
      });
      continue;
    }

    // 3. Large Warehouses / Mezzanines / CKD / Supermarkets / Offices / Workshops / Utility Rooms / Departments
    if (
      /\b(?:warehouse|super\s*market|supermarket|ckd|mezzanine|workshop|rest\s*room|data\s*entry|office|admin|clarks?\s*room|cooling\s*towers?|mixing\s*area|production\s*s\.?v|sda\s+finished|storage|receiving|dispatch|shipping|loading\s*bay|qc\s*area|lab(?:oratory)?)\b|مخزن|مستودع|ميزانين|سوبرماركت|مكاتب|مكتب|صالة|عنبر|إدارة|ادارة|شحن|استلام|تعبئة|ورشة/i.test(
        low
      )
    ) {
      const isMegaBay = /warehouse|ckd|ميزانين|مستودع|عنبر/i.test(low) && !/plastic/i.test(low);
      const isMediumZone =
        /super\s*market|supermarket|مكاتب|workshop|mixing\s*area|plastic\s*warehouse|sda\s*finished|cooling\s*towers|storage|dispatch|receiving|مخزن|صالة|ورشة/i.test(
          low
        );
      const lenM = isMegaBay ? 34 : isMediumZone ? 16 : 9;
      const widM = isMegaBay ? 24 : isMediumZone ? 10 : 7;
      boxes.push({
        cx: t.x,
        cy: t.y,
        w: lenM / scale,
        h: widM / scale,
        rotationDeg: 0,
        layer: 'ZONE',
        label,
        source: 'semantic_text',
      });
      continue;
    }

    // 4. Storage Racks
    if (/\brack\b|راك|رف/i.test(low)) {
      boxes.push({
        cx: t.x,
        cy: t.y,
        w: 3.2 / scale,
        h: 1.4 / scale,
        rotationDeg: 0,
        layer: 'STORAGE_RACK',
        label,
        source: 'semantic_text',
      });
      continue;
    }

    // 5. Welding, Bending, Mixers, Printing, Quality Lab, Utilities (Chillers, Compressors, Pumps, Crushers, Transformer, LV Panel)
    const isUtility = /chiller|compressor|crusher|pump|tank|transformer|panel/i.test(low);
    const isLargeDept = /printing|welding\s*&\s*bending/i.test(low);
    const wM = isLargeDept ? 10 : isUtility ? 4.5 : 3.2;
    const hM = isLargeDept ? 7 : isUtility ? 3.2 : 2.2;
    boxes.push({
      cx: t.x,
      cy: t.y,
      w: wM / scale,
      h: hM / scale,
      rotationDeg: 0,
      layer: 'EQUIPMENT',
      label,
      source: 'semantic_text',
    });
  }

  return boxes;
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

export function deduplicateNestedCadBoxesWithStats(
  boxes: RawCadBox[],
  scaleToMeters: number
): {
  kept: RawCadBox[];
  droppedTooSmallCount: number;
  mergedDuplicateCount: number;
} {
  if (boxes.length === 0) {
    return { kept: [], droppedTooSmallCount: 0, mergedDuplicateCount: 0 };
  }
  const scale = scaleToMeters > 0 ? scaleToMeters : 1;

  // Filter out microscopic hardware/bolt geometry (< 0.40m max or < 0.22m min)
  const sized = boxes.filter((b) => {
    const wM = b.w * scale;
    const hM = b.h * scale;
    return Math.max(wM, hM) >= 0.4 && Math.min(wM, hM) >= 0.22;
  });
  const droppedTooSmallCount = boxes.length - sized.length;

  if (sized.length <= 1) {
    return { kept: sized.map((b) => ({ ...b })), droppedTooSmallCount, mergedDuplicateCount: 0 };
  }

  // Sort largest area first so parent machine footprints keep children merged
  const sorted = [...sized].sort((a, b) => b.w * b.h - a.w * a.h);
  const kept: RawCadBox[] = [];
  let mergedDuplicateCount = 0;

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

      // Never absorb machines inside huge room/zone/building footprints (> 22 m²)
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
        mergedDuplicateCount++;
        break;
      }
    }
    if (!absorbed) kept.push({ ...cand });
  }
  return { kept, droppedTooSmallCount, mergedDuplicateCount };
}

/**
 * Removes redundant nested detail polylines inside a single machine footprint and duplicate double-line boxes,
 * preserving useful labels from child entities.
 */
export function deduplicateNestedCadBoxes(boxes: RawCadBox[], scaleToMeters: number): RawCadBox[] {
  return deduplicateNestedCadBoxesWithStats(boxes, scaleToMeters).kept;
}

export const CAD_UNIT_TO_METERS: Record<CadImportSummary['detectedUnit'], number> = {
  m: 1,
  cm: 0.01,
  mm: 0.001,
  ft: 0.3048,
  in: 0.0254,
};

/**
 * Infers drawing units from BOTH overall drawing span AND median entity box footprint
 * so a 300×200m factory with 4×3m machines is recognized as meters (not shrunk 100x to cm!).
 */
export function inferCadUnitScale(params: {
  boxes: RawCadBox[];
  spanRaw: number;
  baseScale: number;
  baseUnit: CadImportSummary['detectedUnit'];
  hasExplicitUnitHeader?: boolean;
  preserveBaseScale?: boolean;
  unitOverride?: CadUnitOption;
  explicitHallDims?: { lengthM: number; widthM: number };
}): {
  scale: number;
  unit: CadImportSummary['detectedUnit'];
  unitSource: 'override' | 'header' | 'inferred';
} {
  if (params.unitOverride && params.unitOverride !== 'auto') {
    return {
      scale: CAD_UNIT_TO_METERS[params.unitOverride],
      unit: params.unitOverride,
      unitSource: 'override',
    };
  }
  if (params.explicitHallDims) {
    return {
      scale: params.baseScale > 0 ? params.baseScale : 1,
      unit: params.baseUnit,
      unitSource: 'header',
    };
  }
  if (params.preserveBaseScale && params.baseScale > 0) {
    return {
      scale: params.baseScale,
      unit: params.baseUnit,
      unitSource: params.hasExplicitUnitHeader ? 'header' : 'inferred',
    };
  }
  if (params.hasExplicitUnitHeader && params.baseScale > 0) {
    // Sanity check: even if header claimed 'm', a span > 15,000 with median box > 400 is clearly mm
    const nonBoundaryDims = params.boxes
      .map((b) => Math.max(b.w, b.h))
      .filter((d) => d > 0 && d < params.spanRaw * 0.7)
      .sort((a, b) => a - b);
    const medDim = nonBoundaryDims.length > 0 ? nonBoundaryDims[Math.floor(nonBoundaryDims.length / 2)] : 0;
    if (params.baseUnit === 'm' && params.spanRaw > 15000 && medDim > 400) {
      return { scale: 0.001, unit: 'mm', unitSource: 'inferred' };
    }
    return { scale: params.baseScale, unit: params.baseUnit, unitSource: 'header' };
  }

  // No explicit header (unitless drawing): inspect median non-boundary machine footprint first!
  const nonBoundaryDims = params.boxes
    .map((b) => Math.max(b.w, b.h))
    .filter((d) => d > 0 && d < params.spanRaw * 0.7)
    .sort((a, b) => a - b);
  const medianDim =
    nonBoundaryDims.length > 0 ? nonBoundaryDims[Math.floor(nonBoundaryDims.length / 2)] : 0;

  if (medianDim > 0) {
    // Typical machine/equipment footprint is 0.5m .. 25m
    if (medianDim >= 0.45 && medianDim <= 35 && params.spanRaw <= 1500) {
      return { scale: 1, unit: 'm', unitSource: 'inferred' };
    }
    if (medianDim > 350 || params.spanRaw > 18000) {
      return { scale: 0.001, unit: 'mm', unitSource: 'inferred' };
    }
    if (medianDim >= 45 && medianDim <= 350) {
      return { scale: 0.01, unit: 'cm', unitSource: 'inferred' };
    }
  }

  // Fallback by raw span when boxes are sparse or uniform
  if (params.spanRaw > 15000) {
    return { scale: 0.001, unit: 'mm', unitSource: 'inferred' };
  }
  if (params.spanRaw > 1200) {
    return { scale: 0.01, unit: 'cm', unitSource: 'inferred' };
  }
  return { scale: 1, unit: 'm', unitSource: 'inferred' };
}

function classifyCadItem(
  label: string,
  layer: string,
  wM: number,
  hM: number,
  unitWasGuessed = false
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

  // Epoxy coating / curing oven lines (check BEFORE generic conveyors so "Epoxy line" renders as 3D Epoxy Curing Oven!)
  if (/epoxy|ايبوكسي|إيبوكسي/i.test(combined)) {
    return {
      kind: 'machine',
      category: 'painting_equipment',
      color: '#D97706',
      heightM: 3.4,
    };
  }

  // Conveyors & production/assembly lines (check BEFORE zones so "Air cooler line 1" isn't confused with area)
  if (
    /\b(?:microwave|air\s*cooler|sda|extrusion|assembly|packing|production)\s+line\b|conv|belt|roller|سير|ناقل/i.test(
      combined
    ) ||
    (aspect >= 2.7 &&
      minDim >= 0.35 &&
      minDim <= 2.4 &&
      maxDim >= 1.8 &&
      !/zone|warehouse|rack|shelf|pallet|bin|مخزن|مكاتب|راك|رف|بالت/i.test(combined))
  ) {
    return {
      kind: 'conveyor',
      category: /roller|رول/i.test(combined) ? 'roller_conveyor' : 'conveyor_belt',
      color: '#475569',
      heightM: 0.9,
    };
  }

  // Large floor zones (warehouses, supermarkets, mezzanines, CKD, workshops, offices, utility areas)
  // Item 18: Never reclassify equipment as zones by raw area heuristic when units were guessed!
  const explicitZoneName =
    /\b(?:zone|area|storage|warehouse|super\s*market|supermarket|ckd|mezzanine|receiving|dispatch|shipping|aisle|office|admin|qc_area|room|store|workshop|rest\s*room|data\s*entry|production\s*s\.?v|cooling\s*towers?|sda\s+finished)\b|مخزن|ميزانين|سوبرماركت|شحن|ممر|مكاتب|مكتب|منطقة|استلام|إدارة|صالة|ورشة/i.test(
      combined
    );
  const areaHeuristicZone =
    !unitWasGuessed &&
    wM * hM > 36 &&
    aspect < 3.6 &&
    !/\bmc\s*\d+t\b|press|weld|cnc|inject|mixer|printing|machine|station|equip|ماكين|محط/i.test(combined);
  if (explicitZoneName || areaHeuristicZone) {
    let zoneType: ZoneType = 'safety';
    if (/raw|super\s*market|supermarket|components|plastic\s*warehouse|ckd|خام|سوبرماركت/i.test(combined))
      zoneType = 'raw_storage';
    else if (/finish|fg|ميزانين|مخزن|تام|نهائي/i.test(combined)) zoneType = 'finished_storage';
    else if (/dispatch|ship|شحن/i.test(combined)) zoneType = 'dispatch';
    else if (/receiv|استلام/i.test(combined)) zoneType = 'receiving';
    else if (/aisle|walk|forklift|clarks?\s*room|ممر/i.test(combined)) zoneType = 'forklift_aisle';
    else if (/maint|workshop|cooling|mixing|crusher|صيان|ورشة/i.test(combined)) zoneType = 'maintenance';
    else if (/office|admin|rest\s*room|data\s*entry|production\s*s\.?v|مكاتب|مكتب|إدارة/i.test(combined))
      zoneType = 'employee';
    return {
      kind: 'buffer',
      category: 'buffer',
      color: '#64748B',
      heightM: 0.1,
      isZone: true,
      zoneType,
    };
  }

  // Storage racks
  if (/\brack\b|shelf|pallet|bin|راك|رف|بالت/i.test(combined)) {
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

  // Plant utilities & electrical equipment (displayed on floor in 2D/3D without hijacking production routing stages)
  if (/\b(?:chiller|chillers|compressor|compressors|pump|pumps|tanks?|transformer|lv\s*panel|p\.?f\s*panel|crusher|crushers)\b/i.test(combined)) {
    return { kind: 'storage', category: 'material_handling', color: '#475569', heightM: 2.3 };
  }

  // Injection Molding machines (including AutoCAD tonnage naming like Mc 1400T, Mc 600T, Mc 120T)
  if (/\bmc\s*\d{2,4}\s*t\b|inject|mold|حقن/i.test(combined)) {
    return { kind: 'machine', category: 'injection_molding', color: '#0284C7', heightM: 2.4 };
  }
  if (/\bpress(?:es)?\b|stamp|bend|punch|shear|brake|مكبس|تناي|ثني|مقص/i.test(combined)) {
    return { kind: 'machine', category: 'hydraulic_press', color: '#B91C1C', heightM: 2.4 };
  }
  if (/weld|spot|arc|لحام|بنط/i.test(combined)) {
    return { kind: 'machine', category: 'welding_machine', color: '#EA580C', heightM: 2.1 };
  }
  if (/cnc|mill|lathe|drill|cut|laser|مخرط|فريز|ليزر|تقطيع/i.test(combined)) {
    return { kind: 'machine', category: 'cnc_machine', color: '#1D4ED8', heightM: 2.2 };
  }
  if (/paint|coat|oven|spray|epoxy|ايبوكسي|إيبوكسي|دهان|فرن|طلاء/i.test(combined)) {
    return { kind: 'machine', category: 'painting_equipment', color: '#D97706', heightM: 3.2 };
  }
  if (/print|label|طباع/i.test(combined)) {
    return { kind: 'machine', category: 'labeling_machine', color: '#7C3AED', heightM: 2.0 };
  }
  if (/mixer|mix|خلط|خلاط/i.test(combined)) {
    return { kind: 'machine', category: 'filling_machine', color: '#0891B2', heightM: 2.2 };
  }
  if (/robot|arm|روبوت/i.test(combined)) {
    return { kind: 'machine', category: 'palletizer_robot', color: '#D97706', heightM: 2.1 };
  }
  if (/pack|carton|wrap|تغليف|تعبئ/i.test(combined)) {
    return { kind: 'machine', category: 'packaging_machine', color: '#0F766E', heightM: 1.9 };
  }
  if (/test|inspect|qc|qa|quality\s*lab|اختبار|فحص|جود/i.test(combined)) {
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
  hasExplicitUnitHeader?: boolean;
  preserveBaseScale?: boolean;
  unitOverride?: CadUnitOption;
  language?: 'en' | 'ar';
  invertY?: boolean;
  explicitHallDims?: { lengthM: number; widthM: number };
  blueprintUnderlay?: FactoryBlueprintUnderlay;
  extraNotesAr?: string[];
  extraNotesEn?: string[];
  dwgVersion?: string;
  engineLabel?: string;
  allowTextOnlyFallback?: boolean;
  sourceFileName?: string;
  sourceFileHash?: string;
  unscaledLayout?: boolean;
  assumedScaleDescEn?: string;
  assumedScaleDescAr?: string;
  unresolvedBlockRefs?: string[];
  unclassifiedEntities?: string[];
}): CadImportSummary {
  const { name, rawTexts, unitScaleToMeters, detectedUnit, format } = params;
  const lang = params.language ?? 'en';
  const invertY = params.invertY ?? (format === 'dxf' || format === 'dwg');
  const base = createDesertAirCoolerProject();
  const now = new Date().toISOString();

  // Item 15: Filter out non-equipment layers (HATCH, FILL, ANNOT, DIM, DEFPOINTS, VIEWPORT)
  const skippedLayerClasses = new Set<string>(params.unclassifiedEntities || []);
  const equipCandidateBoxes = params.rawBoxes.filter((b) => {
    if (isNonEquipmentCadLayer(b.layer)) {
      skippedLayerClasses.add(`layer:${b.layer}`);
      return false;
    }
    return true;
  });

  // Reject extreme stray outlier boxes far outside the main drawing cluster (common in AutoCAD files)
  let filteredInputBoxes = equipCandidateBoxes;
  if (equipCandidateBoxes.length >= 6 && !params.explicitHallDims) {
    const sortedXs = equipCandidateBoxes.map((b) => b.cx).sort((a, b) => a - b);
    const sortedYs = equipCandidateBoxes.map((b) => b.cy).sort((a, b) => a - b);
    const q1x = sortedXs[Math.floor(sortedXs.length * 0.25)];
    const q3x = sortedXs[Math.floor(sortedXs.length * 0.75)];
    const q1y = sortedYs[Math.floor(sortedYs.length * 0.25)];
    const q3y = sortedYs[Math.floor(sortedYs.length * 0.75)];
    const iqrX = Math.max(q3x - q1x, 1e-3);
    const iqrY = Math.max(q3y - q1y, 1e-3);
    const padX = Math.max(iqrX * 4.5, iqrY * 2.5);
    const padY = Math.max(iqrY * 4.5, iqrX * 2.5);
    const inliers = equipCandidateBoxes.filter(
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
    throw new LocalizedCadError(
      'No valid CAD geometry or text entities were found in this file. Verify the drawing is not empty or encrypted.',
      'لم يتم العثور على أي عناصر هندسية أو نصوص صالحة داخل الملف. تأكد أن المخطط غير فارغ أو محمي.',
      lang
    );
  }

  const preserveBase = Boolean(params.preserveBaseScale || format === 'pdf');
  const spanRaw = Math.max(maxX - minX, maxY - minY);
  const inferred = inferCadUnitScale({
    boxes: filteredInputBoxes,
    spanRaw,
    baseScale: unitScaleToMeters > 0 ? unitScaleToMeters : 1,
    baseUnit: detectedUnit,
    hasExplicitUnitHeader: params.hasExplicitUnitHeader,
    preserveBaseScale: preserveBase,
    unitOverride: params.unitOverride,
    explicitHallDims: params.explicitHallDims,
  });
  let scale = inferred.scale;
  let unit = inferred.unit;
  const unitSource = inferred.unitSource;
  const prelimUnitWasGuessed = unitSource === 'inferred';

  // Deduplicate nested detail boxes & filter tiny screws/hardware with full drop tracking
  let dedup = deduplicateNestedCadBoxesWithStats(filteredInputBoxes, scale);

  // Self-check: if an inferred cm/mm scale shrank >60% of candidate boxes below 0.4m, test meters before dropping them!
  if (
    !preserveBase &&
    unitSource === 'inferred' &&
    scale < 1 &&
    filteredInputBoxes.length >= 6 &&
    dedup.droppedTooSmallCount > filteredInputBoxes.length * 0.6 &&
    spanRaw <= 800
  ) {
    const meterDedup = deduplicateNestedCadBoxesWithStats(filteredInputBoxes, 1);
    if (meterDedup.kept.length >= Math.max(4, dedup.kept.length * 2)) {
      scale = 1;
      unit = 'm';
      dedup = meterDedup;
    }
  }

  const rawBoxes = dedup.kept;

  const rawSpanXM = (maxX - minX) * scale;
  const rawSpanYM = (maxY - minY) * scale;

  // Identify outer building boundary wall / paper frame / hall outline FIRST so we know whether
  // the drawing already defines its true perimeter walls (0m extra margin) vs floating equipment (+2m clearance).
  const boundaryIndices = new Set<number>();
  if (rawBoxes.length >= 2) {
    rawBoxes.forEach((b, i) => {
      const bw = b.w * scale;
      const bh = b.h * scale;
      const isWallLayer = /wall|bound|hall|floor|building|perimeter|border|frame|title|outline|حائط|صالة|مبنى/i.test(
        `${b.layer} ${b.label || ''}`
      );
      if (
        (isWallLayer && (bw >= rawSpanXM * 0.65 || bh >= rawSpanYM * 0.65)) ||
        (bw >= rawSpanXM * 0.85 && bh >= rawSpanYM * 0.85)
      ) {
        boundaryIndices.add(i);
      }
    });
  }

  const hasExplicitBoundary = boundaryIndices.size > 0;
  const marginM = params.explicitHallDims || hasExplicitBoundary ? 0 : 2.0;
  const snapSpan = (v: number) => (Math.abs(v - Math.round(v)) <= 0.15 ? Math.round(v) : Math.ceil(v));

  const hallLengthM = params.explicitHallDims
    ? Math.max(4, Math.min(600, snapSpan(params.explicitHallDims.lengthM)))
    : Math.max(4, Math.min(600, snapSpan(rawSpanXM + marginM * 2)));
  const hallWidthM = params.explicitHallDims
    ? Math.max(4, Math.min(400, snapSpan(params.explicitHallDims.widthM)))
    : Math.max(4, Math.min(400, snapSpan(rawSpanYM + marginM * 2)));

  // Uniform fit-scale so oversized CAD drawings scale proportionally instead of clamping onto walls
  const useDirectHallCoords =
    Boolean(params.explicitHallDims) &&
    minX * scale >= -0.5 &&
    minY * scale >= -0.5 &&
    maxX * scale <= hallLengthM + 1 &&
    maxY * scale <= hallWidthM + 1;

  const usableW = Math.max(2, hallLengthM - marginM * 2);
  const usableH = Math.max(2, hallWidthM - marginM * 2);
  const fitScale = useDirectHallCoords
    ? 1
    : Math.min(
        1,
        rawSpanXM > usableW ? usableW / rawSpanXM : 1,
        rawSpanYM > usableH ? usableH / rawSpanYM : 1
      );
  const effectiveScale = scale * fitScale;

  const mapX = (x: number) =>
    useDirectHallCoords ? x * scale : (x - minX) * effectiveScale + marginM;
  const mapZ = (y: number) =>
    useDirectHallCoords
      ? y * scale
      : invertY
      ? (maxY - y) * effectiveScale + marginM
      : (y - minY) * effectiveScale + marginM;

  const usefulTexts = rawTexts
    .map((t) => ({ ...t, text: cleanAndFixCadLabel(t.text) }))
    .filter((t) => !isLikelyTitleBlockText(t.text));

  // Attach nearest CAD text labels to boxes (rejecting CAD entity types & title-block fragments)
  const usedTextIdx = new Set<number>();
  const boxesWithLabels = rawBoxes
    .filter((_, idx) => !boundaryIndices.has(idx))
    .map((b) => {
      const cleanedBoxLabel = cleanAndFixCadLabel(b.label || '');
      let label = cleanedBoxLabel && !isLikelyTitleBlockText(cleanedBoxLabel) ? cleanedBoxLabel : '';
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

  // Item 14: Raise cap from 500 to 4000 so full plant DXFs (e.g. 3,000 machines) import completely; any cap triggers a blocking validation gate
  const MAX_CAD_PLACED_ITEMS = 4000;
  const cappedCount = Math.max(0, boxesWithLabels.length - MAX_CAD_PLACED_ITEMS);

  const zones: FactoryZone[] = [];
  const columns: StructuralColumn[] = [];
  const layoutObjects: LayoutObject[] = [];
  const machineItems: Array<{ obj: LayoutObject; cx: number; cz: number }> = [];
  let machineIdx = 1;
  let convIdx = 1;
  let rackIdx = 1;

  for (const item of boxesWithLabels.slice(0, MAX_CAD_PLACED_ITEMS)) {
    const cls = classifyCadItem(item.label || '', item.layer, item.bwM, item.bhM, prelimUnitWasGuessed);
    if (cls.isColumn) {
      const colW = Math.max(0.3, Math.min(1.0, Number(item.bwM.toFixed(2))));
      const colD = Math.max(0.3, Math.min(1.0, Number(item.bhM.toFixed(2))));
      columns.push({
        id: uid('col'),
        label: item.label || `C${columns.length + 1}`,
        x: Number(Math.max(colW / 2 + 0.2, Math.min(hallLengthM - colW / 2 - 0.2, item.bxM)).toFixed(2)),
        z: Number(Math.max(colD / 2 + 0.2, Math.min(hallWidthM - colD / 2 - 0.2, item.bzM)).toFixed(2)),
        width: colW,
        depth: colD,
      });
      continue;
    }
    if (cls.isZone) {
      const zLen = Math.max(2, Math.min(hallLengthM - 1.2, Number(item.bwM.toFixed(2))));
      const zWid = Math.max(2, Math.min(hallWidthM - 1.2, Number(item.bhM.toFixed(2))));
      const zx = Math.max(zLen / 2 + 0.3, Math.min(hallLengthM - zLen / 2 - 0.3, item.bxM));
      const zz = Math.max(zWid / 2 + 0.3, Math.min(hallWidthM - zWid / 2 - 0.3, item.bzM));
      zones.push({
        id: uid('zone'),
        name: item.label || `CAD Zone ${zones.length + 1}`,
        type: cls.zoneType || 'safety',
        position: { x: Number(zx.toFixed(2)), y: 0, z: Number(zz.toFixed(2)) },
        dimensions: {
          length: zLen,
          width: zWid,
        },
        rotationDeg: 0,
        color:
          cls.zoneType === 'raw_storage'
            ? '#10B981'
            : cls.zoneType === 'finished_storage'
            ? '#3B82F6'
            : cls.zoneType === 'maintenance'
            ? '#F59E0B'
            : cls.zoneType === 'employee'
            ? '#6366F1'
            : cls.zoneType === 'forklift_aisle'
            ? '#F59E0B'
            : '#94A3B8',
        locked: false,
        visible: true,
      });
      continue;
    }

    const isVert = item.bhM > item.bwM * 1.15;
    const rawLen = Math.max(0.6, Math.min(64, Number((isVert ? item.bhM : item.bwM).toFixed(2))));
    const rawWid = Math.max(0.5, Math.min(24, Number((isVert ? item.bwM : item.bhM).toFixed(2))));
    const rotDeg = item.rotationDeg || (isVert ? 90 : 0);
    const rad = (rotDeg * Math.PI) / 180;
    const absCos = Math.abs(Math.cos(rad));
    const absSin = Math.abs(Math.sin(rad));

    // Clamp dimensions if a single object somehow exceeds the hall size, then clamp center by rotated half-extents
    const maxAllowedLen = Math.max(1.2, hallLengthM - 1.0);
    const maxAllowedWid = Math.max(1.0, hallWidthM - 1.0);
    const lenM = Number(Math.min(rawLen, absCos >= absSin ? maxAllowedLen : maxAllowedWid).toFixed(2));
    const widM = Number(Math.min(rawWid, absCos >= absSin ? maxAllowedWid : maxAllowedLen).toFixed(2));
    const halfX = (lenM * absCos + widM * absSin) / 2;
    const halfZ = (lenM * absSin + widM * absCos) / 2;
    const safeX = Number(Math.max(halfX + 0.25, Math.min(hallLengthM - halfX - 0.25, item.bxM)).toFixed(2));
    const safeZ = Number(Math.max(halfZ + 0.25, Math.min(hallWidthM - halfZ - 0.25, item.bzM)).toFixed(2));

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
        position: { x: safeX, y: 0, z: safeZ },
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
        speedMps: cls.kind === 'conveyor' ? (lenM > 10 ? 0.55 : 0.25) : undefined,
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
      machineItems.push({ obj, cx: safeX, cz: safeZ });
    }
  }

  // If drawing had real spatial text labels (e.g. annotated CAD floorplan with only lines/text)
  // place stations at their ACTUAL text coordinates — never fabricate fake generic boxes!
  if (machineItems.length === 0 && usefulTexts.length > 0 && params.allowTextOnlyFallback !== false) {
    for (const txt of usefulTexts.slice(0, 60)) {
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
    throw new LocalizedCadError(
      'No recognizable machines, equipment, or zones were extracted from this file (it may be scanned or empty). Enable a Gemini API key in Settings for visual Blueprint reading.',
      'لم يتم استخراج أي ماكينات أو مناطق واضحة من هذا الملف (قد يكون ملفاً ممسوحاً ضوئياً أو فارغاً). فعّل مفتاح Gemini Vision من الإعدادات لقراءة المخطط بصرياً بدقة.',
      lang
    );
  }

  // Sort machines left-to-right (primary material flow) and build Stages + Workers + wiring
  machineItems.sort((a, b) => a.cx - b.cx || a.cz - b.cz);
  const stages: ProductionStage[] = [];
  const workers: WorkerDefinition[] = [];
  const defaultShiftId = base.simulationConfig.shifts[0]?.id || 'shift_1';

  // For mega multi-department plants, preserve ALL stations up to MAX_SIMULATED_STAGES (120) so
  // large master plans (e.g. 45 stations / 60 machines, or 100 stations across 4 lines) actually
  // simulate every built station instead of silently dropping machines beyond stage 20.
  const isLargeMultiDept =
    machineItems.length > 24 || (Math.max(hallLengthM, hallWidthM) >= 90 && machineItems.length >= 10);
  const MAX_SIMULATED_STAGES = 120;

  const isFeederSupportMachine = (name: string) =>
    /^(?:Feeder Process Machine|ماكينة تغذية مساعدة)\s*\d*/i.test(name.trim());
  const primaryStationItems =
    format === 'ai_master_plan'
      ? machineItems.filter((m) => !isFeederSupportMachine(m.obj.name))
      : machineItems;
  const feederSupportItems =
    format === 'ai_master_plan'
      ? machineItems.filter((m) => isFeederSupportMachine(m.obj.name))
      : [];

  const candidatePool = primaryStationItems.length > 0 ? primaryStationItems : machineItems;
  const stageCandidates = candidatePool.slice(0, MAX_SIMULATED_STAGES);
  const omittedStageMachineCount = Math.max(0, candidatePool.length - stageCandidates.length);

  stageCandidates.forEach((m, idx) => {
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
      successorIds: idx < stageCandidates.length - 1 ? [`stg_cad_${idx + 2}`] : [],
      bufferCapacity: 3,
      scrapRate: 0.005,
      reworkProbability: 0,
    });
  });

  // Attach any feeder/supporting process machines as parallel resources on stages so EVERY built machine
  // has a valid stageId and participates in the simulation (zero unmodelled machines).
  if (feederSupportItems.length > 0 && stages.length > 0) {
    feederSupportItems.forEach((fm, fIdx) => {
      const targetStage = stages[Math.floor((fIdx * stages.length) / feederSupportItems.length) % stages.length];
      fm.obj.stageId = targetStage.id;
      if (!targetStage.assignedObjectIds.includes(fm.obj.id)) {
        targetStage.assignedObjectIds.push(fm.obj.id);
      }
    });
  }

  // Wire consecutive stage machines (only splice short inter-machine conveyors, never hijack 30m+ parallel assembly lines!)
  const conveyors = layoutObjects.filter((o) => o.kind === 'conveyor');
  for (let i = 0; i < stageCandidates.length - 1; i++) {
    const a = stageCandidates[i];
    const b = stageCandidates[i + 1];
    const midX = (a.cx + b.cx) / 2;
    const midZ = (a.cz + b.cz) / 2;
    const span = Math.hypot(b.cx - a.cx, b.cz - a.cz);
    if (isLargeMultiDept && span > 25) continue;
    const nearbyConv = conveyors.find(
      (c) =>
        c.connectedToIds.length === 0 &&
        c.geometry.dimensions.length <= Math.max(8, span * 1.15) &&
        Math.hypot(c.geometry.position.x - midX, c.geometry.position.z - midZ) <=
          Math.min(8, Math.max(2.5, span * 0.4))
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
  product.targetQuantity = 450;
  product.routingMode = isLargeMultiDept ? 'manual' : 'auto';
  product.routeStageIds = stages.map((s) => s.id);
  product.entryStageIds = stages.length > 0 ? [stages[0].id] : [];

  const gridSizeM = Math.max(hallLengthM, hallWidthM) > 100 ? 5 : Math.max(hallLengthM, hallWidthM) > 45 ? 2 : 1;

  const rawCandidateCount = Math.max(0, filteredInputBoxes.length - boundaryIndices.size);
  const placedCount = layoutObjects.length + zones.length + columns.length;
  const hasSevereDrop =
    format !== 'ai_master_plan' &&
    rawCandidateCount >= 5 &&
    placedCount < rawCandidateCount * 0.5 &&
    dedup.droppedTooSmallCount + cappedCount > 0;
  const unitWasGuessed =
    unitSource === 'inferred' && format !== 'ai_master_plan' && format !== 'blueprint_image';

  const dropReport: CadImportDropReport = {
    rawCandidateCount,
    placedCount,
    droppedTooSmallCount: dedup.droppedTooSmallCount,
    mergedDuplicateCount: dedup.mergedDuplicateCount,
    cappedCount,
    boundaryRemovedCount: boundaryIndices.size,
    hasSevereDrop,
  };

  const warningsAr: string[] = [];
  const warningsEn: string[] = [];

  const rawHallSpanL = rawSpanXM + marginM * 2;
  const rawHallSpanW = rawSpanYM + marginM * 2;
  const wasClampedToCeiling =
    !params.explicitHallDims && (rawHallSpanL > 600.5 || rawHallSpanW > 400.5);

  if (wasClampedToCeiling) {
    warningsAr.push(
      `تنبيه المقياس والأبعاد: امتداد المخطط المحسوب (${Math.round(rawHallSpanL)}م × ${Math.round(rawHallSpanW)}م) تجاوز الحد الأقصى 600م × 400م وتم تقليصه إلى ${hallLengthM}م × ${hallWidthM}م (${Math.round(fitScale * 100)}%). راجع وحدة القياس أو مقياس الرسم قبل الاعتماد على التخطيط.`
    );
    warningsEn.push(
      `Scale/size alert: computed drawing span (${Math.round(rawHallSpanL)}m × ${Math.round(rawHallSpanW)}m) exceeded the 600m × 400m hall limit and was scaled down to ${hallLengthM}m × ${hallWidthM}m (${Math.round(fitScale * 100)}%). Verify drawing units or PDF scale before relying on this layout.`
    );
  }

  if (omittedStageMachineCount > 0) {
    warningsAr.push(
      `ملاحظة المحاكاة: تم وضع ${candidatePool.length} ماكينة على المخطط وربط ${stageCandidates.length} مرحلة في مسار المحاكاة (الحد الأقصى ${MAX_SIMULATED_STAGES} مرحلة؛ ${omittedStageMachineCount} ماكينة للعرض المكاني فقط).`
    );
    warningsEn.push(
      `Simulation routing notice: placed ${candidatePool.length} machines on the floor and routed ${stageCandidates.length} stages in DES (max ${MAX_SIMULATED_STAGES} routed stages; ${omittedStageMachineCount} additional machines are floor-display only).`
    );
  }

  if (dedup.droppedTooSmallCount > 0 || cappedCount > 0 || dedup.mergedDuplicateCount > 0) {
    const partsAr: string[] = [];
    const partsEn: string[] = [];
    if (dedup.droppedTooSmallCount > 0) {
      partsAr.push(`${dedup.droppedTooSmallCount} صغير جداً (<0.4م)`);
      partsEn.push(`${dedup.droppedTooSmallCount} too small (<0.4m)`);
    }
    if (dedup.mergedDuplicateCount > 0) {
      partsAr.push(`${dedup.mergedDuplicateCount} متداخل/مكرر`);
      partsEn.push(`${dedup.mergedDuplicateCount} nested/duplicate merged`);
    }
    if (cappedCount > 0) {
      partsAr.push(`${cappedCount} تجاوز الحد الأقصى (${MAX_CAD_PLACED_ITEMS})`);
      partsEn.push(`${cappedCount} exceeded ${MAX_CAD_PLACED_ITEMS}-object cap`);
    }
    if (hasSevereDrop) {
      warningsAr.push(
        `تحذير فقدان عناصر كبير: تم استلام ${rawCandidateCount} عنصر ووضع ${placedCount} فقط (${partsAr.join('، ')}). راجع وحدة القياس (m / cm / mm) وأعد الاستيراد!`
      );
      warningsEn.push(
        `Severe drop warning: received ${rawCandidateCount} drawn items and placed only ${placedCount} (${partsEn.join(', ')}). Check drawing units (m / cm / mm) and re-import!`
      );
    } else if (dedup.droppedTooSmallCount > 0 || cappedCount > 0) {
      warningsAr.push(`تقرير الفلترة: تم وضع ${placedCount} من أصل ${rawCandidateCount} عنصر (${partsAr.join('، ')}).`);
      warningsEn.push(`Import filter report: placed ${placedCount} of ${rawCandidateCount} items (${partsEn.join(', ')}).`);
    }
  }

  const unresolvedBlockRefs = params.unresolvedBlockRefs?.length ? [...params.unresolvedBlockRefs] : undefined;
  const unclassifiedEntities = skippedLayerClasses.size > 0 ? Array.from(skippedLayerClasses) : undefined;
  const unscaledLayout = Boolean(params.unscaledLayout);
  const requiresUnitConfirmation = Boolean(
    unitWasGuessed && (format === 'dxf' || format === 'dwg' || format === 'svg')
  );

  if (unscaledLayout && (params.assumedScaleDescEn || params.assumedScaleDescAr)) {
    warningsAr.push(params.assumedScaleDescAr || params.assumedScaleDescEn || '');
    warningsEn.push(params.assumedScaleDescEn || params.assumedScaleDescAr || '');
  }

  if (unresolvedBlockRefs && unresolvedBlockRefs.length > 0) {
    const sampleNames = unresolvedBlockRefs.slice(0, 6).join(', ');
    warningsAr.push(
      `بلوكات غير معرّفة (Unresolved INSERT): لم يُعثر على تعريف BLOCK للرموز (${sampleNames}) — تم إيقاف التشغيل لحين توفير جدول البلوكات أو تفجيرها.`
    );
    warningsEn.push(
      `Unresolved block references (INSERT): no BLOCK definition found for (${sampleNames}) — simulation is blocked until resolved.`
    );
  }

  if (unclassifiedEntities && unclassifiedEntities.length > 0) {
    const clsList = unclassifiedEntities.slice(0, 8).join(', ');
    warningsAr.push(`عناصر غير معدات تم استبعادها من التخطيط (Hatch/Fill/Annotations): ${clsList}.`);
    warningsEn.push(`Skipped non-equipment entity classes/layers (hatch/fill/annotations): ${clsList}.`);
  }

  const importNotes =
    warningsEn.length > 0
      ? warningsEn.map((msg) =>
          msg.startsWith('Scale/size alert:')
            ? `CAD_SCALE_CLAMPED: ${msg}`
            : msg.startsWith('Scale notice:')
            ? `CAD_UNIT_INFERRED: ${msg}`
            : msg.startsWith('Unresolved block')
            ? `CAD_UNRESOLVED_BLOCKS: ${msg}`
            : msg.startsWith('Skipped non-equipment')
            ? `CAD_NON_EQUIP_SKIPPED: ${msg}`
            : msg.includes('UNSCALED') || msg.startsWith('Assumed')
            ? `CAD_UNSCALED_LAYOUT: ${msg}`
            : `CAD_ITEMS_DROPPED: ${msg}`
        )
      : undefined;

  const totalFilteredDrops = dedup.droppedTooSmallCount + cappedCount;
  const totalDetectedItems = Math.max(
    rawCandidateCount,
    boxesWithLabels.length + dedup.droppedTooSmallCount
  );
  const resolvedSourceFileName = params.sourceFileName || name;
  const resolvedSourceFileHash =
    params.sourceFileHash ||
    sha256HexSync(`${resolvedSourceFileName}:${format}:${totalDetectedItems}:${hallLengthM}x${hallWidthM}`);

  const cadImportMeta =
    format !== 'ai_master_plan'
      ? {
          sourceFileName: resolvedSourceFileName,
          sourceFileHash: resolvedSourceFileHash,
          format,
          detectedUnit: unit,
          unitWasGuessed,
          requiresUnitConfirmation,
          unscaledLayout,
          ...(params.assumedScaleDescEn ? { assumedScaleDescEn: params.assumedScaleDescEn } : {}),
          ...(params.assumedScaleDescAr ? { assumedScaleDescAr: params.assumedScaleDescAr } : {}),
          totalDetectedItems,
          droppedItemCount: totalFilteredDrops,
          ...(unresolvedBlockRefs ? { unresolvedBlockRefs } : {}),
          ...(unclassifiedEntities ? { unclassifiedEntities } : {}),
        }
      : undefined;

  const provenanceRecord =
    format !== 'ai_master_plan'
      ? {
          sourceFileName: resolvedSourceFileName,
          sourceFileHash: resolvedSourceFileHash,
          format,
          scaleBasis: unscaledLayout
            ? params.assumedScaleDescEn || `UNSCALED (${unit}, assumed)`
            : unitWasGuessed
            ? `Inferred unit: ${unit}`
            : `Explicit unit: ${unit}`,
          importedAt: now,
          droppedItemCount: totalFilteredDrops,
        }
      : undefined;

  // Finding 24: Generate openings strictly bounded inside the imported hall walls (never inherit 30x20m sample offsets)
  const southDoorW = Number(Math.max(1.2, Math.min(2.4, hallLengthM - 2.0)).toFixed(2));
  const southDoorOffset = Number(Math.max(0.5, Math.min(hallLengthM - southDoorW - 0.5, (hallLengthM - southDoorW) / 2)).toFixed(2));
  const eastGateW = Number(Math.max(1.2, Math.min(3.2, hallWidthM - 2.0)).toFixed(2));
  const eastGateOffset = Number(Math.max(0.5, Math.min(hallWidthM - eastGateW - 0.5, (hallWidthM - eastGateW) / 2)).toFixed(2));
  const hallOpenings: ProjectData['factory']['openings'] = [];
  if (hallLengthM >= southDoorW + 1.0) {
    hallOpenings.push({
      id: 'op_cad_entrance',
      type: 'door',
      wall: 'south',
      offsetM: southDoorOffset,
      widthM: southDoorW,
      heightM: 2.4,
      sillHeightM: 0,
      label: 'Main Entrance',
    });
  }
  if (hallWidthM >= eastGateW + 1.0) {
    hallOpenings.push({
      id: 'op_cad_dispatch',
      type: 'loading_bay',
      wall: 'east',
      offsetM: eastGateOffset,
      widthM: eastGateW,
      heightM: 3.2,
      sillHeightM: 0,
      label: 'Dispatch Gate',
    });
  }

  // Rebuild productionLines from the actual imported / master-plan geometry (never inherit sample "Cooler Line 01")
  const productionLines: ProductionLine[] = [];
  const majorConveyors = conveyors.filter(
    (c) => format === 'ai_master_plan' || c.geometry.dimensions.length >= 6
  );

  if (majorConveyors.length > 0) {
    const lineStageSets: Array<Set<string>> = majorConveyors.map(() => new Set<string>());
    const stageById = new Map(stages.map((s) => [s.id, s]));

    // Assign each stage (and its objects) to its nearest major conveyor line
    for (const st of stages) {
      const primaryObj = layoutObjects.find((o) => st.assignedObjectIds.includes(o.id));
      let bestIdx = 0;
      if (primaryObj) {
        let bestDist = Infinity;
        const px = primaryObj.geometry.position.x;
        const pz = primaryObj.geometry.position.z;
        for (let ci = 0; ci < majorConveyors.length; ci++) {
          const conv = majorConveyors[ci];
          const cx = conv.geometry.position.x;
          const cz = conv.geometry.position.z;
          const halfLen = conv.geometry.dimensions.length / 2;
          const clampedX = Math.max(cx - halfLen, Math.min(cx + halfLen, px));
          const dist = Math.hypot(px - clampedX, pz - cz);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = ci;
          }
        }
      }
      lineStageSets[bestIdx].add(st.id);
      const assignedLineId = `line_cad_${bestIdx + 1}`;
      for (const objId of st.assignedObjectIds) {
        const obj = layoutObjects.find((o) => o.id === objId);
        if (obj) obj.productionLineId = assignedLineId;
      }
    }

    const lineCount = majorConveyors.length;
    majorConveyors.forEach((conv, idx) => {
      const lineId = `line_cad_${idx + 1}`;
      conv.productionLineId = lineId;
      const lineStages = lineStageSets[idx];
      const lineWorkers = workers.filter((w) =>
        (w.assignedStageIds || []).some((sid) => lineStages.has(sid))
      );
      const halfLen = conv.geometry.dimensions.length / 2;
      const cx = conv.geometry.position.x;
      const cz = conv.geometry.position.z;
      const lineStationCount =
        lineStages.size > 0
          ? lineStages.size
          : Math.max(0, Math.round(stages.length / lineCount));
      const lineWorkerCount =
        lineWorkers.length > 0
          ? lineWorkers.length
          : Math.max(0, Math.round(workers.length / lineCount));
      // Keep stageById reference clear for potential future metadata extensions
      void stageById;

      productionLines.push({
        id: lineId,
        name: conv.name || `${name} Line ${String(idx + 1).padStart(2, '0')}`,
        type: lineCount > 1 ? 'parallel' : 'straight',
        totalLengthM: Number(Math.max(1, conv.geometry.dimensions.length).toFixed(2)),
        totalWidthM: Number(Math.max(0.6, conv.geometry.dimensions.width).toFixed(2)),
        conveyorHeightM: Number(Math.max(0.4, conv.geometry.dimensions.height || 0.85).toFixed(2)),
        conveyorSpeedMps: Number((conv.operations.speedMps ?? 0.25).toFixed(2)),
        direction: 'forward',
        targetCapacityPerShift: Math.max(1, Math.round(product.targetQuantity / lineCount)),
        workstationCount: lineStationCount,
        workerCount: lineWorkerCount,
        inputPoint: { x: Number(Math.max(0, cx - halfLen).toFixed(2)), y: 0, z: Number(cz.toFixed(2)) },
        outputPoint: { x: Number(Math.min(hallLengthM, cx + halfLen).toFixed(2)), y: 0, z: Number(cz.toFixed(2)) },
        productId: product.id,
      });
    });
  } else if (stages.length > 0) {
    const lineId = 'line_cad_1';
    const stageObjs = layoutObjects.filter((o) => o.stageId || o.kind === 'conveyor');
    let minX = hallLengthM;
    let maxX = 0;
    let minZ = hallWidthM;
    let maxZ = 0;
    for (const o of stageObjs) {
      o.productionLineId = lineId;
      const halfL = o.geometry.dimensions.length / 2;
      const halfW = o.geometry.dimensions.width / 2;
      minX = Math.min(minX, o.geometry.position.x - halfL);
      maxX = Math.max(maxX, o.geometry.position.x + halfL);
      minZ = Math.min(minZ, o.geometry.position.z - halfW);
      maxZ = Math.max(maxZ, o.geometry.position.z + halfW);
    }
    const spanL = Number(Math.max(2, maxX > minX ? maxX - minX : hallLengthM * 0.6).toFixed(2));
    const spanW = Number(Math.max(1.2, maxZ > minZ ? maxZ - minZ : 2.0).toFixed(2));
    const midZ = Number(((minZ + maxZ) / 2 || hallWidthM / 2).toFixed(2));
    productionLines.push({
      id: lineId,
      name: `${name} Line 01`,
      type: 'straight',
      totalLengthM: spanL,
      totalWidthM: spanW,
      conveyorHeightM: 0.85,
      conveyorSpeedMps: conveyors[0]?.operations.speedMps ?? 0.25,
      direction: 'forward',
      targetCapacityPerShift: product.targetQuantity,
      workstationCount: stages.length,
      workerCount: workers.length,
      inputPoint: { x: Number(Math.max(0, minX).toFixed(2)), y: 0, z: midZ },
      outputPoint: { x: Number(Math.min(hallLengthM, maxX).toFixed(2)), y: 0, z: midZ },
      productId: product.id,
    });
  }

  const rawProject: ProjectData = {
    ...base,
    id: uid('proj'),
    name,
    factoryName: name,
    description:
      format === 'ai_master_plan'
        ? `Built by AI Master-Plan Architect (${machineItems.length} machines, ${conveyors.length} conveyors, ${zones.length} zones).`
        : `Imported from ${format.toUpperCase()} layout (${machineItems.length} machines, ${conveyors.length} conveyors, ${zones.length} zones).`,
    createdAt: now,
    updatedAt: now,
    factory: {
      ...base.factory,
      name,
      lengthM: hallLengthM,
      widthM: hallWidthM,
      heightM: Math.max(hallLengthM, hallWidthM) > 100 ? 9.0 : 6.5,
      gridSizeM,
      zones,
      columns,
      openings: hallOpenings,
      blueprintUnderlay: params.blueprintUnderlay,
    },
    productionLines,
    simulationConfig: {
      ...base.simulationConfig,
      arrivalIntervalSec: 55,
      maxPlannedUnits: 450,
    },
    layoutObjects,
    stages,
    workers,
    products: [product],
    routes: [
      {
        id: 'route_cad_1',
        name: `${name} Route`,
        productId: product.id,
        stageIds: [...product.routeStageIds],
      },
    ],
    scenarios: [],
    lastSimulationResult: undefined,
    ...(importNotes ? { importNotes } : {}),
    ...(cadImportMeta ? { cadImportMeta } : {}),
    ...(provenanceRecord ? { provenanceRecord } : {}),
  };

  // Run 1-pass auto-fix on normal lines; for large multi-department master plans keep parallel lines decoupled
  const project = isLargeMultiDept ? rawProject : autoFixProjectIssues(rawProject);

  // Build scale & perimeter notices AFTER autoFixProjectIssues using the final hall size so header and notes NEVER contradict each other
  if (unitWasGuessed) {
    const noticeAr = `تنبيه المقياس: الملف لا يحتوي على وحدة رسم صريحة — تم تقدير الوحدة كـ "${unit}" (أبعاد ${project.factory.lengthM}م × ${project.factory.widthM}م). لو المخطط بوحدة أخرى (متر/سم/مم/قدم)، اختر الوحدة واضغط "إعادة الاستيراد".`;
    const noticeEn = `Scale notice: drawing had no explicit unit header — inferred "${unit}" (${project.factory.lengthM}m × ${project.factory.widthM}m). If the drawing uses another unit (m/cm/mm/ft), select the unit and click Re-import.`;
    warningsAr.unshift(noticeAr);
    warningsEn.unshift(noticeEn);
    project.importNotes = [`CAD_UNIT_INFERRED: ${noticeEn}`, ...(project.importNotes || [])];
  }
  if (!hasExplicitBoundary && !params.explicitHallDims && marginM > 0) {
    const perimAr = `ملاحظة الهوامش: لا يوجد حائط خارجي مرسوم؛ تم إضافة ${marginM}م خلوص من كل جانب حول نطاق المعدات (${Math.round(rawSpanXM)}م × ${Math.round(rawSpanYM)}م ← ${project.factory.lengthM}م × ${project.factory.widthM}م).`;
    const perimEn = `Perimeter note: no outer wall outline detected; added ${marginM}m clearance per side around equipment span (${Math.round(rawSpanXM)}m × ${Math.round(rawSpanYM)}m -> ${project.factory.lengthM}m × ${project.factory.widthM}m).`;
    warningsAr.push(perimAr);
    warningsEn.push(perimEn);
    project.importNotes = [...(project.importNotes || []), `CAD_PERIMETER_CLEARANCE: ${perimEn}`];
  }

  const headerNoteAr =
    format === 'ai_master_plan'
      ? `تم بناء مخطط المصنع المتكامل بالذكاء الاصطناعي — أبعاد الصالة: ${project.factory.lengthM}م × ${project.factory.widthM}م.`
      : `تم استيراد المخطط الهندسي (${format.toUpperCase()}) — أبعاد الصالة: ${project.factory.lengthM}م × ${project.factory.widthM}م (الوحدة: ${unit}${unitWasGuessed ? ' — تقدير تلقائي' : ''}${unscaledLayout ? ' — بدون مقياس مؤكد' : ''}).`;
  const headerNoteEn =
    format === 'ai_master_plan'
      ? `Built AI Master-Plan layout — Hall: ${project.factory.lengthM}m × ${project.factory.widthM}m.`
      : `Imported ${format.toUpperCase()} engineering layout — Hall: ${project.factory.lengthM}m × ${project.factory.widthM}m (unit: ${unit}${unitWasGuessed ? ' — auto-inferred' : ''}${unscaledLayout ? ' — UNSCALED' : ''}).`;

  const notesAr = [
    headerNoteAr,
    `تم بناء ${machineItems.length} ماكينة/مرحلة، ${conveyors.length} سيور ناقلة، ${zones.length} مناطق${columns.length > 0 ? `، ${columns.length} أعمدة إنشائية` : ''} في 2D و 3D جاهزة للتجوّل والمحاكاة.`,
    ...warningsAr,
    ...(params.extraNotesAr || []),
  ];
  const notesEn = [
    headerNoteEn,
    `Built ${machineItems.length} machines/stages, ${conveyors.length} conveyors, ${zones.length} zones${columns.length > 0 ? `, ${columns.length} structural columns` : ''} in 2D & 3D, ready for walkthrough and simulation.`,
    ...warningsEn,
    ...(params.extraNotesEn || []),
  ];

  return {
    format,
    project,
    detectedUnit: unit,
    unitSource,
    unitWasGuessed,
    requiresUnitConfirmation,
    unscaledLayout,
    assumedScaleDescEn: params.assumedScaleDescEn,
    assumedScaleDescAr: params.assumedScaleDescAr,
    unresolvedBlockRefs,
    unclassifiedEntities,
    entityCount: rawBoxes.length + rawTexts.length,
    machineCount: machineItems.length,
    conveyorCount: conveyors.length,
    zoneCount: zones.length,
    dropReport,
    hasSevereDrop,
    dwgVersion: params.dwgVersion,
    engineLabel: params.engineLabel,
    notesAr,
    notesEn,
    warningsAr,
    warningsEn,
  };
}

/**
 * Parses a standard ASCII AutoCAD DXF drawing into a live 2D + 3D simulatable ProjectData.
 * Reads $INSUNITS, LWPOLYLINE, POLYLINE, LINE clusters, CIRCLE, INSERT (blocks), and TEXT/MTEXT labels.
 */
export function parseDxfToProject(
  dxfText: string,
  fileName = 'CAD Factory Layout',
  options?: { unitOverride?: CadUnitOption; language?: 'en' | 'ar' }
): CadImportSummary {
  const lines = dxfText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: Array<{ code: number; val: string }> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const val = lines[i + 1].trim();
    if (Number.isFinite(code)) pairs.push({ code, val });
  }

  // Detect $INSUNITS from HEADER (0 = Unitless -> not an explicit unit header!)
  let insUnits = 0;
  let hasExplicitUnitHeader = false;
  for (let i = 0; i < pairs.length - 1; i++) {
    if (pairs[i].code === 9 && pairs[i].val === '$INSUNITS') {
      const next = pairs[i + 1];
      if (next && next.code === 70) {
        const val = Number(next.val);
        if (val === 1 || val === 2 || val === 4 || val === 5 || val === 6) {
          insUnits = val;
          hasExplicitUnitHeader = true;
        }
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
  const overrideUnit = options?.unitOverride && options.unitOverride !== 'auto' ? options.unitOverride : undefined;
  const { scale, unit } = overrideUnit
    ? { scale: CAD_UNIT_TO_METERS[overrideUnit], unit: overrideUnit }
    : unitMap[insUnits] || { scale: 1, unit: 'm' as const };

  const rawBoxes: RawCadBox[] = [];
  const rawTexts: RawCadText[] = [];
  const rawSegments: RawCadSegment[] = [];
  const unresolvedBlockRefSet = new Set<string>();
  const unclassifiedEntitySet = new Set<string>();

  // Item 5: Parse BLOCKS section first so INSERT entities resolve to true block footprints
  interface DxfBlockDef {
    name: string;
    baseX: number;
    baseY: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    hasGeometry: boolean;
  }
  const blockDefs = new Map<string, DxfBlockDef>();
  {
    let inBlocks = false;
    let bi = 0;
    let currentBlock: DxfBlockDef | null = null;
    while (bi < pairs.length) {
      const p = pairs[bi];
      if (!inBlocks && p.code === 2 && p.val.toUpperCase() === 'BLOCKS') {
        inBlocks = true;
        bi++;
        continue;
      }
      if (inBlocks && p.code === 0 && p.val.toUpperCase() === 'ENDSEC') {
        break;
      }
      if (!inBlocks || p.code !== 0) {
        bi++;
        continue;
      }
      const etype = p.val.toUpperCase();
      bi++;
      const props: Array<{ code: number; val: string }> = [];
      while (bi < pairs.length && pairs[bi].code !== 0) {
        props.push(pairs[bi]);
        bi++;
      }
      if (etype === 'BLOCK') {
        const bName = (props.find((x) => x.code === 2)?.val || '').trim();
        const baseX = Number(props.find((x) => x.code === 10)?.val || 0) || 0;
        const baseY = Number(props.find((x) => x.code === 20)?.val || 0) || 0;
        currentBlock = bName
          ? {
              name: bName,
              baseX,
              baseY,
              minX: Infinity,
              maxX: -Infinity,
              minY: Infinity,
              maxY: -Infinity,
              hasGeometry: false,
            }
          : null;
      } else if (etype === 'ENDBLK') {
        if (currentBlock && currentBlock.hasGeometry) {
          blockDefs.set(currentBlock.name.toUpperCase(), currentBlock);
        }
        currentBlock = null;
      } else if (currentBlock) {
        const bLayer = props.find((x) => x.code === 8)?.val || '0';
        if (NON_EQUIPMENT_DXF_ENTITY_TYPES.has(etype) || isNonEquipmentCadLayer(bLayer)) continue;
        const addPt = (px: number, py: number) => {
          if (!Number.isFinite(px) || !Number.isFinite(py) || !currentBlock) return;
          currentBlock.minX = Math.min(currentBlock.minX, px);
          currentBlock.maxX = Math.max(currentBlock.maxX, px);
          currentBlock.minY = Math.min(currentBlock.minY, py);
          currentBlock.maxY = Math.max(currentBlock.maxY, py);
          currentBlock.hasGeometry = true;
        };
        if (etype === 'LWPOLYLINE' || etype === 'VERTEX') {
          const xs = props.filter((x) => x.code === 10).map((x) => Number(x.val));
          const ys = props.filter((x) => x.code === 20).map((x) => Number(x.val));
          for (let k = 0; k < Math.min(xs.length, ys.length); k++) addPt(xs[k], ys[k]);
        } else if (etype === 'LINE') {
          addPt(Number(props.find((x) => x.code === 10)?.val), Number(props.find((x) => x.code === 20)?.val));
          addPt(Number(props.find((x) => x.code === 11)?.val), Number(props.find((x) => x.code === 21)?.val));
        } else if (etype === 'CIRCLE' || etype === 'ARC') {
          const cx = Number(props.find((x) => x.code === 10)?.val);
          const cy = Number(props.find((x) => x.code === 20)?.val);
          const r = Math.abs(Number(props.find((x) => x.code === 40)?.val || 0));
          if (Number.isFinite(cx) && Number.isFinite(cy) && r > 0) {
            addPt(cx - r, cy - r);
            addPt(cx + r, cy + r);
          }
        }
      }
    }
  }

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

    // Item 15: Skip HATCH, SOLID, DIMENSION, VIEWPORT, LEADER, and non-equipment layers cleanly
    if (NON_EQUIPMENT_DXF_ENTITY_TYPES.has(entityType)) {
      unclassifiedEntitySet.add(entityType);
      continue;
    }
    if (
      entityType !== 'TEXT' &&
      entityType !== 'MTEXT' &&
      entityType !== 'ATTRIB' &&
      isNonEquipmentCadLayer(layer)
    ) {
      unclassifiedEntitySet.add(`layer:${layer}`);
      continue;
    }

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
            w: w > 1e-6 ? w : 0.4 / scale,
            h: h > 1e-6 ? h : 0.4 / scale,
            rotationDeg: 0,
            layer,
            source: 'polyline',
          });
        }
      }
    } else if (entityType === 'INSERT') {
      const blockName = (props.find((x) => x.code === 2)?.val || '').trim() || 'Machine';
      const x = Number(props.find((x) => x.code === 10)?.val);
      const y = Number(props.find((x) => x.code === 20)?.val);
      const rawSx = Number(props.find((x) => x.code === 41)?.val);
      const rawSy = Number(props.find((x) => x.code === 42)?.val);
      const sx = Number.isFinite(rawSx) && Math.abs(rawSx) > 1e-6 ? Math.abs(rawSx) : 1;
      const sy = Number.isFinite(rawSy) && Math.abs(rawSy) > 1e-6 ? Math.abs(rawSy) : 1;
      const rot = Number(props.find((x) => x.code === 50)?.val || 0) || 0;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        const def = blockDefs.get(blockName.toUpperCase());
        if (def) {
          const bw = Math.max(0.05, (def.maxX - def.minX) * sx);
          const bh = Math.max(0.05, (def.maxY - def.minY) * sy);
          const localCx = ((def.minX + def.maxX) / 2 - def.baseX) * sx;
          const localCy = ((def.minY + def.maxY) / 2 - def.baseY) * sy;
          const rad = (rot * Math.PI) / 180;
          const cosR = Math.cos(rad);
          const sinR = Math.sin(rad);
          const worldCx = x + localCx * cosR - localCy * sinR;
          const worldCy = y + localCx * sinR + localCy * cosR;
          // Apply 90/270-degree rotation cleanly to footprint axes while preserving exact angle
          const normRot = ((Math.round(rot) % 360) + 360) % 360;
          const swapAxes =
            (normRot >= 45 && normRot < 135) || (normRot >= 225 && normRot < 315);
          rawBoxes.push({
            cx: worldCx,
            cy: worldCy,
            w: swapAxes ? bh : bw,
            h: swapAxes ? bw : bh,
            rotationDeg: normRot,
            layer,
            label: decodeAutocadText(blockName.replace(/[_-]+/g, ' ')),
            source: 'insert',
          });
        } else {
          // Item 5: Never silently substitute a fake 1.8x1.3m box for an unresolved block definition
          unresolvedBlockRefSet.add(blockName);
        }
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
    } else if (entityType !== 'POLYLINE' && entityType !== 'VERTEX' && entityType !== 'SEQEND') {
      unclassifiedEntitySet.add(entityType);
    }
  }

  if (rawSegments.length >= 3) {
    rawBoxes.push(...clusterLineSegmentsToBoxes(rawSegments, scale));
  }

  const cleanName = fileName.replace(/\.(dxf|dwg|svg)$/i, '').trim() || 'CAD Factory Layout';
  return buildProjectFromCadGeometry({
    name: cleanName,
    sourceFileName: fileName,
    sourceFileHash: sha256HexSync(dxfText),
    rawBoxes,
    rawTexts,
    unitScaleToMeters: scale,
    detectedUnit: unit,
    hasExplicitUnitHeader,
    unitOverride: options?.unitOverride,
    language: options?.language,
    format: 'dxf',
    invertY: true,
    engineLabel: 'CAD DXF Importer',
    unresolvedBlockRefs: Array.from(unresolvedBlockRefSet),
    unclassifiedEntities: Array.from(unclassifiedEntitySet),
  });
}

function parseSvgLengthAttr(raw?: string): { value: number; unit: string } | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(mm|cm|m|in|ft|pt|px)?$/i);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  return { value, unit: (m[2] || '').toLowerCase() };
}

/**
 * Parses an SVG architectural / CAD floorplan into a live 2D + 3D ProjectData.
 * Item 3: Honors declared physical units & viewBox; when neither exists, either honors
 * user unitOverride, infers mm for large CAD-coordinate SVGs with explicit disclosure, or
 * marks any fallback scale explicitly as assumed/UNSCALED.
 */
export function parseSvgToProject(
  svgText: string,
  fileName = 'SVG Factory Layout',
  options?: { unitOverride?: CadUnitOption; language?: 'en' | 'ar' }
): CadImportSummary {
  const rawBoxes: RawCadBox[] = [];
  const rawTexts: RawCadText[] = [];

  // Parse root <svg> physical width/height units and viewBox
  const svgTagMatch = svgText.match(/<svg\b([^>]*)>/i);
  const svgAttrs = svgTagMatch?.[1] || '';
  const rootWidth = parseSvgLengthAttr(svgAttrs.match(/\bwidth=["']([^"']+)["']/i)?.[1]);
  const rootHeight = parseSvgLengthAttr(svgAttrs.match(/\bheight=["']([^"']+)["']/i)?.[1]);
  const vbMatch = svgAttrs.match(/\bviewBox=["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)\s*["']/i);
  const vbW = vbMatch ? Number(vbMatch[3]) : undefined;
  const vbH = vbMatch ? Number(vbMatch[4]) : undefined;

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

  let maxCoord = 0;
  for (const b of rawBoxes) maxCoord = Math.max(maxCoord, b.cx + b.w / 2, b.cy + b.h / 2);

  const svgUnitMap: Record<string, { toMeters: number; unit: CadImportSummary['detectedUnit'] }> = {
    mm: { toMeters: 0.001, unit: 'mm' },
    cm: { toMeters: 0.01, unit: 'cm' },
    m: { toMeters: 1, unit: 'm' },
    in: { toMeters: 0.0254, unit: 'in' },
    ft: { toMeters: 0.3048, unit: 'ft' },
    pt: { toMeters: 0.000352778, unit: 'mm' },
  };

  let scale = 1;
  let detectedUnit: CadImportSummary['detectedUnit'] = 'm';
  let hasExplicitUnitHeader = false;
  let preserveBaseScale = false;
  let unscaledLayout = false;
  let assumedScaleDescEn: string | undefined;
  let assumedScaleDescAr: string | undefined;

  const overrideUnit = options?.unitOverride && options.unitOverride !== 'auto' ? options.unitOverride : undefined;
  const physicalDim = (rootWidth && svgUnitMap[rootWidth.unit] ? rootWidth : undefined) ||
    (rootHeight && svgUnitMap[rootHeight.unit] ? rootHeight : undefined);

  if (overrideUnit) {
    scale = CAD_UNIT_TO_METERS[overrideUnit];
    detectedUnit = overrideUnit;
    hasExplicitUnitHeader = true;
    preserveBaseScale = true;
  } else if (physicalDim && svgUnitMap[physicalDim.unit]) {
    const uInfo = svgUnitMap[physicalDim.unit];
    if (rootWidth && svgUnitMap[rootWidth.unit] && vbW && vbW > 0) {
      const physMetersW = rootWidth.value * svgUnitMap[rootWidth.unit].toMeters;
      scale = physMetersW / vbW;
    } else if (rootHeight && svgUnitMap[rootHeight.unit] && vbH && vbH > 0) {
      const physMetersH = rootHeight.value * svgUnitMap[rootHeight.unit].toMeters;
      scale = physMetersH / vbH;
    } else {
      scale = uInfo.toMeters;
    }
    detectedUnit = scale <= 0.002 ? 'mm' : scale <= 0.02 ? 'cm' : uInfo.unit;
    hasExplicitUnitHeader = true;
    preserveBaseScale = true;
  } else {
    // Unitless SVG: check if coordinates are millimeter CAD coordinates (e.g. 12,000x8,000 or 50,000x30,000)
    const nonBoundaryDims = rawBoxes
      .map((b) => Math.max(b.w, b.h))
      .filter((d) => d > 0 && d < maxCoord * 0.7)
      .sort((a, b) => a - b);
    const medDim = nonBoundaryDims.length > 0 ? nonBoundaryDims[Math.floor(nonBoundaryDims.length / 2)] : 0;

    if (maxCoord >= 4000 && medDim >= 300) {
      scale = 0.001;
      detectedUnit = 'mm';
      hasExplicitUnitHeader = false;
      preserveBaseScale = true;
      unscaledLayout = true;
      assumedScaleDescEn = `Assumed SVG scale 1 unit = 1 mm (0.001 m/unit) because SVG declared no physical unit — select the true unit and Re-import if different.`;
      assumedScaleDescAr = `مقياس SVG افتراضي (1 وحدة = 1 مم = 0.001 م) لعدم وجود وحدة صريحة داخل ملف الـ SVG — اختر الوحدة الصحيحة وأعد الاستيراد إذا اختلفت.`;
    } else if (maxCoord > 120) {
      scale = 32 / maxCoord;
      detectedUnit = 'm';
      hasExplicitUnitHeader = false;
      preserveBaseScale = true;
      unscaledLayout = true;
      assumedScaleDescEn = `Assumed SVG fallback scale (${scale.toFixed(4)} m/unit, mapping ${Math.round(maxCoord)} SVG units to 32m) because SVG declared no physical unit — layout marked UNSCALED until unit is confirmed.`;
      assumedScaleDescAr = `مقياس SVG افتراضي (${scale.toFixed(4)} م/وحدة بتحويل ${Math.round(maxCoord)} وحدة إلى 32م) لعدم وجود وحدة صريحة داخل الـ SVG — المخطط غير مؤكد المقياس حتى اختيار الوحدة.`;
    } else {
      scale = 1;
      detectedUnit = 'm';
      hasExplicitUnitHeader = false;
      preserveBaseScale = true;
      unscaledLayout = true;
      assumedScaleDescEn = `Assumed SVG scale 1 unit = 1 m because SVG declared no physical unit — confirm unit if drawing is in cm/mm/ft/in.`;
      assumedScaleDescAr = `مقياس SVG افتراضي (1 وحدة = 1 متر) لعدم وجود وحدة صريحة داخل الـ SVG — أكّد الوحدة إذا كان الرسم بـ سم/مم/قدم/بوصة.`;
    }
  }

  const svgExplicitHallDims =
    !overrideUnit &&
    rootWidth &&
    rootHeight &&
    svgUnitMap[rootWidth.unit] &&
    svgUnitMap[rootHeight.unit]
      ? {
          lengthM: rootWidth.value * svgUnitMap[rootWidth.unit].toMeters,
          widthM: rootHeight.value * svgUnitMap[rootHeight.unit].toMeters,
        }
      : undefined;

  const cleanName = fileName.replace(/\.svg$/i, '').trim() || 'SVG Factory Layout';
  return buildProjectFromCadGeometry({
    name: cleanName,
    sourceFileName: fileName,
    sourceFileHash: sha256HexSync(svgText),
    rawBoxes,
    rawTexts,
    unitScaleToMeters: scale,
    detectedUnit,
    hasExplicitUnitHeader,
    preserveBaseScale,
    ...(svgExplicitHallDims ? { explicitHallDims: svgExplicitHallDims } : {}),
    unitOverride: options?.unitOverride,
    language: options?.language,
    format: 'svg',
    invertY: false,
    engineLabel: 'CAD SVG Importer',
    unscaledLayout,
    assumedScaleDescEn,
    assumedScaleDescAr,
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
    sourceFileName: fileName,
    sourceFileHash: sha256HexSync(bytes),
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
 * Parses Gemini Vision layout JSON — and if a massive multi-department factory response was truncated
 * mid-array due to output token limits, salvages every completed item object cleanly instead of throwing!
 */
export function parsePossiblyTruncatedLayoutJson(rawText: string): GeminiVisionLayoutPayload | null {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  if (firstBrace < 0) return null;

  // Fast path: valid complete JSON
  const lastBrace = cleaned.lastIndexOf('}');
  if (lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as GeminiVisionLayoutPayload;
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Fall through to truncated-array recovery
    }
  }

  // Recovery path: extract header metadata + all completed `{...}` objects inside `"items": [...]`
  const slice = cleaned.slice(firstBrace);
  const nameMatch = slice.match(/"factoryName"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const lenMatch = slice.match(/"lengthM"\s*:\s*(\d+(?:\.\d+)?)/);
  const widMatch = slice.match(/"widthM"\s*:\s*(\d+(?:\.\d+)?)/);
  const itemsKeyIdx = slice.search(/"items"\s*:\s*\[/);
  if (itemsKeyIdx < 0) return null;

  const arrStart = slice.indexOf('[', itemsKeyIdx);
  if (arrStart < 0) return null;

  const recoveredItems: NonNullable<GeminiVisionLayoutPayload['items']> = [];
  let inStr = false;
  let escape = false;
  let depth = 0;
  let objStart = -1;

  for (let i = arrStart + 1; i < slice.length; i++) {
    const ch = slice[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\' && inStr) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && objStart >= 0) {
        try {
          const item = JSON.parse(slice.slice(objStart, i + 1)) as NonNullable<
            GeminiVisionLayoutPayload['items']
          >[number];
          if (item && typeof item === 'object') recoveredItems.push(item);
        } catch {
          // Skip malformed single item
        }
        objStart = -1;
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }

  if (recoveredItems.length === 0) return null;
  return {
    factoryName: nameMatch ? nameMatch[1].replace(/\\"/g, '"') : undefined,
    lengthM: lenMatch ? Number(lenMatch[1]) : undefined,
    widthM: widMatch ? Number(widMatch[1]) : undefined,
    items: recoveredItems,
  };
}

/**
 * Shared high-accuracy Gemini Vision / Multimodal PDF & Blueprint extractor with automatic model failover,
 * high maxOutputTokens (65536) for massive multi-department factories, and truncated-JSON recovery.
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

      const sendWithTokens = (maxTokens: number) =>
        fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.15,
              maxOutputTokens: maxTokens,
              responseMimeType: 'application/json',
            },
          }),
        });

      const preferredMaxTokens = /1\.5|2\.0-flash-lite/i.test(modelId) ? 8192 : 65536;
      let resp = await sendWithTokens(preferredMaxTokens);
      // If a model rejects 65536 maxOutputTokens with HTTP 400, retry cleanly with 8192
      if (resp.status === 400 && preferredMaxTokens > 8192) {
        resp = await sendWithTokens(8192);
      }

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
      const parsed = parsePossiblyTruncatedLayoutJson(rawText);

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
1. Read EVERY visible wall dimension, room/warehouse/zone label, production/assembly line conveyor, machine/injection/welding/press block, storage rack/supermarket, and utility room ONLY from what is ACTUALLY drawn in this file.
2. NEVER invent generic stations that do not exist in the drawing. Preserve exact Arabic or English labels written on the drawing (and use the extracted CAD text coordinates provided below as ground truth when small text is dense!).
3. Coordinate system: origin (0, 0) is TOP-LEFT corner of the active factory hall; +cx goes RIGHT (0..lengthM); +cy goes DOWN (0..widthM). All units in METERS.
4. Preserve the EXACT 2D spatial layout: if the drawing has warehouses on the top/middle, parallel assembly conveyor lines on the right, injection molding machine rows at the bottom-left, and offices/labs along the edge, place EVERY item at its EXACT matching (cx, cy) position and realistic (w, h) footprint!
5. Set realistic factory hall lengthM (12..450) and widthM (10..250) directly from the printed CAD dimensions (e.g. 247m x 151m or 40m x 20m). Ignore empty unbuilt future land plots outside the main factory building if present.
6. Include ALL major zones/warehouses (layer: zone_raw / zone_fg / zone_maintenance / zone_office), ALL production/assembly conveyor lines (layer: conveyor, with realistic long w/h!), AND ALL labeled machine bays/rows (layer: injection / welder / press / cnc / paint / pack / test / rack / assembly). Return 15 to 120 items for large multi-department plants — never summarize a huge factory into only 3–5 generic boxes!
7. Return STRICT RAW JSON ONLY (no markdown, no explanation):
{
  "factoryName": "string (title from drawing or filename)",
  "lengthM": number,
  "widthM": number,
  "items": [
    {
      "label": "Exact machine/zone/conveyor name from drawing",
      "layer": "press|welder|cnc|robot|injection|paint|pack|test|assembly|conveyor|roller_conveyor|rack|forklift|zone_raw|zone_fg|zone_dispatch|zone_receiving|zone_aisle|zone_maintenance|zone_office|column",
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
  language?: 'en' | 'ar';
}): Promise<CadImportSummary> {
  const lang = params.language ?? 'en';
  const cleanName = params.fileName.replace(/\.(png|jpe?g|webp|bmp)$/i, '').trim() || 'Blueprint Factory';

  if (!params.apiKey?.trim()) {
    throw new LocalizedCadError(
      'Reading blueprint images (PNG/JPG) accurately requires a Gemini API key (free from AI Studio) in Settings above, or upload a CAD file (DWG/DXF/SVG) for offline geometric parsing.',
      'قراءة صور المخططات (PNG/JPG) بدقة حقيقية تحتاج تفعيل مفتاح Gemini API (مجاني من AI Studio) من زر الإعدادات بالأعلى، أو ارفع ملف AutoCAD بصيغة DWG/DXF/SVG للقراءة الهندسية المباشرة بدون إنترنت.',
      lang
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
    throw new LocalizedCadError(
      `Failed to analyze blueprint image via Gemini Vision (${vision.errorMessage || 'Unknown error'}). Check your Gemini API key and selected model in Settings.`,
      `تعذّر تحليل صورة المخطط عبر Gemini Vision (${vision.errorMessage || 'خطأ غير معروف'}). تأكد من صحة مفتاح Gemini API والموديل المختار في الإعدادات.`,
      lang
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
    throw new LocalizedCadError(
      'Gemini Vision could not find clear machines or zones in this image. Try uploading a sharper image or a DWG/DXF/PDF file.',
      'لم يجد Gemini Vision عناصر واضحة في الصورة. جرّب رفع صورة أوضح أو ملف DWG/DXF/PDF.',
      lang
    );
  }

  const blueprintUnderlay: FactoryBlueprintUnderlay | undefined =
    params.base64Data && params.base64Data.length < 2_400_000
      ? {
          dataUrl: `data:${params.mimeType || 'image/jpeg'};base64,${params.base64Data}`,
          opacity: 0.32,
          visible: true,
        }
      : undefined;

  return buildProjectFromCadGeometry({
    name: (parsed.factoryName || cleanName).trim(),
    rawBoxes,
    rawTexts: [],
    unitScaleToMeters: 1,
    detectedUnit: 'm',
    hasExplicitUnitHeader: true,
    language: lang,
    format: 'blueprint_image',
    invertY: false,
    explicitHallDims:
      Number.isFinite(Number(parsed.lengthM)) && Number.isFinite(Number(parsed.widthM))
        ? { lengthM: Number(parsed.lengthM), widthM: Number(parsed.widthM) }
        : undefined,
    blueprintUnderlay,
    engineLabel: `Gemini Vision (${vision.modelUsed})`,
    extraNotesAr: [
      `تمت قراءة صورة المخطط بدقة عالية عبر ${vision.modelUsed} واستخراج ${rawBoxes.length} عنصر فعلي كما هو مرسوم في الصورة.`,
    ],
    extraNotesEn: [
      `Reconstructed ${rawBoxes.length} real elements directly from high-resolution blueprint via ${vision.modelUsed}.`,
    ],
  });
}
