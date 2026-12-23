import {
  CadImportSummary,
  RawCadBox,
  RawCadSegment,
  RawCadText,
  buildBlueprintVisionPrompt,
  buildProjectFromCadGeometry,
  callGeminiLayoutVision,
  clusterLineSegmentsToBoxes,
} from './cadLayoutImporter';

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
 * Converts extracted PDF vector boxes & text labels (in PDF points, top-down) into realistic meters.
 */
export function computePdfPointsToMetersScale(
  pageWidthPt: number,
  pageHeightPt: number,
  extractedTexts: string[]
): number {
  const denom = detectScaleDenominatorFromTexts(extractedTexts);
  if (denom) {
    // 1 PDF point = 1/72 inch = 0.000352778 meters on paper
    return 0.000352778 * denom;
  }
  // Default heuristic: map the long side of a standard architectural sheet (~842pt A3/A4) to ~36m
  const maxDimPt = Math.max(pageWidthPt, pageHeightPt, 100);
  return 36 / maxDimPt;
}

export interface PdfPageExtractedData {
  pageCount: number;
  pageWidthPt: number;
  pageHeightPt: number;
  rawBoxes: RawCadBox[];
  rawTexts: RawCadText[];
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
            rawTexts.map((t) => t.text)
          );
          rawBoxes.push(...clusterLineSegmentsToBoxes(rawSegments, ptScale));
        }
      } catch {
        // Non-fatal: proceed with rendered image / text
      }

      const score = rawBoxes.length * 5 + Math.min(rawTexts.length, 40) + (pageWidthPt > pageHeightPt ? 8 : 0);
      return { page, pageWidthPt, pageHeightPt, rawBoxes, rawTexts, score };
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

    // 3. Render selected floorplan page onto crisp high-res browser canvas (up to 2048px) for Gemini Vision
    let renderedJpegBase64: string | null = null;
    if (isBrowser) {
      try {
        const maxDim = 2048;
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
          renderedJpegBase64 = canvas.toDataURL('image/jpeg', 0.92).split(',')[1] || null;
        }
      } catch {
        renderedJpegBase64 = null;
      }
    }

    return {
      pageCount,
      pageWidthPt: best.pageWidthPt,
      pageHeightPt: best.pageHeightPt,
      rawBoxes: best.rawBoxes,
      rawTexts: best.rawTexts,
      renderedJpegBase64,
    };
  } finally {
    await pdfDoc.destroy().catch(() => {});
  }
}

/**
 * Full `.pdf` factory layout importer:
 * - With Gemini API connected: sends high-res 2048px rendered sheet + extracted PDF text coordinates
 *   (or native `application/pdf` inlineData if canvas render is unavailable) to Gemini Vision with failover.
 * - Offline (no Gemini key): reconstructs vector AutoCAD Plot-to-PDF drawings directly from PDF.js vectors & text.
 * - Never crashes with "Failed to decode uploaded image" and never fabricates fake layouts for scanned PDFs.
 */
export async function parsePdfLayoutToProject(params: {
  arrayBuffer: ArrayBuffer;
  fileName: string;
  userNote?: string;
  apiKey?: string;
  model?: string;
  fallbackModels?: string[];
}): Promise<CadImportSummary> {
  const bytes = new Uint8Array(params.arrayBuffer);
  const head = new TextDecoder('latin1', { fatal: false }).decode(bytes.slice(0, Math.min(bytes.length, 1024)));
  if (!head.includes('%PDF-')) {
    throw new Error(`الملف "${params.fileName}" ليس ملف PDF صالحاً.`);
  }

  const cleanName = params.fileName.replace(/\.pdf$/i, '').trim() || 'PDF Factory Layout';

  let extracted: PdfPageExtractedData | null = null;
  let pdfJsError = '';
  try {
    extracted = await extractPdfPageData(params.arrayBuffer);
  } catch (err) {
    pdfJsError = err instanceof Error ? err.message : 'PDF decode error';
  }

  // PATH A: Gemini API connected → Vision / Native Multimodal PDF reconstruction
  if (params.apiKey?.trim()) {
    const attachments: Array<{ mimeType: string; data: string }> = [];
    if (extracted?.renderedJpegBase64) {
      attachments.push({ mimeType: 'image/jpeg', data: extracted.renderedJpegBase64 });
    } else if (bytes.byteLength <= 18 * 1024 * 1024) {
      attachments.push({ mimeType: 'application/pdf', data: uint8ToBase64(bytes) });
    }

    if (attachments.length > 0) {
      const pageAspect = extracted
        ? (extracted.pageWidthPt / Math.max(1, extracted.pageHeightPt)).toFixed(2)
        : '1.41';
      const textCoordHints = extracted
        ? extracted.rawTexts
            .slice(0, 75)
            .map(
              (t) =>
                `${t.text} (${Math.round((t.x / Math.max(1, extracted!.pageWidthPt)) * 100)}%,${Math.round(
                  (t.y / Math.max(1, extracted!.pageHeightPt)) * 100
                )}%)`
            )
            .join(' | ')
        : '';

      const contextText = [
        `Source: Factory Layout PDF "${params.fileName}" (aspect W/H=${pageAspect}${extracted ? `, pages=${extracted.pageCount}` : ''}).`,
        textCoordHints ? `Extracted PDF text labels with (x%,y%) sheet positions: ${textCoordHints}` : '',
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
      if (!vision.ok && extracted?.renderedJpegBase64 && bytes.byteLength <= 18 * 1024 * 1024) {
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
        if (vBoxes.length > 0) {
          return buildProjectFromCadGeometry({
            name: (vision.data.factoryName || cleanName).trim(),
            rawBoxes: vBoxes,
            rawTexts: [],
            unitScaleToMeters: 1,
            detectedUnit: 'm',
            format: 'pdf',
            invertY: false,
            explicitHallDims:
              Number.isFinite(Number(vision.data.lengthM)) && Number.isFinite(Number(vision.data.widthM))
                ? { lengthM: Number(vision.data.lengthM), widthM: Number(vision.data.widthM) }
                : undefined,
            engineLabel: `PDF + ${vision.modelUsed}`,
            extraNotesAr: [
              `تمت قراءة مخطط المصنع من ملف PDF (${extracted ? `${extracted.pageCount} صفحة` : 'PDF'}) وتحليله بصرياً بدقة عالية عبر ${vision.modelUsed} واستخراج ${vBoxes.length} عنصر فعلي في 2D و 3D.`,
            ],
            extraNotesEn: [
              `Read factory layout PDF directly via PDF.js + ${vision.modelUsed}, reconstructing ${vBoxes.length} actual layout elements in 2D & 3D.`,
            ],
          });
        }
      }

      // If Gemini failed AND we also have no offline vector geometry, report the exact Gemini error clearly!
      if (!extracted || (extracted.rawBoxes.length === 0 && extracted.rawTexts.length < 2)) {
        throw new Error(
          `تعذّر تحليل ملف PDF عبر Gemini (${vision.errorMessage || 'خطأ غير معروف'}). تأكد من صحة مفتاح Gemini API أو جرّب موديل مثل gemini-2.5-flash من الإعدادات.`
        );
      }
    }
  }

  // PATH B: Offline Vector PDF reconstruction (AutoCAD Plot-to-PDF / Vector CAD PDFs)
  if (!extracted) {
    throw new Error(
      `تعذّر فتح ملف PDF (${pdfJsError || 'ملف محمي أو غير مدعوم'}). فعّل مفتاح Gemini API من الإعدادات لقراءته مباشرة، أو احفظ المخطط بصيغة DXF/DWG.`
    );
  }

  if (extracted.rawBoxes.length === 0 && extracted.rawTexts.length < 2) {
    throw new Error(
      'ملف الـ PDF ده عبارة عن صورة ممسوحة ضوئياً (Scanned PDF) بدون خطوط Vector أو نصوص قابلة للاستخراج أوفلاين. لقراءة المخطط بدقة 100% كما هو مرسوم، فعّل مفتاح Gemini API المجاني من زر الإعدادات بالأعلى (⚙️) ثم ارفع الـ PDF مرة تانية.'
    );
  }

  const ptToM = computePdfPointsToMetersScale(
    extracted.pageWidthPt,
    extracted.pageHeightPt,
    extracted.rawTexts.map((t) => t.text)
  );
  const detectedScaleDenom = detectScaleDenominatorFromTexts(extracted.rawTexts.map((t) => t.text));

  return buildProjectFromCadGeometry({
    name: cleanName,
    rawBoxes: extracted.rawBoxes,
    rawTexts: extracted.rawTexts,
    unitScaleToMeters: ptToM,
    detectedUnit: 'm',
    format: 'pdf',
    invertY: false,
    engineLabel: 'PDF Vector CAD Extractor',
    extraNotesAr: [
      `تمت قراءة ملف الـ PDF هندسياً أوفلاين (استخراج ${extracted.rawBoxes.length} شكل Vector و${extracted.rawTexts.length} نص${detectedScaleDenom ? ` بمقياس 1:${detectedScaleDenom}` : ''}).`,
      ...(params.apiKey?.trim()
        ? []
        : ['نصيحة: لتصنيف وتسمية أدق لمخططات الـ PDF المعقدة، يمكنك تفعيل مفتاح Gemini API من الإعدادات لقراءة المخطط بصرياً أيضاً.']),
    ],
    extraNotesEn: [
      `Parsed vector PDF layout offline (${extracted.rawBoxes.length} vector shapes, ${extracted.rawTexts.length} text labels${detectedScaleDenom ? `, scale 1:${detectedScaleDenom}` : ''}).`,
    ],
  });
}
