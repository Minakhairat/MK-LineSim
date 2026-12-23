import type { DwgDatabase, DwgEntity, LibreDwgEx } from '@mlightcad/libredwg-web';
import {
  CadImportSummary,
  DWG_VERSION_MAP,
  RawCadBox,
  RawCadSegment,
  RawCadText,
  buildBlueprintVisionPrompt,
  buildProjectFromCadGeometry,
  callGeminiLayoutVision,
  clusterLineSegmentsToBoxes,
  decodeAutocadText,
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

/**
 * Pure geometry extractor from a decoded GNU LibreDWG `DwgDatabase`.
 * Expands block definitions (`BLOCK_RECORD`), resolves `INSERT` scale/rotation/attribs,
 * reconstructs rectangles from `LINE` clusters, and decodes Arabic/English `TEXT`/`MTEXT`.
 */
export function extractGeometryFromDwgDatabase(db: DwgDatabase): {
  rawBoxes: RawCadBox[];
  rawTexts: RawCadText[];
  unitScaleToMeters: number;
  detectedUnit: CadImportSummary['detectedUnit'];
  totalModelEntities: number;
  blockCount: number;
} {
  const headerUnits = resolveUnitFromHeader(db.header?.INSUNITS);
  const blockMap = new Map<string, BlockBoundsInfo>();

  const blockEntries = db.tables?.BLOCK_RECORD?.entries || [];
  for (const br of blockEntries) {
    const name = String(br.name || '');
    if (!name) continue;
    const upper = name.toUpperCase();
    // Skip model/paper space & dimension/hatch system blocks
    if (upper.startsWith('*MODEL_SPACE') || upper.startsWith('*PAPER_SPACE') || upper.startsWith('*D')) {
      continue;
    }
    const ents = Array.isArray(br.entities) ? br.entities : [];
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

  // Estimate drawing unit scale if header was unitless (INSUNITS=0)
  let probeScale = headerUnits.scale;
  let probeUnit = headerUnits.unit;
  const modelEntities = Array.isArray(db.entities) ? db.entities : [];
  if (!db.header?.INSUNITS || db.header.INSUNITS === 0) {
    let pMinX = Infinity;
    let pMaxX = -Infinity;
    let pMinY = Infinity;
    let pMaxY = -Infinity;
    for (const ent of modelEntities.slice(0, 1500)) {
      for (const p of getEntityPoints(ent)) {
        pMinX = Math.min(pMinX, p.x);
        pMaxX = Math.max(pMaxX, p.x);
        pMinY = Math.min(pMinY, p.y);
        pMaxY = Math.max(pMaxY, p.y);
      }
      const e = ent as unknown as Record<string, unknown>;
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

  const walkEntities = (entities: DwgEntity[], tf: Affine2D, depth: number) => {
    for (const ent of entities) {
      const e = ent as unknown as Record<string, unknown>;
      const type = String(e.type || '').toUpperCase();
      const layer = String(e.layer || '0');

      if (type === 'INSERT') {
        const blockName = String(e.name || '').trim();
        const ip = (e.insertionPoint as { x: number; y: number } | undefined) || { x: 0, y: 0 };
        const sx = Number(e.xScale || 1) || 1;
        const sy = Number(e.yScale || 1) || 1;
        const rotRad = Number(e.rotation || 0) || 0;

        // Collect ATTRIB text attached to this INSERT
        const attribs = (e.attribs as Array<{ text?: string }> | undefined) || [];
        const attribLabels = attribs
          .map((a) => decodeAutocadText(String(a.text || '')))
          .filter((s) => s.length >= 2 && s.length <= 45);

        const blockInfo = blockMap.get(blockName.toLowerCase());
        const childTf = composeTransform(tf, {
          tx: ip.x,
          ty: ip.y,
          sx,
          sy,
          rotRad,
        });

        // If this block is a large floorplan container / XREF wrapper, recursively unpack its entities!
        if (
          blockInfo &&
          depth < 3 &&
          blockInfo.entities.length >= 10 &&
          Math.max(blockInfo.width * Math.abs(childTf.sx), blockInfo.height * Math.abs(childTf.sy)) * probeScale >= 12
        ) {
          walkEntities(blockInfo.entities, childTf, depth + 1);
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

  walkEntities(modelEntities, IDENTITY_TRANSFORM, 0);

  if (rawSegments.length >= 3) {
    rawBoxes.push(...clusterLineSegmentsToBoxes(rawSegments, probeScale));
  }

  return {
    rawBoxes,
    rawTexts,
    unitScaleToMeters: probeScale,
    detectedUnit: probeUnit,
    totalModelEntities: modelEntities.length,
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
 * Renders a LibreDWG-generated SVG string onto an offscreen white canvas as a high-res JPEG
 * so Gemini Vision can visually verify complex architectural DWG drawings.
 */
async function renderSvgToHighResJpegBase64(svgText: string, maxDim = 1800): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !svgText.trim()) {
    return null;
  }
  try {
    // Ensure crisp dark strokes on white background so Gemini Vision sees every CAD line clearly
    const normalizedSvg = svgText.includes('background')
      ? svgText
      : svgText.replace(/<svg\b([^>]*)>/i, '<svg$1 style="background:#ffffff">');
    const blob = new Blob([normalizedSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('SVG rasterize failed'));
        el.src = url;
      });
      const w = img.naturalWidth || 1600;
      const h = img.naturalHeight || 1000;
      const scale = Math.min(1, maxDim / Math.max(w, h));
      const cw = Math.max(320, Math.round(w * scale));
      const ch = Math.max(240, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);
      return canvas.toDataURL('image/jpeg', 0.9).split(',')[1] || null;
    } finally {
      URL.revokeObjectURL(url);
    }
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
}): Promise<CadImportSummary> {
  const bytes = new Uint8Array(params.arrayBuffer);
  const header = new TextDecoder('ascii', { fatal: false }).decode(bytes.slice(0, 6));
  const dwgVersion =
    DWG_VERSION_MAP[header] || (header.startsWith('AC10') ? `AutoCAD (${header})` : 'Unknown Binary');

  if (!header.startsWith('AC10')) {
    throw new Error(
      `الملف "${params.fileName}" لا يبدأ بترويسة AutoCAD DWG صحيحة (Header: "${header || 'empty'}"). تأكد أنه ملف DWG أصلي غير تالف.`
    );
  }

  const libredwg = await getLibreDwgInstance();
  const { Dwg_File_Type } = await import('@mlightcad/libredwg-web');

  const dataPtr = libredwg.dwg_read_data(params.arrayBuffer, Dwg_File_Type.DWG);
  if (dataPtr == null || dataPtr === 0) {
    throw new Error(
      `تعذّر فك تشفير ملف DWG (إصدار ${dwgVersion}) بمحرك LibreDWG — قد يكون الملف محمياً أو يحتوي على كائنات خاصة. احفظ نسخة AutoCAD 2018 DXF (Save As → DXF) أو PDF من AutoCAD وارفعه هنا فوراً.`
    );
  }

  let db: DwgDatabase;
  let svgPreview = '';
  try {
    db = libredwg.convert(dataPtr);
    try {
      svgPreview = libredwg.dwg_to_svg(db) || '';
    } catch {
      svgPreview = '';
    }
  } finally {
    libredwg.dwg_free(dataPtr);
  }

  const cleanName = params.fileName.replace(/\.dwg$/i, '').trim() || 'DWG Factory Layout';
  const extracted = extractGeometryFromDwgDatabase(db);

  // Check if LibreDWG extracted real structured CAD boxes directly
  const hasRichGeometry = extracted.rawBoxes.length >= 2;
  const labeledBoxesCount = extracted.rawBoxes.filter((b) => (b.label || '').trim().length > 0).length;

  // If Gemini API is connected AND the DWG is complex (few/no clean boxes or mostly unlabeled raw architectural lines),
  // render the REAL LibreDWG SVG drawing to a crisp PNG and ground Gemini Vision with the real extracted text & dims!
  if (
    params.apiKey?.trim() &&
    svgPreview &&
    (!hasRichGeometry || (labeledBoxesCount === 0 && extracted.rawBoxes.length > 40))
  ) {
    const pngBase64 = await renderSvgToHighResJpegBase64(svgPreview, 1900);
    if (pngBase64) {
      const textHints = extracted.rawTexts
        .slice(0, 60)
        .map((t) => t.text)
        .join(' | ');
      const vision = await callGeminiLayoutVision({
        apiKey: params.apiKey,
        model: params.model,
        fallbackModels: params.fallbackModels,
        prompt: buildBlueprintVisionPrompt(
          `Source: AutoCAD ${dwgVersion} DWG rendered directly via LibreDWG (${extracted.totalModelEntities} CAD entities, unit: ${extracted.detectedUnit}). Extracted CAD labels: ${textHints}. User note: ${params.userNote || params.fileName}`
        ),
        attachments: [{ mimeType: 'image/jpeg', data: pngBase64 }],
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
        if (vBoxes.length > 0) {
          return buildProjectFromCadGeometry({
            name: (vision.data.factoryName || cleanName).trim(),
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
  }

  if (extracted.rawBoxes.length === 0 && extracted.rawTexts.length === 0) {
    throw new Error(
      `تم فتح ملف DWG (${dwgVersion}) لكن لم يحتوي Model Space على عناصر هندسية مقروءة (قد تكون الرسومات داخل Paper Space / XREF خارجي غير مدمج). جرّب عمل Bind للـ XREF أو حفظه بصيغة DXF / PDF من AutoCAD.`
    );
  }

  return buildProjectFromCadGeometry({
    name: cleanName,
    rawBoxes: extracted.rawBoxes,
    rawTexts: extracted.rawTexts,
    unitScaleToMeters: extracted.unitScaleToMeters,
    detectedUnit: extracted.detectedUnit,
    format: 'dwg',
    invertY: true,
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
