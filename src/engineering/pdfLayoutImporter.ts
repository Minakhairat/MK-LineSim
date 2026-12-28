import {
  CadImportSummary,
  LocalizedCadError,
  RawCadBox,
  RawCadSegment,
  RawCadText,
  buildBlueprintVisionPrompt,
  buildProjectFromCadGeometry,
  buildSemanticBoxesFromCadTexts,
  callGeminiLayoutVision,
  clusterLineSegmentsToBoxes,
  mergeNearbyCadTexts,
} from './cadLayoutImporter';
import type { FactoryBlueprintUnderlay } from '../types/project';
import { sha256HexSync } from '../utils/appVersion';

interface Mat2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const IDENTITY_MAT: Mat2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function mulMat(m1: Mat2D, m2: Mat2D): Mat2D {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

function applyMat(m: Mat2D, x: number, y: number): { x: number; y: number } {
  return {
    x: m.a * x + m.c * y + m.e,
    y: m.b * x + m.d * y + m.f,
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + chunk));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

/**
 * Detects an architectural drawing scale like "1:100" or "Scale 1/200" from extracted PDF text.
 */
export function detectScaleDenominatorFromTexts(texts: string[]): number | null {
  for (const raw of texts) {
    const m = raw.match(/(?:scale|مقياس)?\s*1\s*[:/]\s*(\d{2,4})\b/i);
    if (m) {
      const denom = Number(m[1]);
      if (Number.isFinite(denom) && denom >= 10 && denom <= 2000) {
        return denom;
      }
    }
  }
  return null;
}

/**
 * Estimates true meters-per-PDF-point from printed AutoCAD site/building dimension numbers
 * (e.g. "430.8300" across the top edge and "154.3700" along the side edge) when no explicit "Scale 1:N" text exists.
 */
export function estimateMetersPerPointFromDimensionTexts(
  pageWidthPt: number,
  pageHeightPt: number,
  rawTexts: RawCadText[]
): number | null {
  const numItems: Array<{ val: number; x: number; y: number }> = [];
  let minTx = Infinity;
  let maxTx = -Infinity;
  let minTy = Infinity;
  let maxTy = -Infinity;

  for (const t of rawTexts) {
    if (Number.isFinite(t.x) && Number.isFinite(t.y)) {
      minTx = Math.min(minTx, t.x);
      maxTx = Math.max(maxTx, t.x);
      minTy = Math.min(minTy, t.y);
      maxTy = Math.max(maxTy, t.y);
    }
    const clean = t.text.trim();
    if (/^\d{2,4}(?:\.\d{1,4})?$/.test(clean)) {
      const val = Number(clean);
      if (Number.isFinite(val) && val >= 20 && val <= 1200) {
        numItems.push({ val, x: t.x, y: t.y });
      }
    }
  }

  if (numItems.length < 2 || !Number.isFinite(minTx)) return null;

  const spanXPt = Math.max(pageWidthPt * 0.65, maxTx - minTx);
  const spanYPt = Math.max(pageHeightPt * 0.45, maxTy - minTy);

  // Outer horizontal dimensions sit near the top/bottom 25% band and near horizontal middle
  const horizDims = numItems
    .filter((n) => (n.y <= minTy + spanYPt * 0.25 || n.y >= maxTy - spanYPt * 0.25) && n.val >= 40)
    .sort((a, b) => b.val - a.val);

  // Outer vertical dimensions sit near the left/right 20% band
  const vertDims = numItems
    .filter((n) => (n.x <= minTx + spanXPt * 0.2 || n.x >= maxTx - spanXPt * 0.2) && n.val >= 25)
    .sort((a, b) => b.val - a.val);

  const estimates: number[] = [];
  if (horizDims.length > 0 && spanXPt > 100) {
    const est = horizDims[0].val / spanXPt;
    if (est >= 0.03 && est <= 1.2) estimates.push(est);
  }
  if (vertDims.length > 0 && spanYPt > 80) {
    const est = vertDims[0].val / spanYPt;
    if (est >= 0.03 && est <= 1.2) estimates.push(est);
  }

  if (estimates.length === 0) return null;
  if (estimates.length === 2) {
    return Math.sqrt(estimates[0] * estimates[1]);
  }
  return estimates[0];
}

export interface PdfScaleResolution {
  scale: number;
  source: 'override' | 'scale_note' | 'dimension_text' | 'assumed_fallback';
  scaleDenominator?: number;
  unscaledLayout: boolean;
  assumedDescEn?: string;
  assumedDescAr?: string;
}

/**
 * Resolves PDF points-to-meters scale with explicit provenance so drawings lacking
 * both a SCALE 1:N note and dimension labels are clearly marked UNSCALED with the
 * named fallback assumption instead of silently pretending to be scaled.
 */
export function computePdfScaleWithSource(
  pageWidthPt: number,
  pageHeightPt: number,
  extractedTexts: string[],
  rawTextsWithCoords?: RawCadText[],
  scaleDenominatorOverride?: number
): PdfScaleResolution {
  if (
    typeof scaleDenominatorOverride === 'number' &&
    Number.isFinite(scaleDenominatorOverride) &&
    scaleDenominatorOverride > 0
  ) {
    return {
      scale: 0.000352778 * scaleDenominatorOverride,
      source: 'override',
      scaleDenominator: scaleDenominatorOverride,
      unscaledLayout: false,
    };
  }
  const denom = detectScaleDenominatorFromTexts(extractedTexts);
  if (denom) {
    return {
      scale: 0.000352778 * denom,
      source: 'scale_note',
      scaleDenominator: denom,
      unscaledLayout: false,
    };
  }
  if (rawTextsWithCoords && rawTextsWithCoords.length > 0) {
    const dimScale = estimateMetersPerPointFromDimensionTexts(pageWidthPt, pageHeightPt, rawTextsWithCoords);
    if (dimScale) {
      return {
        scale: dimScale,
        source: 'dimension_text',
        unscaledLayout: false,
      };
    }
  }
  const maxDimPt = Math.max(pageWidthPt, pageHeightPt, 100);
  const assumedScale = 36 / maxDimPt;
  const approxDenom = Math.round(assumedScale / 0.000352778);
  return {
    scale: assumedScale,
    source: 'assumed_fallback',
    scaleDenominator: approxDenom,
    unscaledLayout: true,
    assumedDescEn: `Assumed sheet scale ~1:${approxDenom} (36m / ${Math.round(maxDimPt)}pt = ${assumedScale.toFixed(4)} m/pt) — no SCALE note or dimension text found; layout marked UNSCALED until confirmed.`,
    assumedDescAr: `مقياس افتراضي ~1:${approxDenom} (36م ÷ ${Math.round(maxDimPt)} نقطة = ${assumedScale.toFixed(4)} م/نقطة) — لم يُعثر على مقياس رسم أو أبعاد مكتوبة؛ المخطط غير مؤكد المقياس (UNSCALED) حتى التأكيد.`,
  };
}

/**
 * Converts extracted PDF vector boxes & text labels (in PDF points, top-down) into realistic meters.
 */
export function computePdfPointsToMetersScale(
  pageWidthPt: number,
  pageHeightPt: number,
  extractedTexts: string[],
  rawTextsWithCoords?: RawCadText[],
  scaleDenominatorOverride?: number
): number {
  return computePdfScaleWithSource(
    pageWidthPt,
    pageHeightPt,
    extractedTexts,
    rawTextsWithCoords,
    scaleDenominatorOverride
  ).scale;
}

export interface PdfPageExtractedData {
  pageCount: number;
  selectedPage: number;
  pageWidthPt: number;
  pageHeightPt: number;
  rawBoxes: RawCadBox[];
  rawTexts: RawCadText[];
  totalRawSegments: number;
  renderedJpegBase64: string | null;
}

function ensurePromiseWithResolvers(): void {
  const P = Promise as PromiseConstructor & {
    withResolvers?: <T>() => {
      promise: Promise<T>;
      resolve: (value: T | PromiseLike<T>) => void;
      reject: (reason?: unknown) => void;
    };
  };
  if (typeof P.withResolvers !== 'function') {
    P.withResolvers = function withResolvers<T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }
}

function isNumericList(val: unknown): val is ArrayLike<number> {
  return Array.isArray(val) || ArrayBuffer.isView(val);
}

async function loadPdfJsLib() {
  ensurePromiseWithResolvers();
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (isBrowser && pdfjs.GlobalWorkerOptions) {
    const rawBase =
      (typeof import.meta !== 'undefined' &&
        (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
      '/';
    const base = rawBase.replace(/\/$/, '');
    pdfjs.GlobalWorkerOptions.workerSrc = `${base}/wasm/pdf.worker.min.js`;
  }
  return pdfjs;
}

/**
 * Opens a PDF ArrayBuffer via Mozilla PDF.js (legacy build for Node 20+ and broad browser/Safari support),
 * inspects up to the first 5 pages to pick the main factory floorplan page, extracts vector rectangles/paths
 * and all text labels in exact viewport top-down coordinates, and (in browser) renders up to 2048px JPEG.
 */
export async function extractPdfPageData(arrayBuffer: ArrayBuffer): Promise<PdfPageExtractedData> {
  const pdfjs = await loadPdfJsLib();
  const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

  // Clone bytes because PDF.js may transfer the underlying ArrayBuffer to its worker
  const openDoc = async () => {
    const dataCopy = new Uint8Array(arrayBuffer.slice(0));
    const loadingTask = pdfjs.getDocument({
      data: dataCopy,
      useWorkerFetch: false,
      isEvalSupported: false,
      ...(isBrowser ? {} : { disableFontFace: true, verbosity: 0 }),
    });
    return loadingTask.promise;
  };

  let pdfDoc;
  try {
    pdfDoc = await openDoc();
  } catch (err) {
    // If external worker URL failed to load in browser (e.g. SW cache / offline / CSP), retry with worker disabled
    if (isBrowser && pdfjs.GlobalWorkerOptions) {
      const prevWorker = pdfjs.GlobalWorkerOptions.workerSrc;
      try {
        pdfjs.GlobalWorkerOptions.workerSrc = '';
        pdfDoc = await openDoc();
      } catch {
        pdfjs.GlobalWorkerOptions.workerSrc = prevWorker;
        throw err;
      }
    } else {
      throw err;
    }
  }

  try {
    const pageCount = pdfDoc.numPages || 1;
    const pagesToInspect = Math.min(pageCount, 5);

    const inspectPage = async (pageNum: number) => {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.0 });
      const pageWidthPt = viewport.width || 842;
      const pageHeightPt = viewport.height || 595;

      const toViewportPt = (px: number, py: number): { x: number; y: number } => {
        if (typeof viewport.convertToViewportPoint === 'function') {
          const [vx, vy] = viewport.convertToViewportPoint(px, py);
          if (Number.isFinite(vx) && Number.isFinite(vy)) {
            return { x: vx, y: vy };
          }
        }
        return { x: px, y: pageHeightPt - py };
      };

      // 1. Extract all text items with exact top-down viewport coordinates
      const rawTexts: RawCadText[] = [];
      try {
        const textContent = await page.getTextContent();
        for (const item of textContent.items) {
          if (!('str' in item)) continue;
          const str = String(item.str || '').trim();
          if (!str) continue;
          const tf = item.transform as number[] | undefined;
          const xPdf = tf && Number.isFinite(tf[4]) ? tf[4] : 0;
          const yPdf = tf && Number.isFinite(tf[5]) ? tf[5] : 0;
          const vp = toViewportPt(xPdf, yPdf);
          rawTexts.push({ x: vp.x, y: vp.y, text: str, layer: 'PDF_TEXT' });
        }
      } catch {
        // Non-fatal: scanned PDFs may have no text layer
      }

      // 2. Extract vector rectangles and line paths from operator list (for AutoCAD Plot-to-PDF vector drawings)
      const rawBoxes: RawCadBox[] = [];
      const rawSegments: RawCadSegment[] = [];
      try {
        const opList = await page.getOperatorList();
        const OPS = pdfjs.OPS;
        const matStack: Mat2D[] = [];
        let ctm: Mat2D = { ...IDENTITY_MAT };

        const pushRectInCtm = (rx: number, ry: number, rw: number, rh: number) => {
          const p1 = applyMat(ctm, rx, ry);
          const p2 = applyMat(ctm, rx + rw, ry);
          const p3 = applyMat(ctm, rx + rw, ry + rh);
          const p4 = applyMat(ctm, rx, ry + rh);
          const v1 = toViewportPt(p1.x, p1.y);
          const v2 = toViewportPt(p2.x, p2.y);
          const v3 = toViewportPt(p3.x, p3.y);
          const v4 = toViewportPt(p4.x, p4.y);
          const xs = [v1.x, v2.x, v3.x, v4.x];
          const ys = [v1.y, v2.y, v3.y, v4.y];
          const minX = Math.min(...xs);
          const maxX = Math.max(...xs);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);
          const w = maxX - minX;
          const h = maxY - minY;
          // Skip full-page white background fill rects (>= 92% of page) and tiny ticks (< 6pt)
          if (w >= pageWidthPt * 0.92 && h >= pageHeightPt * 0.92) return;
          if (Math.max(w, h) < 8 || Math.min(w, h) < 4) return;
          rawBoxes.push({
            cx: (minX + maxX) / 2,
            cy: (minY + maxY) / 2,
            w,
            h,
            rotationDeg: 0,
            layer: 'PDF_VECTOR',
            source: 'pdf_vector',
          });
        };

        const fnArray = opList.fnArray || [];
        const argsArray = opList.argsArray || [];

        for (let i = 0; i < fnArray.length; i++) {
          const fn = fnArray[i];
          const args = argsArray[i];
          if (fn === OPS.save) {
            matStack.push({ ...ctm });
          } else if (fn === OPS.restore) {
            ctm = matStack.pop() || { ...IDENTITY_MAT };
          } else if (fn === OPS.transform && isNumericList(args) && args.length >= 6) {
            ctm = mulMat(ctm, {
              a: Number(args[0]) || 0,
              b: Number(args[1]) || 0,
              c: Number(args[2]) || 0,
              d: Number(args[3]) || 0,
              e: Number(args[4]) || 0,
              f: Number(args[5]) || 0,
            });
          } else if (fn === OPS.rectangle && isNumericList(args) && args.length >= 4) {
            pushRectInCtm(Number(args[0]), Number(args[1]), Number(args[2]), Number(args[3]));
          } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
            const subOps = args[0];
            const coords = args[1];
            if (isNumericList(subOps) && isNumericList(coords)) {
              let ci = 0;
              let curX = 0;
              let curY = 0;
              let startX = 0;
              let startY = 0;
              for (let si = 0; si < subOps.length; si++) {
                const sop = subOps[si];
                if (sop === OPS.moveTo && ci + 1 < coords.length) {
                  curX = Number(coords[ci++]);
                  curY = Number(coords[ci++]);
                  startX = curX;
                  startY = curY;
                } else if (sop === OPS.lineTo && ci + 1 < coords.length) {
                  const nx = Number(coords[ci++]);
                  const ny = Number(coords[ci++]);
                  const p1 = applyMat(ctm, curX, curY);
                  const p2 = applyMat(ctm, nx, ny);
                  const v1 = toViewportPt(p1.x, p1.y);
                  const v2 = toViewportPt(p2.x, p2.y);
                  rawSegments.push({
                    x1: v1.x,
                    y1: v1.y,
                    x2: v2.x,
                    y2: v2.y,
                    layer: 'PDF_PATH',
                  });
                  curX = nx;
                  curY = ny;
                } else if (sop === OPS.closePath) {
                  const p1 = applyMat(ctm, curX, curY);
                  const p2 = applyMat(ctm, startX, startY);
                  const v1 = toViewportPt(p1.x, p1.y);
                  const v2 = toViewportPt(p2.x, p2.y);
                  if (Math.hypot(v2.x - v1.x, v2.y - v1.y) > 2) {
                    rawSegments.push({
                      x1: v1.x,
                      y1: v1.y,
                      x2: v2.x,
                      y2: v2.y,
                      layer: 'PDF_PATH',
                    });
                  }
                  curX = startX;
                  curY = startY;
                } else if (sop === OPS.rectangle && ci + 3 < coords.length) {
                  const rx = Number(coords[ci++]);
                  const ry = Number(coords[ci++]);
                  const rw = Number(coords[ci++]);
                  const rh = Number(coords[ci++]);
                  pushRectInCtm(rx, ry, rw, rh);
                } else if (sop === OPS.curveTo && ci + 5 < coords.length) {
                  ci += 4;
                  curX = Number(coords[ci++]);
                  curY = Number(coords[ci++]);
                } else if ((sop === OPS.curveTo2 || sop === OPS.curveTo3) && ci + 3 < coords.length) {
                  ci += 2;
                  curX = Number(coords[ci++]);
                  curY = Number(coords[ci++]);
                }
              }
            }
          }
        }

        if (rawSegments.length >= 3) {
          const ptScale = computePdfPointsToMetersScale(
            pageWidthPt,
            pageHeightPt,
            rawTexts.map((t) => t.text),
            rawTexts
          );
          rawBoxes.push(...clusterLineSegmentsToBoxes(rawSegments, ptScale));
        }
      } catch {
        // Non-fatal: proceed with rendered image / text
      }

      const score = rawBoxes.length * 5 + Math.min(rawTexts.length, 40) + (pageWidthPt > pageHeightPt ? 8 : 0);
      return { pageNum, page, pageWidthPt, pageHeightPt, rawBoxes, rawTexts, totalRawSegments: rawSegments.length, score };
    };

    let best = await inspectPage(1);
    for (let p = 2; p <= pagesToInspect; p++) {
      // Only scan extra pages when page 1 has sparse drawing geometry (e.g. cover page)
      if (best.rawBoxes.length >= 6) break;
      const cand = await inspectPage(p);
      if (cand.score > best.score) {
        best = cand;
      }
    }

    // 3. Render selected floorplan page onto crisp high-res browser canvas (up to 2560px) for Vision & 2D underlay
    let renderedJpegBase64: string | null = null;
    if (isBrowser) {
      try {
        const maxDim = 2560;
        const renderScale = Math.min(3.0, maxDim / Math.max(best.pageWidthPt, best.pageHeightPt, 1));
        const renderViewport = best.page.getViewport({ scale: renderScale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(320, Math.round(renderViewport.width));
        canvas.height = Math.max(240, Math.round(renderViewport.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await best.page.render({ canvasContext: ctx, viewport: renderViewport }).promise;
          renderedJpegBase64 = canvas.toDataURL('image/jpeg', 0.9).split(',')[1] || null;
        }
      } catch {
        renderedJpegBase64 = null;
      }
    }

    return {
      pageCount,
      selectedPage: best.pageNum,
      pageWidthPt: best.pageWidthPt,
      pageHeightPt: best.pageHeightPt,
      rawBoxes: best.rawBoxes,
      rawTexts: best.rawTexts,
      totalRawSegments: best.totalRawSegments,
      renderedJpegBase64,
    };
  } finally {
    await pdfDoc.destroy().catch(() => {});
  }
}

/**
 * Crops a rendered full-page JPEG base64 image in the browser to a normalized sub-rectangle `[u0..u1, v0..v1]`
 * so both Gemini Vision and the 2D blueprint floor underlay align 1:1 with the active factory hall.
 */
async function cropJpegBase64ToNormalizedRect(
  base64Jpeg: string,
  rect: { u0: number; v0: number; u1: number; v1: number },
  maxDim = 1800,
  quality = 0.85
): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !base64Jpeg) {
    return null;
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Crop decode failed'));
      el.src = `data:image/jpeg;base64,${base64Jpeg}`;
    });
    const sx = Math.max(0, Math.floor(rect.u0 * img.width));
    const sy = Math.max(0, Math.floor(rect.v0 * img.height));
    const sw = Math.max(32, Math.min(img.width - sx, Math.ceil((rect.u1 - rect.u0) * img.width)));
    const sh = Math.max(32, Math.min(img.height - sy, Math.ceil((rect.v1 - rect.v0) * img.height)));
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const cw = Math.max(128, Math.round(sw * scale));
    const ch = Math.max(128, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
    return canvas.toDataURL('image/jpeg', quality).split(',')[1] || null;
  } catch {
    return null;
  }
}

/**
 * Full `.pdf` factory layout importer:
 * - Automatically detects dense AutoCAD Plot-to-PDF master plans (>6000 segments) so outer dimension arrows
 *   are NEVER mistaken for fake conveyors, instead reconstructing the exact zones, production lines, racks,
 *   and machines at their real coordinates and true meter scale.
 * - With Gemini API connected: sends a high-res cropped factory sheet + ALL real merged CAD text labels with
 *   exact (x, y) meter coordinates to Gemini Vision with failover and an anti-over-summarization guard.
 * - Attaches a 1:1 aligned 2D floor blueprint underlay so the original CAD drawing sits directly beneath every object.
 */
export async function parsePdfLayoutToProject(params: {
  arrayBuffer: ArrayBuffer;
  fileName: string;
  userNote?: string;
  apiKey?: string;
  model?: string;
  fallbackModels?: string[];
  language?: 'en' | 'ar';
  scaleDenominator?: number;
}): Promise<CadImportSummary> {
  const lang = params.language ?? 'en';
  const bytes = new Uint8Array(params.arrayBuffer);
  const head = new TextDecoder('latin1', { fatal: false }).decode(bytes.slice(0, Math.min(bytes.length, 1024)));
  if (!head.includes('%PDF-')) {
    throw new LocalizedCadError(
      `File "${params.fileName}" is not a valid PDF document.`,
      `الملف "${params.fileName}" ليس ملف PDF صالحاً.`,
      lang
    );
  }

  const sourceFileHash = sha256HexSync(bytes);
  const cleanName = params.fileName.replace(/\.pdf$/i, '').trim() || 'PDF Factory Layout';

  let extracted: PdfPageExtractedData | null = null;
  let pdfJsError = '';
  try {
    extracted = await extractPdfPageData(params.arrayBuffer);
  } catch (err) {
    pdfJsError = err instanceof Error ? err.message : 'PDF decode error';
  }

  // Pre-compute scale with explicit provenance so missing SCALE notes are flagged UNSCALED
  const scaleRes = extracted
    ? computePdfScaleWithSource(
        extracted.pageWidthPt,
        extracted.pageHeightPt,
        extracted.rawTexts.map((t) => t.text),
        extracted.rawTexts,
        params.scaleDenominator
      )
    : {
        scale: 0.05,
        source: 'assumed_fallback' as const,
        scaleDenominator: undefined,
        unscaledLayout: true,
        assumedDescEn: 'Assumed PDF fallback scale (0.05 m/pt) — layout marked UNSCALED until confirmed.',
        assumedDescAr: 'مقياس PDF افتراضي (0.05 م/نقطة) — المخطط غير مؤكد المقياس حتى التأكيد.',
      };
  const ptToM = scaleRes.scale;
  const detectedScaleDenom = scaleRes.scaleDenominator ?? null;

  // Merge multi-line CAD text fragments and fix legacy SHX Arabic labels
  const mergedTexts = extracted
    ? mergeNearbyCadTexts(
        extracted.rawTexts,
        Math.max(12, 5.2 / Math.max(ptToM, 0.01)),
        Math.max(8, 3.8 / Math.max(ptToM, 0.01))
      )
    : [];

  // Dense AutoCAD Plot-to-PDF detection: when segments > 6000, the first 6000 segments are mostly outer dimension lines!
  const isDenseAutoCadPdf = Boolean(
    extracted && extracted.totalRawSegments > 6000 && mergedTexts.length >= 8
  );
  const semanticBoxes = isDenseAutoCadPdf ? buildSemanticBoxesFromCadTexts(mergedTexts, ptToM) : [];

  // Compute active factory bounding box in PDF points (excluding empty future expansion margins)
  let cropRectPt: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
  const activeBoxesForBounds = semanticBoxes.length >= 4 ? semanticBoxes : extracted?.rawBoxes || [];
  if (extracted && activeBoxesForBounds.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const b of activeBoxesForBounds) {
      minX = Math.min(minX, b.cx - b.w / 2);
      maxX = Math.max(maxX, b.cx + b.w / 2);
      minY = Math.min(minY, b.cy - b.h / 2);
      maxY = Math.max(maxY, b.cy + b.h / 2);
    }
    if (Number.isFinite(minX) && maxX > minX && maxY > minY) {
      const marginPt = 2.0 / Math.max(ptToM, 0.01);
      cropRectPt = {
        minX: Math.max(0, minX - marginPt),
        minY: Math.max(0, minY - marginPt),
        maxX: Math.min(extracted.pageWidthPt, maxX + marginPt),
        maxY: Math.min(extracted.pageHeightPt, maxY + marginPt),
      };
    }
  }

  // Crop rendered JPEG to the active factory bounds for ultra-crisp Vision AND 1:1 aligned 2D floor underlay
  let activeFactoryJpeg: string | null = extracted?.renderedJpegBase64 || null;
  let underlayJpeg: string | null = null;
  if (extracted?.renderedJpegBase64) {
    if (cropRectPt && extracted.pageWidthPt > 0 && extracted.pageHeightPt > 0) {
      const normRect = {
        u0: cropRectPt.minX / extracted.pageWidthPt,
        v0: cropRectPt.minY / extracted.pageHeightPt,
        u1: cropRectPt.maxX / extracted.pageWidthPt,
        v1: cropRectPt.maxY / extracted.pageHeightPt,
      };
      const croppedHi = await cropJpegBase64ToNormalizedRect(extracted.renderedJpegBase64, normRect, 2048, 0.9);
      if (croppedHi) activeFactoryJpeg = croppedHi;
      underlayJpeg = await cropJpegBase64ToNormalizedRect(extracted.renderedJpegBase64, normRect, 1400, 0.78);
    } else {
      underlayJpeg = await cropJpegBase64ToNormalizedRect(
        extracted.renderedJpegBase64,
        { u0: 0, v0: 0, u1: 1, v1: 1 },
        1400,
        0.78
      );
    }
  }

  const blueprintUnderlay: FactoryBlueprintUnderlay | undefined =
    underlayJpeg && underlayJpeg.length < 1_800_000
      ? {
          dataUrl: `data:image/jpeg;base64,${underlayJpeg}`,
          opacity: 0.34,
          visible: true,
        }
      : undefined;

  // PATH A: Gemini API connected → Vision / Native Multimodal PDF reconstruction
  if (params.apiKey?.trim()) {
    const attachments: Array<{ mimeType: string; data: string }> = [];
    if (activeFactoryJpeg) {
      attachments.push({ mimeType: 'image/jpeg', data: activeFactoryJpeg });
    } else if (bytes.byteLength <= 18 * 1024 * 1024) {
      attachments.push({ mimeType: 'application/pdf', data: uint8ToBase64(bytes) });
    }

    if (attachments.length > 0) {
      const refMinX = cropRectPt ? cropRectPt.minX : 0;
      const refMinY = cropRectPt ? cropRectPt.minY : 0;
      const refW = cropRectPt ? cropRectPt.maxX - cropRectPt.minX : extracted?.pageWidthPt || 842;
      const refH = cropRectPt ? cropRectPt.maxY - cropRectPt.minY : extracted?.pageHeightPt || 595;
      const estLengthM = Math.max(12, Math.min(450, Math.round(refW * ptToM)));
      const estWidthM = Math.max(10, Math.min(260, Math.round(refH * ptToM)));

      // Send ALL cleaned & merged real equipment/warehouse/line labels (NOT dimension numbers!) with exact meter coords
      const textCoordHints = mergedTexts
        .slice(0, 160)
        .map((t) => {
          const xm = Math.max(0, Math.min(estLengthM, (t.x - refMinX) * ptToM)).toFixed(1);
          const ym = Math.max(0, Math.min(estWidthM, (t.y - refMinY) * ptToM)).toFixed(1);
          return `${t.text} (${xm}m,${ym}m)`;
        })
        .join(' | ');

      const contextText = [
        `Source: Factory Layout PDF "${params.fileName}" (active factory extent ≈ ${estLengthM}m × ${estWidthM}m${extracted ? `, pages=${extracted.pageCount}` : ''}).`,
        textCoordHints
          ? `GROUND TRUTH CAD TEXT LABELS inside this cropped hall with exact top-down (cx, cy) METER coordinates (use these exact positions and names!): ${textCoordHints}`
          : '',
        params.userNote ? `Engineer note: ${params.userNote}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      let vision = await callGeminiLayoutVision({
        apiKey: params.apiKey,
        model: params.model,
        fallbackModels: params.fallbackModels,
        prompt: buildBlueprintVisionPrompt(contextText),
        attachments,
      });

      // If rendered JPEG failed and we haven't tried native application/pdf yet, retry natively!
      if (!vision.ok && activeFactoryJpeg && bytes.byteLength <= 18 * 1024 * 1024) {
        vision = await callGeminiLayoutVision({
          apiKey: params.apiKey,
          model: params.model,
          fallbackModels: params.fallbackModels,
          prompt: buildBlueprintVisionPrompt(contextText),
          attachments: [{ mimeType: 'application/pdf', data: uint8ToBase64(bytes) }],
        });
      }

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

        // Anti-summary guard: if this is a dense AutoCAD master-plan with many real labeled elements,
        // never let a sparse Vision summary (<55% of real labels) discard the factory — fall through to exact CAD reconstruction!
        const visionIsTooSparse =
          isDenseAutoCadPdf &&
          semanticBoxes.length >= 15 &&
          vBoxes.length < Math.max(10, Math.floor(semanticBoxes.length * 0.55));

        if (vBoxes.length > 0 && !visionIsTooSparse) {
          return buildProjectFromCadGeometry({
            name: (vision.data.factoryName || cleanName).trim(),
            sourceFileName: params.fileName,
            sourceFileHash,
            rawBoxes: vBoxes,
            rawTexts: [],
            unitScaleToMeters: 1,
            detectedUnit: 'm',
            format: 'pdf',
            invertY: false,
            explicitHallDims:
              Number.isFinite(Number(vision.data.lengthM)) && Number.isFinite(Number(vision.data.widthM))
                ? { lengthM: Number(vision.data.lengthM), widthM: Number(vision.data.widthM) }
                : { lengthM: estLengthM, widthM: estWidthM },
            blueprintUnderlay,
            unscaledLayout: scaleRes.unscaledLayout,
            assumedScaleDescEn: scaleRes.assumedDescEn,
            assumedScaleDescAr: scaleRes.assumedDescAr,
            engineLabel: `PDF + ${vision.modelUsed}`,
            extraNotesAr: [
              `تمت قراءة مخطط المصنع من ملف PDF (${extracted ? `${extracted.pageCount} صفحة` : 'PDF'}) وتحليله بصرياً بدقة عالية عبر ${vision.modelUsed} واستخراج ${vBoxes.length} عنصر فعلي في 2D و 3D مع إظهار خلفية المخطط الأصلي.`,
            ],
            extraNotesEn: [
              `Read factory layout PDF directly via PDF.js + ${vision.modelUsed}, reconstructing ${vBoxes.length} actual layout elements in 2D & 3D with 1:1 blueprint underlay.`,
            ],
          });
        }
      }

      // If Gemini failed AND we also have no offline vector/text geometry, report the exact Gemini error clearly!
      if (!extracted || (extracted.rawBoxes.length === 0 && mergedTexts.length < 2)) {
        throw new LocalizedCadError(
          `Failed to analyze PDF via Gemini (${vision.errorMessage || 'Unknown error'}). Check your Gemini API key or try a model such as gemini-2.5-flash in Settings.`,
          `تعذّر تحليل ملف PDF عبر Gemini (${vision.errorMessage || 'خطأ غير معروف'}). تأكد من صحة مفتاح Gemini API أو جرّب موديل مثل gemini-2.5-flash من الإعدادات.`,
          lang
        );
      }
    }
  }

  // PATH B: Offline Vector / Semantic AutoCAD PDF reconstruction
  if (!extracted) {
    throw new LocalizedCadError(
      `Failed to open PDF (${pdfJsError || 'password-protected or unsupported file'}). Enable a Gemini API key in Settings to read it visually, or export as DXF/DWG.`,
      `تعذّر فتح ملف PDF (${pdfJsError || 'ملف محمي أو غير مدعوم'}). فعّل مفتاح Gemini API من الإعدادات لقراءته مباشرة، أو احفظ المخطط بصيغة DXF/DWG.`,
      lang
    );
  }

  if (extracted.rawBoxes.length === 0 && mergedTexts.length < 2) {
    throw new LocalizedCadError(
      'This PDF appears to be a scanned raster image without offline vector geometry or extractable text. To digitize scanned floor plans, add a free Gemini API key in Settings (⚙️) and upload the PDF again.',
      'ملف الـ PDF ده عبارة عن صورة ممسوحة ضوئياً (Scanned PDF) بدون خطوط Vector أو نصوص قابلة للاستخراج أوفلاين. لقراءة المخطط بدقة 100% كما هو مرسوم، فعّل مفتاح Gemini API المجاني من زر الإعدادات بالأعلى (⚙️) ثم ارفع الـ PDF مرة تانية.',
      lang
    );
  }

  const hasExplicitPdfScale = !scaleRes.unscaledLayout;
  const pageUsed = extracted.selectedPage || 1;
  const scaleBasisNote = scaleRes.unscaledLayout
    ? `PDF_SCALE_BASIS: UNSCALED — ${scaleRes.assumedDescEn || 'Assumed PDF fallback scale'}`
    : `PDF_SCALE_BASIS: Explicit drawing scale 1:${scaleRes.scaleDenominator ?? detectedScaleDenom ?? 'custom'}`;
  const pageUsedNote = `PDF_PAGE_USED: Page ${pageUsed} of ${extracted.pageCount}`;

  const finalizePdfImport = (built: CadImportSummary, detectedCount: number, isSemantic: boolean): CadImportSummary => {
    const dropped = built.project.cadImportMeta?.droppedItemCount ?? 0;
    const summaryEn = isSemantic
      ? `Reconstructed AutoCAD PDF factory layout (${built.machineCount} machines, ${built.conveyorCount} conveyors, ${built.zoneCount} zones built from ${detectedCount} detected semantic items and ${extracted.totalRawSegments.toLocaleString()} vector segments on page ${pageUsed}/${extracted.pageCount}).`
      : `Parsed vector PDF layout offline (page ${pageUsed}/${extracted.pageCount}: built ${built.machineCount} machines, ${built.conveyorCount} conveyors, ${built.zoneCount} zones from ${extracted.rawBoxes.length} vector shapes and ${extracted.rawTexts.length} labels${detectedScaleDenom && !scaleRes.unscaledLayout ? `, scale 1:${detectedScaleDenom}` : ', UNSCALED'}).`;
    const summaryAr = isSemantic
      ? `تم بناء مخطط المصنع من AutoCAD PDF (${built.machineCount} ماكينة، ${built.conveyorCount} سير، ${built.zoneCount} منطقة فعلية من أصل ${detectedCount} عنصر مكتشف و${extracted.totalRawSegments.toLocaleString()} خط Vector في الصفحة ${pageUsed}/${extracted.pageCount}).`
      : `تمت قراءة مخطط PDF أوفلاين (صفحة ${pageUsed}/${extracted.pageCount}: بناء ${built.machineCount} ماكينة، ${built.conveyorCount} سير، ${built.zoneCount} منطقة من ${extracted.rawBoxes.length} شكل Vector و${extracted.rawTexts.length} تسمية${detectedScaleDenom && !scaleRes.unscaledLayout ? ` بمقياس 1:${detectedScaleDenom}` : ' — بدون مقياس مؤكد'}).`;
    const buildSummaryNote = `PDF_BUILD_SUMMARY: Built ${built.machineCount} machines, ${built.conveyorCount} conveyors, ${built.zoneCount} zones (detected ${detectedCount}, dropped ${dropped}).`;

    const existingNotes = built.project.importNotes ?? [];
    built.project.importNotes = [pageUsedNote, scaleBasisNote, buildSummaryNote, ...existingNotes];
    built.notesEn = [built.notesEn[0], summaryEn, ...built.notesEn.slice(1)].filter(Boolean);
    built.notesAr = [built.notesAr[0], summaryAr, ...built.notesAr.slice(1)].filter(Boolean);
    return built;
  };

  if (isDenseAutoCadPdf && semanticBoxes.length >= 4) {
    const built = buildProjectFromCadGeometry({
      name: cleanName,
      sourceFileName: params.fileName,
      sourceFileHash,
      rawBoxes: semanticBoxes,
      rawTexts: [],
      unitScaleToMeters: ptToM,
      detectedUnit: 'm',
      hasExplicitUnitHeader: hasExplicitPdfScale,
      preserveBaseScale: true,
      language: lang,
      format: 'pdf',
      invertY: false,
      blueprintUnderlay,
      unscaledLayout: scaleRes.unscaledLayout,
      assumedScaleDescEn: scaleRes.assumedDescEn,
      assumedScaleDescAr: scaleRes.assumedDescAr,
      engineLabel: 'AutoCAD PDF Semantic Extractor',
    });
    return finalizePdfImport(built, semanticBoxes.length, true);
  }

  const built = buildProjectFromCadGeometry({
    name: cleanName,
    sourceFileName: params.fileName,
    sourceFileHash,
    rawBoxes: extracted.rawBoxes,
    rawTexts: mergedTexts.length > 0 ? mergedTexts : extracted.rawTexts,
    unitScaleToMeters: ptToM,
    detectedUnit: 'm',
    hasExplicitUnitHeader: hasExplicitPdfScale,
    preserveBaseScale: true,
    language: lang,
    format: 'pdf',
    invertY: false,
    blueprintUnderlay,
    unscaledLayout: scaleRes.unscaledLayout,
    assumedScaleDescEn: scaleRes.assumedDescEn,
    assumedScaleDescAr: scaleRes.assumedDescAr,
    engineLabel: 'PDF Vector CAD Extractor',
  });
  return finalizePdfImport(built, extracted.rawBoxes.length, false);
}
