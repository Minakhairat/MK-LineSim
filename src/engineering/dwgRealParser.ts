import type { DwgDatabase, DwgEntity, LibreDwgEx } from '@mlightcad/libredwg-web';
import type { FactoryBlueprintUnderlay } from '../types/project';
import { sha256HexSync } from '../utils/appVersion';
import {
  CadImportSummary,
  CadUnitOption,
  DWG_VERSION_MAP,
  LocalizedCadError,
  RawCadBox,
  RawCadSegment,
  RawCadText,
  buildBlueprintVisionPrompt,
  buildProjectFromCadGeometry,
  buildSemanticBoxesFromCadTexts,
  callGeminiLayoutVision,
  clusterLineSegmentsToBoxes,
  decodeAutocadText,
  mergeNearbyCadTexts,
} from './cadLayoutImporter';

interface Affine2D {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  rotRad: number;
}

const IDENTITY_TRANSFORM: Affine2D = { tx: 0, ty: 0, sx: 1, sy: 1, rotRad: 0 };

function applyTransform(p: { x: number; y: number }, t: Affine2D): { x: number; y: number } {
  const sx = p.x * t.sx;
  const sy = p.y * t.sy;
  const c = Math.cos(t.rotRad);
  const s = Math.sin(t.rotRad);
  return {
    x: sx * c - sy * s + t.tx,
    y: sx * s + sy * c + t.ty,
  };
}

function composeTransform(outer: Affine2D, inner: Affine2D): Affine2D {
  const origin = applyTransform({ x: inner.tx, y: inner.ty }, outer);
  return {
    tx: origin.x,
    ty: origin.y,
    sx: outer.sx * inner.sx,
    sy: outer.sy * inner.sy,
    rotRad: outer.rotRad + inner.rotRad,
  };
}

interface BlockBoundsInfo {
  name: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  entityCount: number;
  entities: DwgEntity[];
  innerTexts: string[];
}

function getEntityPoints(ent: DwgEntity): Array<{ x: number; y: number }> {
  const e = ent as unknown as Record<string, unknown>;
  const type = String(e.type || '').toUpperCase();
  const pts: Array<{ x: number; y: number }> = [];

  if (type === 'LINE') {
    const sp = e.startPoint as { x: number; y: number } | undefined;
    const ep = e.endPoint as { x: number; y: number } | undefined;
    if (sp && Number.isFinite(sp.x) && Number.isFinite(sp.y)) pts.push({ x: sp.x, y: sp.y });
    if (ep && Number.isFinite(ep.x) && Number.isFinite(ep.y)) pts.push({ x: ep.x, y: ep.y });
  } else if (type === 'LWPOLYLINE' || type === 'POLYLINE2D' || type === 'POLYLINE3D' || type === 'POLYLINE') {
    const verts = (e.vertices as Array<{ x: number; y: number }> | undefined) || [];
    for (const v of verts) {
      if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) pts.push({ x: v.x, y: v.y });
    }
  } else if (type === 'CIRCLE' || type === 'ARC') {
    const c = e.center as { x: number; y: number } | undefined;
    const r = Math.abs(Number(e.radius || 0));
    if (c && Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(r)) {
      pts.push({ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r });
    }
  } else if (type === 'ELLIPSE') {
    const c = e.center as { x: number; y: number } | undefined;
    const mj = e.majorAxisEndPoint as { x: number; y: number } | undefined;
    if (c && mj) {
      const r = Math.hypot(mj.x, mj.y);
      pts.push({ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r });
    }
  } else if (type === 'SOLID' || type === '3DFACE' || type === 'TRACE') {
    for (const key of ['corner1', 'corner2', 'corner3', 'corner4']) {
      const c = e[key] as { x: number; y: number } | undefined;
      if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) pts.push({ x: c.x, y: c.y });
    }
  } else if (type === 'SPLINE') {
    const cps =
      (e.controlPoints as Array<{ x: number; y: number }> | undefined) ||
      (e.fitPoints as Array<{ x: number; y: number }> | undefined) ||
      [];
    for (const p of cps) {
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) pts.push({ x: p.x, y: p.y });
    }
  }
  return pts;
}

function getEntityText(ent: DwgEntity): { text: string; x: number; y: number } | null {
  const e = ent as unknown as Record<string, unknown>;
  const type = String(e.type || '').toUpperCase();
  if (type === 'TEXT' || type === 'ATTRIB' || type === 'ATTDEF') {
    const raw = String(e.text || '');
    const sp = (e.startPoint || e.insertionPoint || e.endPoint) as { x: number; y: number } | undefined;
    const text = decodeAutocadText(raw);
    if (text && sp && Number.isFinite(sp.x) && Number.isFinite(sp.y)) {
      return { text, x: sp.x, y: sp.y };
    }
  } else if (type === 'MTEXT') {
    const raw = String(e.text || '');
    const ip = e.insertionPoint as { x: number; y: number } | undefined;
    const text = decodeAutocadText(raw);
    if (text && ip && Number.isFinite(ip.x) && Number.isFinite(ip.y)) {
      return { text, x: ip.x, y: ip.y };
    }
  }
  return null;
}

function resolveUnitFromHeader(insUnits?: number): { scale: number; unit: CadImportSummary['detectedUnit'] } {
  const unitMap: Record<number, { scale: number; unit: CadImportSummary['detectedUnit'] }> = {
    1: { scale: 0.0254, unit: 'in' },
    2: { scale: 0.3048, unit: 'ft' },
    4: { scale: 0.001, unit: 'mm' },
    5: { scale: 0.01, unit: 'cm' },
    6: { scale: 1, unit: 'm' },
  };
  return unitMap[insUnits || 0] || { scale: 1, unit: 'm' };
}

const NON_EQUIPMENT_LAYER_RE =
  /(?:^|[\s_\-.])(?:defpoints|dim|dims|dimension|dimensions|hatch|anno|annotation|title|titleblock|border|frame|viewport|vport|grid|axis|axes|center|centerline|hidden|construction|xline|notes?|legend|north|scale)(?:$|[\s_\-.])/i;

function isMeaningfulEquipmentLabel(label: string): boolean {
  const s = label.trim();
  if (s.length < 2 || s.length > 48) return false;
  // Filter anonymous AutoCAD block handles like A$C3F12A or U123 or pure numbers
  if (/^(?:A\$C[0-9A-F]+|\*?[UDX]\d+|\d+(?:\.\d+)?)$/i.test(s)) return false;
  return true;
}

/**
 * Pure geometry extractor from a decoded GNU LibreDWG `DwgDatabase`.
 * Isolates `*Model_Space` (ignoring Paper Space title blocks that would corrupt world bounds),
 * skips off/frozen layers and non-equipment annotation layers, expands `BLOCK_RECORD` definitions,
 * resolves `INSERT` scale/rotation/attribs, reconstructs rectangles from `LINE` clusters,
 * and decodes Arabic/English `TEXT`/`MTEXT`.
 */
export function extractGeometryFromDwgDatabase(db: DwgDatabase): {
  rawBoxes: RawCadBox[];
  rawTexts: RawCadText[];
  unitScaleToMeters: number;
  detectedUnit: CadImportSummary['detectedUnit'];
  totalModelEntities: number;
  totalRawSegments: number;
  blockCount: number;
} {
  const headerUnits = resolveUnitFromHeader(db.header?.INSUNITS);
  const blockMap = new Map<string, BlockBoundsInfo>();

  // Collect off/frozen layers so hidden reference drawings don't pollute the factory layout
  const hiddenLayers = new Set<string>();
  const layerEntries = db.tables?.LAYER?.entries || [];
  for (const lay of layerEntries) {
    const lRec = lay as unknown as { name?: string; off?: boolean; frozen?: boolean };
    if (lRec.name && (lRec.off === true || lRec.frozen === true)) {
      hiddenLayers.add(lRec.name.toLowerCase());
    }
  }

  const blockEntries = db.tables?.BLOCK_RECORD?.entries || [];
  let modelSpaceEntities: DwgEntity[] | null = null;
  for (const br of blockEntries) {
    const name = String(br.name || '');
    if (!name) continue;
    const upper = name.toUpperCase();
    const ents = Array.isArray(br.entities) ? br.entities : [];
    if (upper === '*MODEL_SPACE' || upper === 'MODEL_SPACE') {
      if (ents.length > 0) {
        modelSpaceEntities = ents;
      }
      continue;
    }
    // Skip paper space & dimension/hatch system blocks
    if (upper.startsWith('*PAPER_SPACE') || upper.startsWith('*D')) {
      continue;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const innerTexts: string[] = [];

    for (const ent of ents) {
      const pts = getEntityPoints(ent);
      for (const p of pts) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
      const txt = getEntityText(ent);
      if (txt && txt.text.length >= 2 && txt.text.length <= 48) {
        innerTexts.push(txt.text);
      }
    }

    if (Number.isFinite(minX) && Number.isFinite(minY)) {
      blockMap.set(name.toLowerCase(), {
        name,
        minX,
        maxX,
        minY,
        maxY,
        width: Math.max(0, maxX - minX),
        height: Math.max(0, maxY - minY),
        cx: (minX + maxX) / 2,
        cy: (minY + maxY) / 2,
        entityCount: ents.length,
        entities: ents,
        innerTexts,
      });
    } else if (ents.length > 0) {
      blockMap.set(name.toLowerCase(), {
        name,
        minX: -0.9,
        maxX: 0.9,
        minY: -0.65,
        maxY: 0.65,
        width: 1.8,
        height: 1.3,
        cx: 0,
        cy: 0,
        entityCount: ents.length,
        entities: ents,
        innerTexts,
      });
    }
  }

  const rawBoxes: RawCadBox[] = [];
  const rawTexts: RawCadText[] = [];
  const rawSegments: RawCadSegment[] = [];

  // Prefer *Model_Space strictly so *Paper_Space title blocks never corrupt world coordinates
  const modelEntities =
    modelSpaceEntities && modelSpaceEntities.length > 0
      ? modelSpaceEntities
      : Array.isArray(db.entities)
      ? db.entities
      : [];

  // Estimate drawing unit scale if header was unitless (INSUNITS=0)
  let probeScale = headerUnits.scale;
  let probeUnit = headerUnits.unit;
  if (!db.header?.INSUNITS || db.header.INSUNITS === 0) {
    let pMinX = Infinity;
    let pMaxX = -Infinity;
    let pMinY = Infinity;
    let pMaxY = -Infinity;
    for (const ent of modelEntities.slice(0, 1500)) {
      const e = ent as unknown as Record<string, unknown>;
      const layer = String(e.layer || '0');
      if (hiddenLayers.has(layer.toLowerCase())) continue;
      for (const p of getEntityPoints(ent)) {
        pMinX = Math.min(pMinX, p.x);
        pMaxX = Math.max(pMaxX, p.x);
        pMinY = Math.min(pMinY, p.y);
        pMaxY = Math.max(pMaxY, p.y);
      }
      if (String(e.type || '').toUpperCase() === 'INSERT') {
        const ip = e.insertionPoint as { x: number; y: number } | undefined;
        if (ip && Number.isFinite(ip.x) && Number.isFinite(ip.y)) {
          pMinX = Math.min(pMinX, ip.x);
          pMaxX = Math.max(pMaxX, ip.x);
          pMinY = Math.min(pMinY, ip.y);
          pMaxY = Math.max(pMaxY, ip.y);
        }
      }
    }
    const span = Number.isFinite(pMinX) ? Math.max(pMaxX - pMinX, pMaxY - pMinY) : 0;
    if (span > 2500) {
      probeScale = 0.001;
      probeUnit = 'mm';
    } else if (span > 250) {
      probeScale = 0.01;
      probeUnit = 'cm';
    }
  }

  let walkedCount = 0;
  const MAX_WALKED_ENTITIES = 150_000;
  const walkEntities = (
    entities: DwgEntity[],
    tf: Affine2D,
    depth: number,
    visitedBlocks: Set<string>
  ) => {
    for (const ent of entities) {
      if (++walkedCount > MAX_WALKED_ENTITIES) return;
      const e = ent as unknown as Record<string, unknown>;
      const type = String(e.type || '').toUpperCase();
      const layer = String(e.layer || '0');
      if (hiddenLayers.has(layer.toLowerCase())) continue;
      const isNonEquipLayer = NON_EQUIPMENT_LAYER_RE.test(layer);
      if (isNonEquipLayer && type !== 'TEXT' && type !== 'MTEXT' && type !== 'ATTRIB' && type !== 'ATTDEF') {
        continue;
      }

      if (type === 'INSERT') {
        const blockName = String(e.name || '').trim();
        const blockKey = blockName.toLowerCase();
        const ip = (e.insertionPoint as { x: number; y: number } | undefined) || { x: 0, y: 0 };
        const sx = Number(e.xScale || 1) || 1;
        const sy = Number(e.yScale || 1) || 1;
        const rotRad = Number(e.rotation || 0) || 0;

        // Collect ATTRIB text attached to this INSERT
        const attribs = (e.attribs as Array<{ text?: string }> | undefined) || [];
        const attribLabels = attribs
          .map((a) => decodeAutocadText(String(a.text || '')))
          .filter((s) => s.length >= 2 && s.length <= 45);

        const blockInfo = blockMap.get(blockKey);
        const childTf = composeTransform(tf, {
          tx: ip.x,
          ty: ip.y,
          sx,
          sy,
          rotRad,
        });

        // If this block is a large floorplan container / XREF wrapper, recursively unpack its entities (cycle-safe!)
        if (
          blockInfo &&
          depth < 3 &&
          !visitedBlocks.has(blockKey) &&
          blockInfo.entities.length >= 10 &&
          Math.max(blockInfo.width * Math.abs(childTf.sx), blockInfo.height * Math.abs(childTf.sy)) * probeScale >= 12
        ) {
          const nextVisited = new Set(visitedBlocks);
          nextVisited.add(blockKey);
          walkEntities(blockInfo.entities, childTf, depth + 1, nextVisited);
          continue;
        }

        const localW = blockInfo && blockInfo.width > 0 ? blockInfo.width : 1.8 / probeScale;
        const localH = blockInfo && blockInfo.height > 0 ? blockInfo.height : 1.3 / probeScale;
        const localCx = blockInfo ? blockInfo.cx : 0;
        const localCy = blockInfo ? blockInfo.cy : 0;

        const worldCenter = applyTransform({ x: localCx, y: localCy }, childTf);
        const worldW = Math.max(0.4 / probeScale, localW * Math.abs(childTf.sx));
        const worldH = Math.max(0.4 / probeScale, localH * Math.abs(childTf.sy));
        const rotDeg = Math.round(((childTf.rotRad * 180) / Math.PI) % 360);

        const cleanBlockName = blockName.startsWith('*')
          ? ''
          : decodeAutocadText(blockName.replace(/[_-]+/g, ' '));
        const bestLabel =
          attribLabels[0] ||
          blockInfo?.innerTexts.find((t) => t.length >= 2) ||
          cleanBlockName;

        rawBoxes.push({
          cx: worldCenter.x,
          cy: worldCenter.y,
          w: worldW,
          h: worldH,
          rotationDeg: Number.isFinite(rotDeg) ? rotDeg : 0,
          layer,
          label: bestLabel,
          source: 'insert',
        });
      } else if (type === 'LWPOLYLINE' || type === 'POLYLINE2D' || type === 'POLYLINE3D' || type === 'POLYLINE') {
        const verts = (e.vertices as Array<{ x: number; y: number }> | undefined) || [];
        const pts = verts
          .filter((v) => v && Number.isFinite(v.x) && Number.isFinite(v.y))
          .map((v) => applyTransform(v, tf));
        if (pts.length === 2) {
          rawSegments.push({ x1: pts[0].x, y1: pts[0].y, x2: pts[1].x, y2: pts[1].y, layer });
        } else if (pts.length >= 3) {
          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (const p of pts) {
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
          }
          const w = maxX - minX;
          const h = maxY - minY;
          if (Math.max(w, h) * probeScale >= 0.35) {
            rawBoxes.push({
              cx: (minX + maxX) / 2,
              cy: (minY + maxY) / 2,
              w: Math.max(w, 0.35 / probeScale),
              h: Math.max(h, 0.35 / probeScale),
              rotationDeg: 0,
              layer,
              source: 'polyline',
            });
          }
        }
      } else if (type === 'LINE') {
        const sp = e.startPoint as { x: number; y: number } | undefined;
        const ep = e.endPoint as { x: number; y: number } | undefined;
        if (sp && ep && Number.isFinite(sp.x) && Number.isFinite(ep.x)) {
          const p1 = applyTransform(sp, tf);
          const p2 = applyTransform(ep, tf);
          const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
          if (/conv|belt|roller|سير|ناقل/i.test(layer) && len * probeScale >= 1.0) {
            const rot = Math.round((Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI);
            rawBoxes.push({
              cx: (p1.x + p2.x) / 2,
              cy: (p1.y + p2.y) / 2,
              w: len,
              h: 0.85 / probeScale,
              rotationDeg: rot,
              layer,
              source: 'line_conveyor',
            });
          } else {
            rawSegments.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, layer });
          }
        }
      } else if (type === 'CIRCLE') {
        const c = e.center as { x: number; y: number } | undefined;
        const r = Math.abs(Number(e.radius || 0)) * Math.max(Math.abs(tf.sx), Math.abs(tf.sy));
        if (c && Number.isFinite(c.x) && r * probeScale >= 0.28) {
          const wc = applyTransform(c, tf);
          rawBoxes.push({
            cx: wc.x,
            cy: wc.y,
            w: r * 2,
            h: r * 2,
            rotationDeg: 0,
            layer,
            source: 'circle',
          });
        }
      } else if (type === 'SOLID' || type === '3DFACE') {
        const pts = getEntityPoints(ent).map((p) => applyTransform(p, tf));
        if (pts.length >= 3) {
          const xs = pts.map((p) => p.x);
          const ys = pts.map((p) => p.y);
          const w = Math.max(...xs) - Math.min(...xs);
          const h = Math.max(...ys) - Math.min(...ys);
          if (Math.max(w, h) * probeScale >= 0.4) {
            rawBoxes.push({
              cx: (Math.min(...xs) + Math.max(...xs)) / 2,
              cy: (Math.min(...ys) + Math.max(...ys)) / 2,
              w,
              h,
              rotationDeg: 0,
              layer,
              source: 'polyline',
            });
          }
        }
      } else {
        const txt = getEntityText(ent);
        if (txt) {
          const wp = applyTransform({ x: txt.x, y: txt.y }, tf);
          rawTexts.push({ x: wp.x, y: wp.y, text: txt.text, layer });
        }
      }
    }
  };

  walkEntities(modelEntities, IDENTITY_TRANSFORM, 0, new Set());

  if (rawSegments.length >= 3) {
    rawBoxes.push(...clusterLineSegmentsToBoxes(rawSegments, probeScale));
  }

  return {
    rawBoxes,
    rawTexts,
    unitScaleToMeters: probeScale,
    detectedUnit: probeUnit,
    totalModelEntities: modelEntities.length,
    totalRawSegments: rawSegments.length,
    blockCount: blockMap.size,
  };
}

let cachedLibreDwgPromise: Promise<LibreDwgEx> | null = null;

async function getLibreDwgInstance(): Promise<LibreDwgEx> {
  if (!cachedLibreDwgPromise) {
    cachedLibreDwgPromise = (async () => {
      const mod = await import('@mlightcad/libredwg-web');
      const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
      if (isBrowser) {
        const rawBase =
          (typeof import.meta !== 'undefined' &&
            (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
          '/';
        const base = rawBase.replace(/\/$/, '');
        return mod.LibreDwg.create(`${base}/wasm`);
      }
      return mod.LibreDwg.create();
    })().catch((err) => {
      cachedLibreDwgPromise = null;
      throw err;
    });
  }
  return cachedLibreDwgPromise;
}

/**
 * Normalizes a LibreDWG-generated SVG for high-contrast rasterization:
 * - Parses `viewBox` and replaces `width="100%" height="100%"` with explicit pixel dimensions preserving exact aspect ratio.
 * - Remaps AutoCAD default white strokes/fills (`#ffffff`, `rgb(255,255,255)`) to crisp dark ink (`#0f172a`)
 *   and pure bright yellow to readable dark amber (`#b45309`) so lines never vanish on a white canvas.
 * - Slightly increases hairline `stroke-width="0.1%"` so fine CAD geometry stays legible at JPEG resolution.
 */
export function normalizeDwgSvgForVision(
  svgText: string,
  maxDim = 1900
): { svg: string; width: number; height: number } {
  let out = svgText.trim();
  let width = maxDim;
  let height = Math.round(maxDim * 0.65);

  const vbMatch = out.match(/viewBox\s*=\s*["']\s*([+-]?[\d.eE+-]+)\s+([+-]?[\d.eE+-]+)\s+([+-]?[\d.eE+-]+)\s+([+-]?[\d.eE+-]+)\s*["']/i);
  if (vbMatch) {
    const vbW = Math.abs(Number(vbMatch[3]));
    const vbH = Math.abs(Number(vbMatch[4]));
    if (Number.isFinite(vbW) && Number.isFinite(vbH) && vbW > 1e-6 && vbH > 1e-6) {
      const aspect = vbW / vbH;
      if (aspect >= 1) {
        width = maxDim;
        height = Math.max(320, Math.round(maxDim / aspect));
      } else {
        height = maxDim;
        width = Math.max(320, Math.round(maxDim * aspect));
      }
    }
  }

  // Replace percentage width/height on root <svg> with concrete pixel dimensions
  out = out.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
    let cleanAttrs = attrs
      .replace(/\bwidth\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\bheight\s*=\s*["'][^"']*["']/gi, '');
    if (!/\bstyle\s*=/i.test(cleanAttrs)) {
      cleanAttrs += ' style="background:#ffffff"';
    }
    return `<svg${cleanAttrs} width="${width}" height="${height}">`;
  });

  // Remap invisible white strokes/fills (AutoCAD ACI color 7 / default 16777215) to high-contrast dark slate ink
  out = out
    .replace(/(stroke|fill)\s*=\s*["'](?:#fff(?:fff)?|white|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))["']/gi, '$1="#0f172a"')
    .replace(/(stroke|fill)\s*=\s*["'](?:#ff0|#ffff00|yellow|rgb\(\s*255\s*,\s*255\s*,\s*0\s*\))["']/gi, '$1="#b45309"')
    .replace(/stroke-width\s*=\s*["']0\.1%["']/gi, 'stroke-width="0.22%"');

  return { svg: out, width, height };
}

/**
 * Renders a LibreDWG-generated SVG string onto an offscreen white canvas as a high-res JPEG
 * so Gemini Vision can visually verify complex architectural DWG drawings.
 */
async function renderSvgToHighResJpegBase64(svgText: string, maxDim = 1900): Promise<string | null> {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !svgText.trim() ||
    svgText.length > 12_000_000
  ) {
    return null;
  }
  try {
    const { svg: normalizedSvg, width: cw, height: ch } = normalizeDwgSvgForVision(svgText, maxDim);
    const blob = new Blob([normalizedSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('SVG rasterize failed'));
        el.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);
      return canvas.toDataURL('image/jpeg', 0.88).split(',')[1] || null;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

/**
 * Fast synthetic 2D CAD schematic renderer when a massive DWG produces an oversized (>12MB) SVG.
 * Draws extracted boxes & labels with crisp contrast onto a 1600px canvas for Gemini Vision & 2D underlay.
 */
function renderExtractedCadSchematicJpeg(
  boxes: RawCadBox[],
  texts: RawCadText[],
  maxDim = 1600
): string | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (boxes.length === 0 && texts.length === 0) return null;
  try {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const b of boxes) {
      minX = Math.min(minX, b.cx - b.w / 2);
      maxX = Math.max(maxX, b.cx + b.w / 2);
      minY = Math.min(minY, b.cy - b.h / 2);
      maxY = Math.max(maxY, b.cy + b.h / 2);
    }
    for (const t of texts) {
      minX = Math.min(minX, t.x);
      maxX = Math.max(maxX, t.x);
      minY = Math.min(minY, t.y);
      maxY = Math.max(maxY, t.y);
    }
    if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const aspect = spanX / spanY;
    const cw = aspect >= 1 ? maxDim : Math.max(480, Math.round(maxDim * aspect));
    const ch = aspect >= 1 ? Math.max(400, Math.round(maxDim / aspect)) : maxDim;
    const pad = 40;
    const sx = (cw - pad * 2) / spanX;
    const sy = (ch - pad * 2) / spanY;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cw, ch);
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1.5;
    for (const b of boxes.slice(0, 800)) {
      const rx = pad + (b.cx - b.w / 2 - minX) * sx;
      const ry = pad + (maxY - (b.cy + b.h / 2)) * sy;
      const rw = Math.max(2, b.w * sx);
      const rh = Math.max(2, b.h * sy);
      ctx.strokeRect(rx, ry, rw, rh);
    }
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px sans-serif';
    for (const t of texts.slice(0, 220)) {
      const tx = pad + (t.x - minX) * sx;
      const ty = pad + (maxY - t.y) * sy;
      ctx.fillText(t.text.slice(0, 32), tx, ty);
    }
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1] || null;
  } catch {
    return null;
  }
}

/**
 * Real binary AutoCAD `.dwg` parser powered by GNU LibreDWG WebAssembly.
 * Decodes genuine AutoCAD R13–2025 geometry (blocks, polylines, lines, circles, Arabic/English text),
 * with optional Gemini Vision grounding when the DWG contains complex architectural geometry.
 * NEVER fabricates fake generic layouts if decoding fails.
 */
export async function parseDwgBinaryToProject(params: {
  arrayBuffer: ArrayBuffer;
  fileName: string;
  userNote?: string;
  apiKey?: string;
  model?: string;
  fallbackModels?: string[];
  unitOverride?: CadUnitOption;
  language?: 'en' | 'ar';
}): Promise<CadImportSummary> {
  const lang = params.language ?? 'en';
  const bytes = new Uint8Array(params.arrayBuffer);
  const header = new TextDecoder('ascii', { fatal: false }).decode(bytes.slice(0, 6));
  const dwgVersion =
    DWG_VERSION_MAP[header] || (header.startsWith('AC10') ? `AutoCAD (${header})` : 'Unknown Binary');

  if (!header.startsWith('AC10')) {
    throw new LocalizedCadError(
      `File "${params.fileName}" does not start with a valid AutoCAD DWG header (found: "${header || 'empty'}"). Verify it is a genuine, uncorrupted DWG file.`,
      `الملف "${params.fileName}" لا يبدأ بترويسة AutoCAD DWG صحيحة (Header: "${header || 'empty'}"). تأكد أنه ملف DWG أصلي غير تالف.`,
      lang
    );
  }

  const libredwg = await getLibreDwgInstance();
  const { Dwg_File_Type } = await import('@mlightcad/libredwg-web');

  const dataPtr = libredwg.dwg_read_data(params.arrayBuffer, Dwg_File_Type.DWG);
  if (dataPtr == null || dataPtr === 0) {
    throw new LocalizedCadError(
      `Failed to decode DWG (${dwgVersion}) with LibreDWG — the file may be encrypted or contain proprietary objects. Save As AutoCAD 2018 DXF or PDF and upload it here.`,
      `تعذّر فك تشفير ملف DWG (إصدار ${dwgVersion}) بمحرك LibreDWG — قد يكون الملف محمياً أو يحتوي على كائنات خاصة. احفظ نسخة AutoCAD 2018 DXF (Save As → DXF) أو PDF من AutoCAD وارفعه هنا فوراً.`,
      lang
    );
  }

  let db: DwgDatabase;
  let svgPreview = '';
  try {
    db = libredwg.convert(dataPtr);
    try {
      // Skip SVG serialization on gigantic 60,000+ entity DWGs to avoid multi-second main-thread freeze
      if ((db.entities?.length || 0) <= 55_000) {
        svgPreview = libredwg.dwg_to_svg(db) || '';
      }
    } catch {
      svgPreview = '';
    }
  } finally {
    libredwg.dwg_free(dataPtr);
  }

  const cleanName = params.fileName.replace(/\.dwg$/i, '').trim() || 'DWG Factory Layout';
  const extracted = extractGeometryFromDwgDatabase(db);
  const s = extracted.unitScaleToMeters > 0 ? extracted.unitScaleToMeters : 1;

  // Merge multi-line CAD text fragments & repair legacy SHX Arabic labels
  const mergedTexts = mergeNearbyCadTexts(
    extracted.rawTexts,
    Math.max(1.5, 10 / s),
    Math.max(1.0, 7 / s)
  );
  const isDenseAutoCadDwg =
    (extracted.totalRawSegments > 6000 || extracted.totalModelEntities > 4000) && mergedTexts.length >= 8;
  const semanticBoxes = isDenseAutoCadDwg ? buildSemanticBoxesFromCadTexts(mergedTexts, s) : [];

  // Render high-contrast CAD preview once in browser for Vision & 1:1 2D floor underlay (with schematic fallback for huge DWGs)
  const renderedSvgJpeg =
    (svgPreview ? await renderSvgToHighResJpegBase64(svgPreview, 1900) : null) ||
    renderExtractedCadSchematicJpeg(
      semanticBoxes.length >= 4 ? semanticBoxes : extracted.rawBoxes,
      mergedTexts,
      1600
    );
  const blueprintUnderlay: FactoryBlueprintUnderlay | undefined =
    renderedSvgJpeg && renderedSvgJpeg.length < 1_400_000
      ? {
          dataUrl: `data:image/jpeg;base64,${renderedSvgJpeg}`,
          opacity: 0.34,
          visible: true,
        }
      : undefined;

  // Check if LibreDWG extracted clean, mostly labeled equipment boxes directly vs complex raw architectural CAD
  const meaningfulLabeledCount = extracted.rawBoxes.filter((b) =>
    isMeaningfulEquipmentLabel(b.label || '')
  ).length;
  const needsVisionSemanticGrounding =
    isDenseAutoCadDwg ||
    extracted.rawBoxes.length < 2 ||
    extracted.rawBoxes.length > 35 ||
    meaningfulLabeledCount < Math.max(2, Math.ceil(extracted.rawBoxes.length * 0.55));

  // If Gemini API is connected AND the DWG is complex architectural/unlabeled CAD geometry,
  // send the high-contrast rendered LibreDWG SVG drawing + ALL merged real CAD text coordinates to Gemini Vision!
  if (params.apiKey?.trim() && renderedSvgJpeg && needsVisionSemanticGrounding) {
    const activeBoundsSource = semanticBoxes.length >= 4 ? semanticBoxes : extracted.rawBoxes;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const b of activeBoundsSource) {
      minX = Math.min(minX, b.cx - b.w / 2);
      maxX = Math.max(maxX, b.cx + b.w / 2);
      minY = Math.min(minY, b.cy - b.h / 2);
      maxY = Math.max(maxY, b.cy + b.h / 2);
    }
    for (const t of mergedTexts) {
      minX = Math.min(minX, t.x);
      maxX = Math.max(maxX, t.x);
      minY = Math.min(minY, t.y);
      maxY = Math.max(maxY, t.y);
    }
    const spanXM = Number.isFinite(minX) ? Math.max(1, (maxX - minX) * s) : 0;
    const spanYM = Number.isFinite(minY) ? Math.max(1, (maxY - minY) * s) : 0;

    const textHints = mergedTexts
      .slice(0, 160)
      .map((t) => {
        if (Number.isFinite(minX) && Number.isFinite(maxY)) {
          const xm = ((t.x - minX) * s).toFixed(1);
          const ym = ((maxY - t.y) * s).toFixed(1);
          return `${t.text} (${xm}m,${ym}m)`;
        }
        return t.text;
      })
      .join(' | ');

    const dimHint =
      spanXM >= 4 && spanXM <= 450 && spanYM >= 4 && spanYM <= 260
        ? `Measured CAD Model Space extent: ${spanXM.toFixed(1)}m × ${spanYM.toFixed(1)}m.`
        : '';

    const vision = await callGeminiLayoutVision({
      apiKey: params.apiKey,
      model: params.model,
      fallbackModels: params.fallbackModels,
      prompt: buildBlueprintVisionPrompt(
        `Source: AutoCAD ${dwgVersion} DWG rendered directly via LibreDWG (${extracted.totalModelEntities} CAD entities, unit: ${extracted.detectedUnit}). ${dimHint} GROUND TRUTH CAD text labels with exact top-down (cx, cy) meter coords: ${textHints}. User note: ${params.userNote || params.fileName}`
      ),
      attachments: [{ mimeType: 'image/jpeg', data: renderedSvgJpeg }],
    });

    if (vision.ok && vision.data?.items && vision.data.items.length > 0) {
      const vBoxes: RawCadBox[] = vision.data.items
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

      const visionIsTooSparse =
        isDenseAutoCadDwg &&
        semanticBoxes.length >= 15 &&
        vBoxes.length < Math.min(12, Math.floor(semanticBoxes.length * 0.35));

      if (vBoxes.length > 0 && !visionIsTooSparse) {
        return buildProjectFromCadGeometry({
          name: (vision.data.factoryName || cleanName).trim(),
          sourceFileName: params.fileName,
          sourceFileHash: sha256HexSync(new Uint8Array(params.arrayBuffer)),
          rawBoxes: vBoxes,
          rawTexts: [],
          unitScaleToMeters: 1,
          detectedUnit: extracted.detectedUnit,
          format: 'dwg',
          invertY: false,
          explicitHallDims:
            Number.isFinite(Number(vision.data.lengthM)) && Number.isFinite(Number(vision.data.widthM))
              ? { lengthM: Number(vision.data.lengthM), widthM: Number(vision.data.widthM) }
              : undefined,
          blueprintUnderlay,
          dwgVersion,
          engineLabel: `LibreDWG + ${vision.modelUsed}`,
          extraNotesAr: [
            `تم فك تشفير ملف AutoCAD DWG الحقيقي (${dwgVersion} — ${extracted.totalModelEntities} كيان هندسي، ${extracted.blockCount} بلوك) وتحليله بصرياً عبر ${vision.modelUsed} لبناء المخطط المطابق تماماً في 2D و 3D.`,
          ],
          extraNotesEn: [
            `Decoded real binary AutoCAD DWG (${dwgVersion}, ${extracted.totalModelEntities} entities, ${extracted.blockCount} blocks) via LibreDWG WASM + ${vision.modelUsed}.`,
          ],
        });
      }
    }
  }

  const dwgHash = sha256HexSync(new Uint8Array(params.arrayBuffer));

  if (isDenseAutoCadDwg && semanticBoxes.length >= 4) {
    return buildProjectFromCadGeometry({
      name: cleanName,
      sourceFileName: params.fileName,
      sourceFileHash: dwgHash,
      rawBoxes: semanticBoxes,
      rawTexts: [],
      unitScaleToMeters: extracted.unitScaleToMeters,
      detectedUnit: extracted.detectedUnit,
      unitOverride: params.unitOverride,
      language: lang,
      format: 'dwg',
      invertY: true,
      blueprintUnderlay,
      dwgVersion,
      engineLabel: `GNU LibreDWG Semantic (${dwgVersion})`,
      extraNotesAr: [
        `تم فك تشفير مخطط المصنع الكامل من AutoCAD DWG (${dwgVersion} — ${extracted.totalModelEntities} كيان هندسي) وإعادة بناء ${semanticBoxes.length} ماكينة وخط إنتاج ومخزن في إحداثياتها الحقيقية.`,
      ],
      extraNotesEn: [
        `Decoded dense AutoCAD DWG (${dwgVersion}, ${extracted.totalModelEntities} entities) and reconstructed ${semanticBoxes.length} machines, production lines & zones at true coordinates.`,
      ],
    });
  }

  if (extracted.rawBoxes.length === 0 && extracted.rawTexts.length === 0) {
    throw new LocalizedCadError(
      `Opened DWG (${dwgVersion}), but Model Space contained no readable geometric entities (geometry may be inside Paper Space or an unbound external XREF). Try binding XREFs or saving as DXF / PDF from AutoCAD.`,
      `تم فتح ملف DWG (${dwgVersion}) لكن لم يحتوي Model Space على عناصر هندسية مقروءة (قد تكون الرسومات داخل Paper Space / XREF خارجي غير مدمج). جرّب عمل Bind للـ XREF أو حفظه بصيغة DXF / PDF من AutoCAD.`,
      lang
    );
  }

  return buildProjectFromCadGeometry({
    name: cleanName,
    sourceFileName: params.fileName,
    sourceFileHash: dwgHash,
    rawBoxes: extracted.rawBoxes,
    rawTexts: mergedTexts.length > 0 ? mergedTexts : extracted.rawTexts,
    unitScaleToMeters: extracted.unitScaleToMeters,
    detectedUnit: extracted.detectedUnit,
    unitOverride: params.unitOverride,
    language: lang,
    format: 'dwg',
    invertY: true,
    blueprintUnderlay,
    dwgVersion,
    engineLabel: `GNU LibreDWG WASM (${dwgVersion})`,
    extraNotesAr: [
      `تم فك تشفير ملف AutoCAD DWG الثنائي فعلياً بمحرك GNU LibreDWG WASM (${dwgVersion}): تم قراءة ${extracted.totalModelEntities} كيان هندسي و${extracted.blockCount} بلوك بالإحداثيات الحقيقية.`,
    ],
    extraNotesEn: [
      `Decoded real binary AutoCAD DWG via GNU LibreDWG WASM (${dwgVersion}): parsed ${extracted.totalModelEntities} CAD entities and ${extracted.blockCount} block definitions at true coordinates.`,
    ],
  });
}
