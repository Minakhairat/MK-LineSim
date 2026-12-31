import { generatedInputCodes, reliabilityConflictText, reliabilityUnknownText, ResultProvenance, resultProvenance, unionProvenance } from './importNotes';
import { betaLimitsText } from './betaLimits';
import { mostLoadedUtilText } from './bottleneckLabel';
import { formatBeltSpeed, leadTimeText, scenarioWorkerCountUnreliable, scenarioWorkerMismatchNotice } from './units';
import { ProjectData, SimulationResult } from '../types/project';
import { formatDuration } from './units';
import { downloadBlob, downloadDataUrl, rasterize2DSvgCanvas, sanitizeFilename } from './mediaCapture';
import { computeFactoryPhysicsAnalysis } from '../engineering/factoryPhysicsEngine';
import { computeYamazumiBalance, TocOptimizationReport } from '../engineering/lineBalancingEngine';
import { computeShiftEconomics, formatCurrency } from '../engineering/economicsEngine';
import type { MonteCarloReport } from '../engineering/monteCarloEngine';
import type { FleetLogisticsReport } from '../engineering/fleetLogisticsEngine';
import type { PlantCalibrationReport } from '../engineering/calibrationEngine';
import { buildRunProvenanceMetadata, MODELLING_LIMITS_EN, VALIDATION_STATUS_EN } from './appVersion';
import { containsArabicText, shapeTextForPdf } from './pdfArabicShaper';

async function loadJsPdf() {
  const mod = await import('jspdf');
  return mod.jsPDF;
}

export interface PdfExportOptions {
  orientation: 'landscape' | 'portrait';
  paperSize: 'a4' | 'letter';
  isAr: boolean;
  lineOnly?: boolean;
}

const FONT_STACK = '"Segoe UI", "Tahoma", "Cairo", "IBM Plex Sans Arabic", system-ui, sans-serif';

function createReportCanvas(orientation: 'landscape' | 'portrait'): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
} {
  const w = orientation === 'landscape' ? 1754 : 1240;
  const h = orientation === 'landscape' ? 1240 : 1754;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  return { canvas, ctx, w, h };
}

function drawReportChrome(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  project: ProjectData,
  title: string,
  isAr: boolean,
  pageNum = 1,
  totalPages = 1,
  provenance?: ResultProvenance,
  perRow?: boolean,
  workerMismatchRows?: boolean
): number {
  ctx.save();
  // Dark slate header bar
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, 96);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(0, 96, w, 6);

  ctx.direction = isAr ? 'rtl' : 'ltr';
  ctx.textBaseline = 'middle';

  // Left/Right title
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 28px ${FONT_STACK}`;
  ctx.textAlign = isAr ? 'right' : 'left';
  const titleX = isAr ? w - 48 : 48;
  ctx.fillText(`MK Tech  |  MK LineSim — ${title}`, titleX, 48);

  // Date badge on opposite edge
  ctx.font = `600 18px ${FONT_STACK}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.textAlign = isAr ? 'left' : 'right';
  const dateX = isAr ? 48 : w - 48;
  const dateStr = new Date().toLocaleDateString(isAr ? 'ar-EG' : 'en-US');
  ctx.fillText(`${isAr ? 'التاريخ:' : 'Date:'} ${dateStr}`, dateX, 48);

  // Sub-banner metadata
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 102, w, 54);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 156);
  ctx.lineTo(w, 156);
  ctx.stroke();

  ctx.fillStyle = '#334155';
  ctx.font = `600 19px ${FONT_STACK}`;
  ctx.textAlign = isAr ? 'right' : 'left';
  const metaText = isAr
    ? `المشروع: ${project.name}   |   المصنع: ${project.factoryName} (${project.factory.lengthM}م × ${project.factory.widthM}م × ${project.factory.heightM}م)`
    : `Project: ${project.name}   |   Factory: ${project.factoryName} (${project.factory.lengthM}m × ${project.factory.widthM}m × ${project.factory.heightM}m)`;
  ctx.fillText(metaText, titleX, 130);

  // Footer with Eng. Mina Khairat copyright & support phone
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, h - 54, w, 54);
  ctx.fillStyle = '#475569';
  ctx.font = `600 16px ${FONT_STACK}`;
  ctx.textAlign = isAr ? 'right' : 'left';
  const copyrightText = isAr
    ? '© 2027 MK Tech — MK LineSim. جميع الحقوق محفوظة — المهندس مينا خيرت  |  01200224513'
    : '© 2027 MK Tech — MK LineSim. Eng. Mina Khairat. All Rights Reserved.  |  01200224513';
  ctx.fillText(copyrightText, titleX, h - 26);

  ctx.textAlign = isAr ? 'left' : 'right';
  ctx.fillText(
    isAr ? `صفحة ${pageNum} من ${totalPages}` : `Page ${pageNum} / ${totalPages}`,
    dateX,
    h - 26
  );

  // Experimental-version limits statement on every page of every report.
  ctx.font = `700 15px ${FONT_STACK}`;
  const limWords = betaLimitsText(isAr).split(/\s+/);
  const limLines: string[] = [];
  let limCur = '';
  for (const wd of limWords) {
    const t = limCur ? `${limCur} ${wd}` : wd;
    if (limCur && ctx.measureText(t).width > w - 96) {
      limLines.push(limCur);
      limCur = wd;
    } else limCur = t;
  }
  if (limCur) limLines.push(limCur);
  const limH = 12 + limLines.length * 21;
  ctx.fillStyle = '#fffbeb';
  ctx.fillRect(0, 157, w, limH);
  ctx.fillStyle = '#92400e';
  ctx.textAlign = isAr ? 'right' : 'left';
  ctx.textBaseline = 'alphabetic';
  limLines.forEach((ln, li) => ctx.fillText(ln, titleX, 157 + 20 + li * 21, w - 96));
  const base = 157 + limH;

  // Generated-input provenance: shown on every export so results never look fully user-supplied.
  const prov = provenance ?? { codes: generatedInputCodes(project), unknown: false };
  const gen = prov.codes;
  let used = base + 27;
  const relRows = prov.reliability ?? [];
  if (gen.length > 0 || prov.unknown || workerMismatchRows || relRows.length > 0 || prov.reliabilityUnknown) {
    const names: Record<string, [string, string]> = {
      autowired_product: ['product (Standard Product, PRD-100)', 'منتج (Standard Product, PRD-100)'],
      autowired_stages: ['production stages', 'مراحل إنتاج'],
      autowired_routes: ['product routes', 'مسارات المنتجات'],
      autowired_workers: ['workers', 'عمال'],
    };
    const list = gen.map((c) => (names[c] ? names[c][isAr ? 1 : 0] : c)).join(', ');
    const maxLineW = w - 96;
    ctx.font = `700 15px ${FONT_STACK}`;
    const genLine = gen.length > 0 && perRow
      ? isAr
        ? `الصفوف الموسومة فقط مبنية على مدخلات اتعملت تلقائياً: ${list}. الصفوف غير الموسومة لها نتيجة مسجّل إنها على مدخلاتك.`
        : `Only the rows marked below used generated inputs (not user data): ${list}. Unmarked rows with results are stamped as not using them.`
      : gen.length > 0
      ? isAr
        ? `مدخلات اتعملت تلقائياً وليست من بيانات المستخدم: ${list}. النتائج مبنية عليها.`
        : `Generated inputs, not user data: ${list}. These results are based on them.`
      : '';
    const unkLine = prov.unknown && perRow
      ? isAr
        ? 'الصفوف الموسومة "مصدر غير معروف" نتيجتها محفوظة قبل تسجيل المصدر. صحّح الأول أي عدد عمال موسوم، وبعدين شغّلها من جديد.'
        : 'Rows marked "provenance unknown" were saved before provenance was recorded. After correcting any flagged worker counts, re-run them.'
      : prov.unknown
      ? isAr
        ? 'مصدر مدخلات النتائج المحفوظة غير معروف (قبل تسجيل المصدر). شغّل المحاكاة من جديد.'
        : 'Input provenance of these saved results is unknown (computed before it was recorded). Re-run the simulation.'
      : '';
    const wkLine = workerMismatchRows ? scenarioWorkerMismatchNotice(isAr) : '';
    const relLine = relRows.length > 0 ? (perRow ? (isAr ? 'الصفوف الموسومة بس: ' : 'Marked rows only: ') : '') + reliabilityConflictText(relRows, isAr) : '';
    const relUnkLine = prov.reliabilityUnknown ? reliabilityUnknownText(isAr) : '';
    const words = [genLine, unkLine, wkLine, relLine, relUnkLine].filter(Boolean).join(' ').split(/\s+/);
    const wrapped: string[] = [];
    let curLine = '';
    for (const wd of words) {
      const t = curLine ? `${curLine} ${wd}` : wd;
      if (curLine && ctx.measureText(t).width > maxLineW) {
        wrapped.push(curLine);
        curLine = wd;
      } else curLine = t;
    }
    if (curLine) wrapped.push(curLine);
    const boxH = 16 + wrapped.length * 21;
    ctx.fillStyle = '#fef2f2';
    ctx.fillRect(0, base, w, boxH);
    ctx.fillStyle = '#991b1b';
    ctx.font = `700 15px ${FONT_STACK}`;
    ctx.textAlign = isAr ? 'right' : 'left';
    ctx.textBaseline = 'alphabetic';
    wrapped.forEach((ln, li) => ctx.fillText(ln, titleX, base + 20 + li * 21, maxLineW));
    used = base + boxH + 27;
  }

  ctx.restore();
  return used;
}

async function appendCanvasPagesToPdf(
  canvases: HTMLCanvasElement[],
  opts: PdfExportOptions,
  filename: string
): Promise<void> {
  const JsPDF = await loadJsPdf();
  const doc = new JsPDF({
    orientation: opts.orientation,
    unit: 'mm',
    format: opts.paperSize,
  });
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  canvases.forEach((canvas, idx) => {
    if (idx > 0) doc.addPage();
    const imgData = canvas.toDataURL('image/png');
    doc.addImage(imgData, 'PNG', 0, 0, pw, ph, undefined, 'FAST');
  });
  doc.save(filename);
}

function draw2DPlanOnCanvas(
  ctx: CanvasRenderingContext2D,
  project: ProjectData,
  startY: number,
  canvasW: number,
  canvasH: number,
  isAr: boolean,
  lineOnly: boolean
) {
  const fL = project.factory.lengthM;
  const fW = project.factory.widthM;
  const padX = 72;
  const availW = canvasW - padX * 2;
  const availH = canvasH - startY - 128;
  const scale = Math.min(availW / fL, availH / fW);
  const ox = (canvasW - fL * scale) / 2;
  const oy = startY + (availH - fW * scale) / 2;

  ctx.save();

  // Floor slab
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.fillRect(ox, oy, fL * scale, fW * scale);
  ctx.strokeRect(ox, oy, fL * scale, fW * scale);

  // Metric Grid
  const gStep = Math.max(0.5, project.factory.gridSizeM || 1);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  for (let gx = gStep; gx < fL; gx += gStep) {
    ctx.beginPath();
    ctx.moveTo(ox + gx * scale, oy);
    ctx.lineTo(ox + gx * scale, oy + fW * scale);
    ctx.stroke();
  }
  for (let gz = gStep; gz < fW; gz += gStep) {
    ctx.beginPath();
    ctx.moveTo(ox, oy + gz * scale);
    ctx.lineTo(ox + fL * scale, oy + gz * scale);
    ctx.stroke();
  }

  // Zones
  if (!lineOnly) {
    for (const z of project.factory.zones) {
      if (!z.visible) continue;
      const cx = ox + z.position.x * scale;
      const cz = oy + z.position.z * scale;
      const rw = z.dimensions.length * scale;
      const rh = z.dimensions.width * scale;
      ctx.save();
      ctx.translate(cx, cz);
      ctx.rotate((z.rotationDeg * Math.PI) / 180);
      ctx.fillStyle = `${z.color || '#64748b'}22`;
      ctx.strokeStyle = z.color || '#64748b';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
      ctx.strokeRect(-rw / 2, -rh / 2, rw, rh);
      ctx.setLineDash([]);
      ctx.fillStyle = z.color || '#475569';
      ctx.font = `600 14px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(z.name, 0, 0, rw - 8);
      ctx.restore();
    }
  }

  // Flow connections & arrows
  for (const obj of project.layoutObjects) {
    if (!obj.rendering.visible) continue;
    for (const tid of obj.connectedToIds) {
      const target = project.layoutObjects.find((o) => o.id === tid && o.rendering.visible);
      if (!target) continue;
      const x1 = ox + obj.geometry.position.x * scale;
      const y1 = oy + obj.geometry.position.z * scale;
      const x2 = ox + target.geometry.position.x * scale;
      const y2 = oy + target.geometry.position.z * scale;
      ctx.save();
      ctx.strokeStyle = obj.kind === 'conveyor' ? '#16a34a' : '#dc2626';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([8, 5]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const ang = Math.atan2(y2 - y1, x2 - x1);
      ctx.translate(mx, my);
      ctx.rotate(ang);
      ctx.fillStyle = obj.kind === 'conveyor' ? '#16a34a' : '#dc2626';
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-7, -6);
      ctx.lineTo(-7, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // Layout Objects
  for (const obj of project.layoutObjects) {
    if (!obj.rendering.visible) continue;
    if (lineOnly && !obj.productionLineId && !obj.stageId && obj.kind !== 'conveyor') continue;
    const cx = ox + obj.geometry.position.x * scale;
    const cz = oy + obj.geometry.position.z * scale;
    const rw = Math.max(18, obj.geometry.dimensions.length * scale);
    const rh = Math.max(14, obj.geometry.dimensions.width * scale);

    ctx.save();
    ctx.translate(cx, cz);
    ctx.rotate((obj.geometry.rotationDeg * Math.PI) / 180);
    ctx.fillStyle =
      obj.kind === 'conveyor'
        ? '#334155'
        : obj.kind === 'workstation'
        ? '#1e3a8a'
        : obj.kind === 'buffer'
        ? '#0f766e'
        : obj.kind === 'storage'
        ? '#92400e'
        : '#1e293b';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
    ctx.strokeRect(-rw / 2, -rh / 2, rw, rh);

    ctx.fillStyle = '#ffffff';
    ctx.font = `600 13px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Keep the label readable: the box keeps its true orientation, but text is never drawn upside down.
    const rotNorm = ((obj.geometry.rotationDeg % 360) + 360) % 360;
    if (rotNorm > 90 && rotNorm <= 270) ctx.rotate(Math.PI);
    {
      // Fit the label without squeezing glyphs: shrink the font, then wrap on a space, then fall back to compression.
      const maxW = rw - 6;
      const weight = '600';
      let size = 13;
      const fitOne = (t: string) => {
        size = 13;
        ctx.font = `${weight} ${size}px ${FONT_STACK}`;
        while (size > 8 && ctx.measureText(t).width > maxW) {
          size -= 1;
          ctx.font = `${weight} ${size}px ${FONT_STACK}`;
        }
        return ctx.measureText(t).width <= maxW;
      };
      if (fitOne(obj.name)) {
        ctx.fillText(obj.name, 0, 0, maxW);
      } else {
        const words = obj.name.split(' ');
        let best: [string, string] | null = null;
        let bestW = Infinity;
        for (let i = 1; i < words.length; i++) {
          const a = words.slice(0, i).join(' ');
          const b = words.slice(i).join(' ');
          const w = Math.max(ctx.measureText(a).width, ctx.measureText(b).width);
          if (w < bestW) { bestW = w; best = [a, b]; }
        }
        if (best && rh >= 18) {
          size = 13;
          ctx.font = `${weight} ${size}px ${FONT_STACK}`;
          while (size > 7 && Math.max(ctx.measureText(best[0]).width, ctx.measureText(best[1]).width) > maxW) {
            size -= 1;
            ctx.font = `${weight} ${size}px ${FONT_STACK}`;
          }
          ctx.fillText(best[0], 0, -size * 0.55, maxW);
          ctx.fillText(best[1], 0, size * 0.55, maxW);
        } else {
          ctx.fillText(obj.name, 0, 0, maxW);
        }
      }
    }
    ctx.restore();
  }

  // Workers
  for (const w of project.workers) {
    const wx = ox + w.position.x * scale;
    const wz = oy + w.position.z * scale;
    ctx.beginPath();
    ctx.arc(wx, wz, Math.max(10, 0.34 * scale), 0, Math.PI * 2);
    ctx.fillStyle = w.color || '#1d4ed8';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `bold 11px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(w.label, wx, wz);
  }

  // Summary Legend bar
  ctx.direction = isAr ? 'rtl' : 'ltr';
  ctx.fillStyle = '#475569';
  ctx.font = `600 16px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  const totalObjs = project.layoutObjects.length;
  const shownObjs = lineOnly
    ? project.layoutObjects.filter((o) => o.rendering.visible && (o.productionLineId || o.stageId || o.kind === 'conveyor')).length
    : totalObjs;
  const eqAr = lineOnly ? `معدات الخط المعروضة: ${shownObjs} من ${totalObjs} في المصنع` : `المعدات: ${totalObjs}`;
  const eqEn = lineOnly ? `Line objects shown: ${shownObjs} of ${totalObjs} in factory` : `Equipment: ${totalObjs}`;
  const summary = isAr
    ? `الأبعاد: ${fL}م × ${fW}م  ·  الشبكة: ${gStep}م  ·  ${eqAr}  ·  المراحل: ${project.stages.length}  ·  العمال: ${project.workers.length}`
    : `Dimensions: ${fL}m × ${fW}m  ·  Grid: ${gStep}m  ·  ${eqEn}  ·  Stages: ${project.stages.length}  ·  Operators: ${project.workers.length}`;
  ctx.fillText(summary, canvasW / 2, oy + fW * scale + 36);

  ctx.restore();
}

export function export2DFactoryCanvasPdf(project: ProjectData, opts: PdfExportOptions): void {
  const { canvas, ctx, w, h } = createReportCanvas(opts.orientation);
  const title = opts.lineOnly
    ? opts.isAr
      ? 'مخطط خط الإنتاج الهندسي (2D)'
      : '2D Production Line Engineering Layout'
    : opts.isAr
    ? 'مخطط المصنع الهندسي الكامل (2D)'
    : '2D Factory Engineering Layout';
  const startY = drawReportChrome(ctx, w, h, project, title, opts.isAr, 1, 1);
  draw2DPlanOnCanvas(ctx, project, startY, w, h, opts.isAr, Boolean(opts.lineOnly));

  const suffix = opts.lineOnly ? 'line_2d' : 'factory_2d';
  appendCanvasPagesToPdf([canvas], opts, `${sanitizeFilename(project.name)}_${suffix}.pdf`);
}

export async function export2DFactoryPng(project: ProjectData, isAr: boolean): Promise<void> {
  const liveCanvas = await rasterize2DSvgCanvas(false);
  if (liveCanvas) {
    downloadDataUrl(liveCanvas.toDataURL('image/png'), `${sanitizeFilename(project.name)}_2d_layout.png`);
    return;
  }
  const { canvas, ctx, w, h } = createReportCanvas('landscape');
  const title = isAr ? 'مخطط المصنع ثنائي الأبعاد (2D)' : '2D Factory Layout Snapshot';
  const startY = drawReportChrome(ctx, w, h, project, title, isAr, 1, 1);
  draw2DPlanOnCanvas(ctx, project, startY, w, h, isAr, false);
  canvas.toBlob((blob) => {
    if (blob) downloadBlob(blob, `${sanitizeFilename(project.name)}_2d_layout.png`);
  }, 'image/png');
}

export function exportKpiCanvasPdf(
  project: ProjectData,
  result: SimulationResult,
  opts: PdfExportOptions
): void {
  const { isAr } = opts;
  const k = result.kpis;
  // A stalled run has no established bottleneck: report where the flow stops, as a location only.
  const stallIds = new Set((result.stallWarnings || []).map((w) => w.stageId));
  const stalled = stallIds.size > 0;
  const stallNames = result.stageAnalytics.filter((s) => stallIds.has(s.stageId)).map((s) => s.stageName).join(', ');
  const rows = result.stageAnalytics;

  const firstPageRowsCap = opts.orientation === 'landscape' ? 8 : 16;
  const nextPageRowsCap = opts.orientation === 'landscape' ? 14 : 24;
  const remaining = Math.max(0, rows.length - firstPageRowsCap);
  const totalPages = 1 + (remaining > 0 ? Math.ceil(remaining / nextPageRowsCap) : 0);

  const pages: HTMLCanvasElement[] = [];

  // Page 1: KPI Cards + Stage Table Head
  const p1 = createReportCanvas(opts.orientation);
  // A stalled run is not titled as a bottleneck analysis: the report shows where the flow stops.
  const title = stalled
    ? isAr
      ? 'تقرير مؤشرات الأداء وموقع التعليق (KPI)'
      : 'Simulation KPI & Stall Location Report'
    : isAr
      ? 'تقرير مؤشرات الأداء وتحليل الاختناقات (KPI)'
      : 'Simulation KPI & Bottleneck Report';
  let y = drawReportChrome(p1.ctx, p1.w, p1.h, project, title, isAr, 1, totalPages, resultProvenance(result));

  const ctx = p1.ctx;
  ctx.save();
  ctx.direction = isAr ? 'rtl' : 'ltr';

  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 24px ${FONT_STACK}`;
  ctx.textAlign = isAr ? 'right' : 'left';
  const edgeX = isAr ? p1.w - 48 : 48;
  ctx.fillText(
    isAr ? 'ملخص مؤشرات الأداء المحسوبة من محرك الأحداث المتقطعة' : 'Executive KPI Summary (Measured from Discrete Event Engine)',
    edgeX,
    y + 10
  );
  y += 38;

  const kpiCards = [
    {
      label: isAr ? 'الوحدات السليمة' : 'Good Units',
      val: `${k.goodUnits}`,
      sub: isAr ? `الهالك: ${k.defectiveUnits} · الإجمالي: ${k.actualProduction}` : `Scrap: ${k.defectiveUnits} · Total: ${k.actualProduction}`,
    },
    {
      label: isAr ? 'الإنتاج المخطط ونسبة التحقق' : 'Planned & Attainment',
      val: `${k.productionAttainmentPct.toFixed(1)}%`,
      sub: isAr ? `المخطط: ${k.totalPlannedProduction} وحدة` : `Target: ${k.totalPlannedProduction} units`,
    },
    {
      label: isAr ? 'معدل الإنتاج / ساعة' : 'Throughput / Hour',
      val: `${k.hourlyOutput.toFixed(1)} ${isAr ? 'و/س' : 'u/hr'}`,
      sub: isAr ? `متوسط الدورة: ${k.avgCycleTimeSec.toFixed(1)}ث` : `Avg Cycle: ${k.avgCycleTimeSec.toFixed(1)}s`,
    },
    {
      label: stalled ? (isAr ? 'موقع التعليق' : 'Stall Location') : isAr ? 'مرحلة الاختناق' : 'Bottleneck Stage',
      val: stalled ? stallNames || 'N/A' : k.bottleneckStageName || 'N/A',
      sub: stalled
        ? isAr
          ? `كفاءة الخط: ${k.lineEfficiencyPct.toFixed(1)}%`
          : `Line Eff: ${k.lineEfficiencyPct.toFixed(1)}%`
        : isAr
          ? `الأكثر تحميلًا بالترتيب${mostLoadedUtilText(result, true)}، مش اختبار سعة`
          : `Most-loaded by ranking${mostLoadedUtilText(result, false)}, not a capacity test`,
    },
    {
      label: isAr ? 'متوسط زمن التسليم' : 'Avg Lead Time',
      val: leadTimeText(k.avgLeadTimeSec),
      sub: isAr ? `تشغيل: ${k.avgProcessingTimeSec.toFixed(0)}ث · انتظار: ${k.avgWaitingTimeSec.toFixed(0)}ث` : `Proc: ${k.avgProcessingTimeSec.toFixed(0)}s · Wait: ${k.avgWaitingTimeSec.toFixed(0)}s`,
    },
    {
      label: isAr ? 'استغلال العمال والماكينات' : 'Worker & Machine Util',
      val: `${k.workerUtilizationPct.toFixed(1)}% / ${k.machineUtilizationPct.toFixed(1)}%`,
      sub: isAr ? `متوسط تحت التشغيل WIP: ${k.avgWip.toFixed(1)}` : `Average WIP: ${k.avgWip.toFixed(1)} units`,
    },
  ];

  const cols = opts.orientation === 'landscape' ? 3 : 2;
  const cardGap = 18;
  const cardW = (p1.w - 96 - cardGap * (cols - 1)) / cols;
  const cardH = 104;

  kpiCards.forEach((c, idx) => {
    const colIdx = idx % cols;
    const rowIdx = Math.floor(idx / cols);
    const visualCol = isAr ? cols - 1 - colIdx : colIdx;
    const cx = 48 + visualCol * (cardW + cardGap);
    const cy = y + rowIdx * (cardH + 14);

    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.fillRect(cx, cy, cardW, cardH);
    ctx.strokeRect(cx, cy, cardW, cardH);

    const textPad = isAr ? cx + cardW - 18 : cx + 18;
    ctx.textAlign = isAr ? 'right' : 'left';
    ctx.fillStyle = '#64748b';
    ctx.font = `600 16px ${FONT_STACK}`;
    ctx.fillText(c.label, textPad, cy + 26, cardW - 32);

    ctx.fillStyle = idx === 3 ? '#dc2626' : '#0f172a';
    ctx.font = `bold 24px ${FONT_STACK}`;
    ctx.fillText(c.val, textPad, cy + 58, cardW - 32);

    ctx.fillStyle = '#475569';
    ctx.font = `500 15px ${FONT_STACK}`;
    ctx.fillText(c.sub, textPad, cy + 86, cardW - 32);
  });

  y += Math.ceil(kpiCards.length / cols) * (cardH + 14) + 28;
  ctx.restore();

  const drawStageTableSlice = (
    targetCtx: CanvasRenderingContext2D,
    pw: number,
    startTableY: number,
    slice: typeof rows
  ) => {
    targetCtx.save();
    targetCtx.direction = isAr ? 'rtl' : 'ltr';
    targetCtx.fillStyle = '#0f172a';
    targetCtx.font = `bold 22px ${FONT_STACK}`;
    targetCtx.textAlign = isAr ? 'right' : 'left';
    targetCtx.fillText(
      isAr ? 'تحليل أداء مراحل الإنتاج التفصيلي' : 'Stage Performance Breakdown',
      isAr ? pw - 48 : 48,
      startTableY
    );

    const ty = startTableY + 22;
    const tableW = pw - 96;
    const weights = [0.28, 0.09, 0.09, 0.08, 0.11, 0.11, 0.08, 0.08, 0.08];
    const headers = isAr
      ? ['المرحلة', 'الداخل', 'المكتمل', 'الهالك', 'الدورة (ث)', 'الانتظار (ث)', 'أقصى طابور', 'استغلال%', 'حجب%']
      : ['Stage', 'Entered', 'Done', 'Scrap', 'Cycle (s)', 'Wait (s)', 'Max Q', 'Util %', 'Blocked %'];

    const rowH = 44;
    // Header background
    targetCtx.fillStyle = '#0f172a';
    targetCtx.fillRect(48, ty, tableW, rowH);
    targetCtx.fillStyle = '#ffffff';
    targetCtx.font = `bold 15px ${FONT_STACK}`;
    targetCtx.textBaseline = 'middle';

    let cursorX = isAr ? pw - 48 : 48;
    headers.forEach((hdr, i) => {
      const colW = tableW * weights[i];
      if (isAr) {
        targetCtx.textAlign = i === 0 ? 'right' : 'center';
        targetCtx.fillText(hdr, i === 0 ? cursorX - 12 : cursorX - colW / 2, ty + rowH / 2, colW - 10);
        cursorX -= colW;
      } else {
        targetCtx.textAlign = i === 0 ? 'left' : 'center';
        targetCtx.fillText(hdr, i === 0 ? cursorX + 12 : cursorX + colW / 2, ty + rowH / 2, colW - 10);
        cursorX += colW;
      }
    });

    slice.forEach((sa, idx) => {
      const ry = ty + rowH * (idx + 1);
      const isBn = sa.isBottleneck && !stalled;
      targetCtx.fillStyle = isBn ? '#fef2f2' : stallIds.has(sa.stageId) ? '#fffbeb' : idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      targetCtx.fillRect(48, ry, tableW, rowH);
      targetCtx.strokeStyle = '#e2e8f0';
      targetCtx.lineWidth = 1;
      targetCtx.strokeRect(48, ry, tableW, rowH);

      const vals = [
        isBn ? `${sa.stageName} ★` : stallIds.has(sa.stageId) ? `${sa.stageName} (${isAr ? 'نقطة التعليق' : 'stall point'})` : sa.stageName,
        `${sa.enteredCount}`,
        `${sa.completedCount}`,
        `${sa.scrapCount}`,
        `${sa.avgCycleTimeSec.toFixed(1)}`,
        `${sa.avgWaitTimeSec.toFixed(1)}`,
        `${sa.maxQueueLength}`,
        `${sa.utilizationPct.toFixed(1)}%`,
        `${sa.blockedPct.toFixed(1)}%`,
      ];

      let cx = isAr ? pw - 48 : 48;
      vals.forEach((v, i) => {
        const colW = tableW * weights[i];
        targetCtx.fillStyle = i === 0 && isBn ? '#dc2626' : '#0f172a';
        targetCtx.font = i === 0 && isBn ? `bold 15px ${FONT_STACK}` : `500 15px ${FONT_STACK}`;
        if (isAr) {
          targetCtx.textAlign = i === 0 ? 'right' : 'center';
          targetCtx.fillText(v, i === 0 ? cx - 12 : cx - colW / 2, ry + rowH / 2, colW - 10);
          cx -= colW;
        } else {
          targetCtx.textAlign = i === 0 ? 'left' : 'center';
          targetCtx.fillText(v, i === 0 ? cx + 12 : cx + colW / 2, ry + rowH / 2, colW - 10);
          cx += colW;
        }
      });
    });

    targetCtx.restore();
  };

  const firstSlice = rows.slice(0, firstPageRowsCap);
  drawStageTableSlice(ctx, p1.w, y, firstSlice);

  // Modeled-flow stall notice: shown only when the post-run check flagged a stall.
  if (result.stallWarnings && result.stallWarnings.length > 0) {
    const nameOf = (id: string) => rows.find((r) => r.stageId === id)?.stageName || id;
    const names = Array.from(new Set(result.stallWarnings.map((w) => nameOf(w.stageId)))).join(', ');
    const lines = isAr
      ? [
          `تحذير: الإنتاج في النموذج بيقف عند (${names}) من نقطة معينة في التشغيل (تعليق دفعات أو انسداد متبادل)،`,
          'والأرقام اللي فوق بتعكس الوقوف ده. راجع افتراضات سعة المخزن وحجم الدفعة وخليط المنتجات.',
        ]
      : [
          `Warning: the modeled flow stops at (${names}) from some point in the run (batch stall or blocking deadlock).`,
          'The figures above reflect that stall. Review buffer capacity, batch size and product mix assumptions.',
        ];
    const boxY = y + 22 + 44 * (firstSlice.length + 1) + 24;
    const boxH = 40 + lines.length * 26;
    if (boxY + boxH < p1.h - 90) {
      ctx.save();
      ctx.direction = isAr ? 'rtl' : 'ltr';
      ctx.fillStyle = '#fffbeb';
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.fillRect(48, boxY, p1.w - 96, boxH);
      ctx.strokeRect(48, boxY, p1.w - 96, boxH);
      ctx.fillStyle = '#92400e';
      ctx.font = `600 17px ${FONT_STACK}`;
      ctx.textAlign = isAr ? 'right' : 'left';
      ctx.textBaseline = 'alphabetic';
      lines.forEach((ln, i) => {
        ctx.fillText(ln, isAr ? p1.w - 66 : 66, boxY + 32 + i * 26, p1.w - 132);
      });
      ctx.restore();
    }
  }
  pages.push(p1.canvas);

  let offset = firstPageRowsCap;
  let pageIdx = 2;
  while (offset < rows.length) {
    const pN = createReportCanvas(opts.orientation);
    const startY = drawReportChrome(pN.ctx, pN.w, pN.h, project, title, isAr, pageIdx, totalPages, resultProvenance(result));
    drawStageTableSlice(pN.ctx, pN.w, startY + 12, rows.slice(offset, offset + nextPageRowsCap));
    pages.push(pN.canvas);
    offset += nextPageRowsCap;
    pageIdx++;
  }

  if (!opts.isAr) {
    void buildKpiPdfDocument(project, result, opts).then((doc) => {
      doc.save(`${sanitizeFilename(project.name)}_kpi_report.pdf`);
    });
    return;
  }

  void (async () => {
    const doc = await buildKpiPdfDocument(project, result, opts);
    const pw = doc.internal.pageSize.getWidth();
    const ph = doc.internal.pageSize.getHeight();
    // Append Arabic RTL visual pages alongside selectable-text engineering & provenance pages
    pages.forEach((canvas) => {
      doc.addPage();
      const imgData = canvas.toDataURL('image/png');
      doc.addImage(imgData, 'PNG', 0, 0, pw, ph, undefined, 'FAST');
    });
    doc.save(`${sanitizeFilename(project.name)}_kpi_report.pdf`);
  })();
}

export function exportScenariosCanvasPdf(project: ProjectData, opts: PdfExportOptions): void {
  const { isAr } = opts;
  const { canvas, ctx, w, h } = createReportCanvas(opts.orientation);
  const title = isAr ? 'تقرير مقارنة السيناريوهات التشغيلية' : 'What-If Scenario Comparison Report';
  const startY = drawReportChrome(
    ctx, w, h, project, title, isAr, 1, 1,
    unionProvenance(project.scenarios.filter((sc) => sc.result).map((sc) => resultProvenance(sc.result))),
    true,
    project.scenarios.some((sc) => scenarioWorkerCountUnreliable(sc))
  );

  ctx.save();
  ctx.direction = isAr ? 'rtl' : 'ltr';
  const tableW = w - 96;
  const weights = [0.26, 0.08, 0.1, 0.11, 0.11, 0.11, 0.1, 0.13];
  const headers = isAr
    ? ['السيناريو', 'العمال', 'السير م/ث', 'سليم', 'التحقق%', 'زمن التسليم', 'استغلال%', 'الاختناق']
    : ['Scenario', 'Workers', 'Belt m/s', 'Good', 'Attain %', 'Lead Time', 'Worker %', 'Bottleneck'];

  const rowProv = project.scenarios.map((sc) => resultProvenance(sc.result));
  const anyTag = rowProv.some((r) => r.unknown || r.codes.length > 0 || (r.reliability?.length ?? 0) > 0 || r.reliabilityUnknown) || project.scenarios.some((sc) => scenarioWorkerCountUnreliable(sc));
  const rowH = anyTag ? 60 : 48;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(48, startY, tableW, rowH);
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 16px ${FONT_STACK}`;
  ctx.textBaseline = 'middle';

  let cursorX = isAr ? w - 48 : 48;
  headers.forEach((hdr, i) => {
    const colW = tableW * weights[i];
    if (isAr) {
      ctx.textAlign = i === 0 ? 'right' : 'center';
      ctx.fillText(hdr, i === 0 ? cursorX - 12 : cursorX - colW / 2, startY + rowH / 2, colW - 10);
      cursorX -= colW;
    } else {
      ctx.textAlign = i === 0 ? 'left' : 'center';
      ctx.fillText(hdr, i === 0 ? cursorX + 12 : cursorX + colW / 2, startY + rowH / 2, colW - 10);
      cursorX += colW;
    }
  });

  project.scenarios.slice(0, 18).forEach((sc, idx) => {
    const ry = startY + rowH * (idx + 1);
    const k = sc.result?.kpis;
    ctx.fillStyle = sc.isBaseline ? '#fef2f2' : idx % 2 === 0 ? '#ffffff' : '#f8fafc';
    ctx.fillRect(48, ry, tableW, rowH);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.strokeRect(48, ry, tableW, rowH);

    const stallFlag = sc.result?.stallWarnings && sc.result.stallWarnings.length > 0;
    const vals = [
      stallFlag ? `${sc.name} ${isAr ? '[تعليق مرصود]' : '[stall flagged]'}` : sc.name,
      `${sc.overrides.workerCount}`,
      formatBeltSpeed(sc.overrides.conveyorSpeedMps),
      k ? `${k.goodUnits}` : isAr ? 'لم يعمل' : 'Not Run',
      k ? `${k.productionAttainmentPct.toFixed(1)}%` : '-',
      k ? leadTimeText(k.avgLeadTimeSec, '-') : '-',
      k ? `${k.workerUtilizationPct.toFixed(1)}%` : '-',
      stallFlag ? (isAr ? 'غير محدد (تعليق)' : 'n/a (stall)') : k?.bottleneckStageName || '-',
    ];

    let cx = isAr ? w - 48 : 48;
    vals.forEach((v, i) => {
      const colW = tableW * weights[i];
      ctx.fillStyle = '#0f172a';
      ctx.font = i === 0 ? `bold 15px ${FONT_STACK}` : `500 15px ${FONT_STACK}`;
      const x = isAr ? (i === 0 ? cx - 12 : cx - colW / 2) : i === 0 ? cx + 12 : cx + colW / 2;
      ctx.textAlign = isAr ? (i === 0 ? 'right' : 'center') : i === 0 ? 'left' : 'center';
      if (i === 0) {
        // Scenario names wrap to at most two lines instead of being squeezed into one; a name longer than two lines ends with an ellipsis.
        ctx.font = `bold 14px ${FONT_STACK}`;
        const maxW = colW - 24;
        const words = v.split(/\s+/);
        const lines: string[] = [];
        let cur = '';
        for (const wd of words) {
          const t = cur ? `${cur} ${wd}` : wd;
          if (cur && ctx.measureText(t).width > maxW) {
            lines.push(cur);
            cur = wd;
          } else cur = t;
        }
        if (cur) lines.push(cur);
        if (lines.length > 2) {
          let last = lines.slice(1).join(' ');
          while (last.length > 1 && ctx.measureText(`${last}\u2026`).width > maxW) last = last.slice(0, -1);
          lines.length = 1;
          lines.push(`${last}\u2026`);
        }
        const rp = rowProv[idx];
        const provTag = rp.unknown
          ? (isAr ? '[مصدر المدخلات غير معروف]' : '[provenance unknown]')
          : rp.codes.length > 0
            ? (isAr ? '[مدخلات مولّدة تلقائياً]' : '[generated inputs]')
            : '';
        const wkTag = scenarioWorkerCountUnreliable(project.scenarios[idx])
          ? (isAr ? '[عدد العمال مش زي المشغَّل]' : '[workers not as run]')
          : '';
        const relTag = (rp.reliability?.length ?? 0) > 0
          ? (isAr ? '[استُخدم MTBF/MTTR]' : '[MTBF/MTTR used]')
          : rp.reliabilityUnknown
            ? (isAr ? '[التوفر غير مسجّل]' : '[reliability unknown]')
            : '';
        const tag = [provTag, wkTag, relTag].filter(Boolean).join(' ');
        const off = tag ? (lines.length === 1 ? -9 : -15) : 0;
        if (lines.length === 1) ctx.fillText(lines[0], x, ry + rowH / 2 + off, maxW);
        else lines.forEach((ln, li) => ctx.fillText(ln, x, ry + rowH / 2 + off + (li === 0 ? -9 : 9), maxW));
        if (tag) {
          ctx.fillStyle = '#b91c1c';
          ctx.font = `700 11px ${FONT_STACK}`;
          ctx.fillText(tag, x, ry + rowH - 9, maxW);
        }
      } else {
        ctx.fillText(v, x, ry + rowH / 2, colW - 10);
      }
      cx += isAr ? -colW : colW;
    });
  });

  ctx.restore();
  appendCanvasPagesToPdf([canvas], opts, `${sanitizeFilename(project.name)}_scenarios.pdf`);
}

export interface ExecutiveDecisionPdfOptions extends PdfExportOptions {
  monteCarlo?: MonteCarloReport;
  tocReport?: TocOptimizationReport;
  fleetReport?: FleetLogisticsReport;
  calibrationReport?: PlantCalibrationReport;
}

export function exportExecutiveDecisionPdf(
  project: ProjectData,
  result: SimulationResult,
  opts: ExecutiveDecisionPdfOptions
): void {
  const { isAr, orientation, monteCarlo, tocReport, fleetReport, calibrationReport } = opts;
  const { canvas, ctx, w, h } = createReportCanvas(orientation);
  const title = isAr
    ? 'التقرير الهندسي والاستشاري التنفيذي للقرارات'
    : 'Executive Industrial Engineering & Decision Brief';

  const topY = drawReportChrome(ctx, w, h, project, title, isAr, 1, 1, resultProvenance(result));

  const physics = computeFactoryPhysicsAnalysis(project, result);
  const yamazumi = computeYamazumiBalance(project, result);
  const econ = computeShiftEconomics(project, result);
  const cur = econ.config.currency;

  ctx.save();
  ctx.direction = isAr ? 'rtl' : 'ltr';
  ctx.textBaseline = 'middle';
  const marginX = 48;
  const contentW = w - marginX * 2;
  const xStart = isAr ? w - marginX : marginX;
  let y = topY + 18;

  const drawSectionHeader = (heading: string) => {
    ctx.fillStyle = '#0f172a';
    ctx.font = `bold 20px ${FONT_STACK}`;
    ctx.textAlign = isAr ? 'right' : 'left';
    ctx.fillText(heading, xStart, y, contentW);
    y += 14;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(marginX, y);
    ctx.lineTo(w - marginX, y);
    ctx.stroke();
    y += 18;
  };

  const drawCards = (cards: Array<{ label: string; value: string; sub: string }>) => {
    const gap = 14;
    const cols = cards.length;
    const cardW = (contentW - gap * (cols - 1)) / cols;
    const cardH = 88;
    cards.forEach((c, idx) => {
      const cx = isAr ? w - marginX - cardW - idx * (cardW + gap) : marginX + idx * (cardW + gap);
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.fillRect(cx, y, cardW, cardH);
      ctx.strokeRect(cx, y, cardW, cardH);

      const tx = isAr ? cx + cardW - 14 : cx + 14;
      ctx.textAlign = isAr ? 'right' : 'left';
      ctx.fillStyle = '#64748b';
      ctx.font = `600 13px ${FONT_STACK}`;
      ctx.fillText(c.label, tx, y + 20, cardW - 28);
      ctx.fillStyle = '#0f172a';
      ctx.font = `bold 22px ${FONT_STACK}`;
      ctx.fillText(c.value, tx, y + 48, cardW - 28);
      ctx.fillStyle = '#475569';
      ctx.font = `500 12px ${FONT_STACK}`;
      ctx.fillText(c.sub, tx, y + 72, cardW - 28);
    });
    y += cardH + 22;
  };

  // Section 1: Factory Physics & Line Balancing
  drawSectionHeader(
    isAr
      ? '١. فيزياء المصنع واتزان الخط (Factory Physics & Yamazumi)'
      : '1. Factory Physics, Little\'s Law & Yamazumi Line Balance'
  );
  drawCards([
    {
      label: isAr ? 'كفاءة اتزان الخط LBE' : 'Line Balance Eff. (LBE)',
      value: `${yamazumi.lineBalanceEfficiencyPct.toFixed(1)}%`,
      sub: isAr ? `مؤشر النعومة SI: ${yamazumi.smoothnessIndexSec.toFixed(1)}ث` : `Smoothness SI: ${yamazumi.smoothnessIndexSec.toFixed(1)}s`,
    },
    {
      label: isAr ? 'الحد الحرج W₀ / الفعلي WIP' : 'Critical WIP W₀ / Actual',
      value: `${physics.criticalWip.toFixed(1)} / ${physics.actualAvgWip.toFixed(1)}`,
      sub: isAr ? `قانون ليتل: ${physics.littlesLawWip.toFixed(1)} (فارق ${physics.littlesLawGapPct.toFixed(1)}%)` : `Little's Law: ${physics.littlesLawWip.toFixed(1)} (Δ ${physics.littlesLawGapPct.toFixed(1)}%)`,
    },
    {
      label: isAr ? 'زمن التشغيل الصافي T₀' : 'Raw Process Time T₀',
      value: formatDuration(physics.rawProcessTimeSec),
      sub: isAr ? `كفاءة التدفق: ${physics.flowEfficiencyPct.toFixed(1)}%` : `Flow Efficiency: ${physics.flowEfficiencyPct.toFixed(1)}%`,
    },
    {
      label: isAr ? 'الزمن المنتج الفعلي (OEE)' : 'Fully Productive (OEE)',
      value: `${physics.sixBigLosses.percentages.fullyProductivePct.toFixed(1)}%`,
      sub: isAr
        ? `أعطال ${physics.sixBigLosses.percentages.equipmentFailurePct.toFixed(1)}% · حجب/خمول ${physics.sixBigLosses.percentages.idlingBlockingStarvationPct.toFixed(1)}%`
        : `Fail ${physics.sixBigLosses.percentages.equipmentFailurePct.toFixed(1)}% · Flow ${physics.sixBigLosses.percentages.idlingBlockingStarvationPct.toFixed(1)}%`,
    },
  ]);

  // Section 2: Manufacturing Cost & Hidden Factory Economics
  drawSectionHeader(
    isAr
      ? '٢. اقتصاديات التصنيع والتكلفة الخفية (Unit Cost, COPQ & Downtime)'
      : '2. Manufacturing Economics, Unit Cost & Hidden Factory Losses'
  );
  drawCards([
    {
      label: isAr ? 'تكلفة الوحدة السليمة' : 'Unit Production Cost',
      value: formatCurrency(econ.unitProductionCost, cur),
      sub: isAr ? `التعادل: ${econ.breakEvenUnitsPerShift} وحدة/وردية` : `Break-even: ${econ.breakEvenUnitsPerShift} u/shift`,
    },
    {
      label: isAr ? 'صافي الربح السنوي' : 'Annual Net Profit',
      value: formatCurrency(econ.annualNetProfit, cur),
      sub: isAr ? `هامش الربح: ${econ.grossMarginPct.toFixed(1)}%` : `Gross Margin: ${econ.grossMarginPct.toFixed(1)}%`,
    },
    {
      label: isAr ? 'تكلفة سوء الجودة (COPQ/سنة)' : 'Annual COPQ Loss',
      value: formatCurrency(econ.copqAnnual, cur),
      sub: isAr ? `هالك ${econ.scrappedUnits} · إعادة ${econ.reworkCycles}` : `Scrap ${econ.scrappedUnits} · Rework ${econ.reworkCycles}`,
    },
    {
      label: isAr ? 'فاقد الأعطال السنوي (TOC)' : 'Annual Downtime Loss',
      value: formatCurrency(econ.downtimeOpportunityLossAnnual, cur),
      sub: isAr ? `${econ.shiftsPerYear} وردية/سنة` : `${econ.shiftsPerYear} shifts/year`,
    },
  ]);

  // Section 3: Monte Carlo 95% CI or TOC Forecast & Recommendations
  drawSectionHeader(
    monteCarlo
      ? isAr
        ? `٣. نتائج مونت كارلو (${monteCarlo.replications} تكرار) وتوصيات الاختناق TOC`
        : `3. Monte Carlo Risk (${monteCarlo.replications} Replications) & TOC Forecast`
      : isAr
      ? '٣. تشخيص نطاق التشغيل وتوقعات انتقال الاختناق TOC'
      : '3. Operating Regime Diagnosis & TOC Bottleneck Shift Forecast'
  );

  const notes: string[] = [];
  notes.push(isAr ? physics.regimeSummaryAr : physics.regimeSummaryEn);
  if (yamazumi.tocShiftForecast) {
    const f = yamazumi.tocShiftForecast;
    notes.push(
      isAr
        ? `توقع TOC: الاختناق الرئيسي "${f.primaryStageName}" (${f.primaryCapacityPerHr.toFixed(1)} وحدة/س). إضافة سعة متوازية (+1) تنقل الاختناق إلى "${f.secondaryStageName}" وترفع السعة النظرية إلى ${f.newCapacityIfPrimaryDoubledPerHr.toFixed(1)} وحدة/س (+${f.theoreticalCapacityGainPct.toFixed(1)}%).`
        : `TOC Forecast: Primary constraint "${f.primaryStageName}" (${f.primaryCapacityPerHr.toFixed(1)} u/hr). Adding +1 parallel capacity shifts bottleneck to "${f.secondaryStageName}" and lifts theoretical line capacity to ${f.newCapacityIfPrimaryDoubledPerHr.toFixed(1)} u/hr (+${f.theoreticalCapacityGainPct.toFixed(1)}%).`
    );
  }
  if (monteCarlo) {
    notes.push(
      isAr
        ? `مونت كارلو (95% CI): متوسط الإنتاج السليم ${monteCarlo.goodUnits.mean.toFixed(1)} ± ${monteCarlo.goodUnits.ci95HalfWidth.toFixed(1)} وحدة (P10=${monteCarlo.goodUnits.p10.toFixed(0)}، P50=${monteCarlo.goodUnits.p50.toFixed(0)}، P90=${monteCarlo.goodUnits.p90.toFixed(0)})، واحتمال تحقيق هدف SLA (${monteCarlo.slaTargetUnits} وحدة) = ${monteCarlo.slaAttainmentProbabilityPct.toFixed(1)}%.`
        : `Monte Carlo (95% CI): Good Units = ${monteCarlo.goodUnits.mean.toFixed(1)} ± ${monteCarlo.goodUnits.ci95HalfWidth.toFixed(1)} (P10=${monteCarlo.goodUnits.p10.toFixed(0)}, P50=${monteCarlo.goodUnits.p50.toFixed(0)}, P90=${monteCarlo.goodUnits.p90.toFixed(0)}), SLA attainment (≥ ${monteCarlo.slaTargetUnits}) = ${monteCarlo.slaAttainmentProbabilityPct.toFixed(1)}%.`
    );
  }
  if (tocReport && tocReport.interventions.length > 0) {
    const top = tocReport.interventions[0];
    notes.push(
      isAr
        ? `أفضل تدخل محاكى (DES Optimizer): ${top.titleAr} → ${top.goodUnits} وحدة سليمة (${top.deltaGoodUnits >= 0 ? '+' : ''}${top.deltaGoodUnits} وحدة، ${top.deltaThroughputPct >= 0 ? '+' : ''}${top.deltaThroughputPct.toFixed(1)}%). المخزن الموصى به: Buffer=${tocReport.recommendedBufferCapacity}.`
        : `Top Simulated Lever (DES Optimizer): ${top.titleEn} -> ${top.goodUnits} good units (${top.deltaGoodUnits >= 0 ? '+' : ''}${top.deltaGoodUnits}, ${top.deltaThroughputPct >= 0 ? '+' : ''}${top.deltaThroughputPct.toFixed(1)}%). Recommended lean buffer: B=${tocReport.recommendedBufferCapacity}.`
    );
  }
  if (fleetReport) {
    notes.push(
      isAr
        ? `لوجستيات الرافعات/AGV: ${fleetReport.totalTripsPerShift} رحلة باليت/وردية، استغلال الأسطول ${fleetReport.fleetUtilizationPct.toFixed(1)}%، الأسطول الموصى به: ${fleetReport.requiredVehiclesForTargetUtil} مركبة، انتظار السحب المتوقع: ${fleetReport.expectedPickupWaitSec.toFixed(0)}ث.`
        : `Intralogistics Fleet: ${fleetReport.totalTripsPerShift} pallet trips/shift, fleet utilization ${fleetReport.fleetUtilizationPct.toFixed(1)}%, recommended fleet: ${fleetReport.requiredVehiclesForTargetUtil} vehicle(s), expected pickup wait: ${fleetReport.expectedPickupWaitSec.toFixed(0)}s.`
    );
  }
  if (calibrationReport) {
    notes.push(
      isAr
        ? `شهادة المعايرة الميدانية V&V: ${calibrationReport.verdictTitleAr} (${calibrationReport.plantShiftCount} وردية فعلية، الانحياز ${calibrationReport.throughputAudit.biasPct.toFixed(2)}%، MAPE ${calibrationReport.throughputAudit.mapePct.toFixed(2)}%، Welch p=${calibrationReport.throughputAudit.twoTailedPValue.toFixed(3)}).`
        : `Empirical V&V Certificate: ${calibrationReport.verdictTitleEn} (${calibrationReport.plantShiftCount} plant shifts, Bias ${calibrationReport.throughputAudit.biasPct.toFixed(2)}%, MAPE ${calibrationReport.throughputAudit.mapePct.toFixed(2)}%, Welch p=${calibrationReport.throughputAudit.twoTailedPValue.toFixed(3)}).`
    );
  }

  ctx.fillStyle = '#1e293b';
  ctx.font = `500 16px ${FONT_STACK}`;
  ctx.textAlign = isAr ? 'right' : 'left';
  for (const note of notes) {
    const words = note.split(/\s+/);
    let line = '• ';
    for (const wd of words) {
      const test = `${line}${wd} `;
      if (ctx.measureText(test).width > contentW && line.trim().length > 2) {
        ctx.fillText(line.trim(), xStart, y, contentW);
        y += 24;
        line = `  ${wd} `;
      } else {
        line = test;
      }
    }
    if (line.trim()) {
      ctx.fillText(line.trim(), xStart, y, contentW);
      y += 30;
    }
    if (y > h - 80) break;
  }

  ctx.restore();
  void appendCanvasPagesToPdf([canvas], opts, `${sanitizeFilename(project.name)}_executive_decision.pdf`);
}

function csvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Package 7 (Items 11, 17, 20): Builds a selectable-text jsPDF document for the KPI & OEE report.
 * Every figure — Good Units, Scrap, Target & Attainment, OEE (A × P × Q), Steady-State warm-up window,
 * Replicated N-run Mean ± 95% CI, Little's Law audit, Stage Table, Provenance (seed, replications,
 * source drawing name & SHA-256 hash, app version, operator, accepted drop count), and Modelling Limits —
 * is emitted as native selectable vector text via doc.text().
 */
export async function buildKpiPdfDocument(
  project: ProjectData,
  result: SimulationResult,
  opts: PdfExportOptions
) {
  const JsPDF = await loadJsPdf();
  const doc = new JsPDF({
    orientation: opts.orientation,
    unit: 'mm',
    format: opts.paperSize,
  });
  const k = result.kpis;
  const prov = result.provenanceRecord ?? buildRunProvenanceMetadata(project, result);
  const rep = result.replicatedSummary;
  const ss = result.steadyStateSummary;
  const econ = computeShiftEconomics(project, result);
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const margin = 12;
  const maxW = pw - margin * 2;
  let y = 14;

  // Detect any Arabic text across project, factory, bottleneck, or stages -> load embedded Unicode TTF (no Latin-1 garbage!)
  const hasArabicInDoc =
    containsArabicText(project.name) ||
    containsArabicText(project.factoryName) ||
    containsArabicText(k.bottleneckStageName || '') ||
    result.stageAnalytics.some((sa) => containsArabicText(sa.stageName));

  let pdfFont = 'helvetica';
  if (hasArabicInDoc) {
    const { DEJAVU_ARABIC_TTF_BASE64 } = await import('./pdfArabicFontBase64');
    doc.addFileToVFS('DejaVuSansArabic.ttf', DEJAVU_ARABIC_TTF_BASE64);
    doc.addFont('DejaVuSansArabic.ttf', 'DejaVuArabic', 'normal');
    doc.addFont('DejaVuSansArabic.ttf', 'DejaVuArabic', 'bold');
    pdfFont = 'DejaVuArabic';
  }
  const prep = (s: string) => (hasArabicInDoc ? shapeTextForPdf(s) : s);
  const visualTextOpts = hasArabicInDoc
    ? {
        isInputVisual: true,
        isOutputVisual: true,
        isInputRtl: false,
        isOutputRtl: false,
        isSymmetricSwapping: false,
      }
    : undefined;

  const ensureSpace = (needMm: number) => {
    if (y + needMm > ph - 14) {
      doc.addPage();
      y = 14;
    }
  };

  const addHeading = (text: string) => {
    ensureSpace(10);
    doc.setFont(pdfFont, 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    const lines = doc.splitTextToSize(text, maxW) as string[];
    for (const ln of lines) {
      doc.text(prep(ln), margin, y, visualTextOpts);
      y += 4.2;
    }
    y -= 2.5;
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y, pw - margin, y);
    y += 4.5;
  };

  const addWrapped = (text: string, fontSize = 8.4, bold = false, rgb: [number, number, number] = [30, 41, 59]) => {
    doc.setFont(pdfFont, bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    // Wrap logical text on safe width (-2mm cushion) BEFORE shaping each line visually so wrapped Arabic lines stay in logical reading order
    const lines = doc.splitTextToSize(text, Math.max(40, maxW - 2)) as string[];
    const step = fontSize * 0.44;
    for (const ln of lines) {
      ensureSpace(step + 1);
      doc.text(prep(ln), margin, y, visualTextOpts);
      y += step;
    }
    y += 1.2;
  };

  // Title Banner (strictly bounded within margins on both Portrait A4 and Landscape A4)
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pw, 20, 'F');
  doc.setFillColor(220, 38, 38);
  doc.rect(0, 20, pw, 1.2, 'F');
  doc.setFont(pdfFont, 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(255, 255, 255);
  doc.text('MK LineSim — Consultancy KPI, OEE & Provenance Report', margin, 9.5);
  doc.setFont(pdfFont, 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(203, 213, 225);
  doc.text(`App v${prov.appVersion}  |  Generated: ${prov.generatedAt}`, margin, 15.8);
  y = 26;

  // Beta limits disclosure
  addWrapped(`NOTICE: ${betaLimitsText(false)}`, 8, true, [146, 64, 14]);

  // Project & Provenance Audit Trail (Item 17)
  addHeading('1. Provenance & Audit Trail');
  addWrapped(
    `Project: ${project.name}  |  Factory: ${project.factoryName} (${project.factory.lengthM}m x ${project.factory.widthM}m x ${project.factory.heightM}m)`,
    8.4,
    true
  );
  addWrapped(
    `App Version: ${prov.appVersion}  |  Operator: ${prov.operatorName}  |  Random Seed: ${prov.seed}  |  Replications: N=${prov.replications}  |  Horizon: ${formatDuration(prov.runHorizonSec)} (${prov.shiftCount} shift(s))  |  Warm-Up Excluded: ${formatDuration(prov.warmupSec)}`
  );
  if (prov.sourceFileName || prov.sourceFileHash) {
    addWrapped(
      `Source Drawing: ${prov.sourceFileName || 'Manual/Generated'}  |  SHA-256: ${prov.sourceFileHash || 'N/A'}${
        prov.unscaledLayout ? '  |  STATUS: UNSCALED (assumed scale)' : ''
      }`
    );
  }
  if ((prov.droppedItemCount ?? 0) > 0) {
    addWrapped(
      `Partial CAD Import Record: ${prov.droppedItemCount} object(s) dropped; accepted in writing: ${prov.acceptedDropCount ?? 0}.`,
      8.4,
      true,
      [153, 27, 27]
    );
  }

  // Replicated Headline & Uncertainty (Item 11)
  addHeading('2. Headline Output, Replicated Uncertainty (95% CI) & Reconciled Efficiency');
  if (rep && rep.replications > 1) {
    addWrapped(
      `Replicated Good Units (N=${rep.replications}, Base Seed ${rep.baseSeed}): ${rep.goodUnitsMean.toFixed(1)} +/- ${rep.goodUnitsCi95HalfWidth.toFixed(2)} units (95% CI) | Range: ${rep.goodUnitsMin.toFixed(0)}-${rep.goodUnitsMax.toFixed(0)} | P10=${rep.goodUnitsP10.toFixed(1)}, P50=${rep.goodUnitsP50.toFixed(1)}, P90=${rep.goodUnitsP90.toFixed(1)}`,
      8.6,
      true
    );
    addWrapped(
      `Replicated OEE: ${rep.oeeMean.toFixed(1)}% +/- ${rep.oeeCi95HalfWidth.toFixed(2)}% (95% CI)  |  Replicated Good Throughput: ${rep.throughputMean.toFixed(1)} +/- ${rep.throughputCi95HalfWidth.toFixed(2)} u/hr  |  Replicated Lead Time: ${rep.leadTimeMeanSec.toFixed(1)}s +/- ${rep.leadTimeCi95HalfWidth.toFixed(1)}s`
    );
  } else if (result.replicatedSummarySkippedReason) {
    addWrapped(
      `Single-Seed Basis Disclosure: ${result.replicatedSummarySkippedReason}`,
      8.2,
      true,
      [146, 64, 14]
    );
  }
  addWrapped(
    `Primary Seed (${prov.seed}) Realisation: Good Units = ${k.goodUnits} | Scrap = ${k.defectiveUnits} | Total Processed = ${k.actualProduction} | Units/Shift = ${k.unitsPerShift.toFixed(1)} (${k.simulatedShiftCount ?? 1} shift(s))${k.unitsPerDay !== undefined ? ` | Units/Day = ${k.unitsPerDay.toFixed(1)} (${k.unitsPerDayIsExtrapolated ? k.unitsPerDayBasisEn || 'Extrapolated' : 'measured'})` : ''}`
  );
  const planDenom = k.observedPlannedProduction ?? k.totalPlannedProduction;
  addWrapped(
    `Attainment = ${k.productionAttainmentPct.toFixed(1)}% (Basis: ${k.goodUnits} good units / ${planDenom.toFixed(0)} ${k.observedPlannedProduction !== undefined ? 'observed-window planned' : 'planned target'} units) | Good Throughput = ${k.hourlyOutput.toFixed(1)} good u/hr | Avg Lead Time = ${leadTimeText(k.avgLeadTimeSec)} (Proc ${k.avgProcessingTimeSec.toFixed(0)}s, Wait ${k.avgWaitingTimeSec.toFixed(0)}s)`
  );
  addWrapped(
    `Line Balance (Static Route Property, NOT run efficiency) = ${k.lineEfficiencyPct.toFixed(1)}% | Worker Util = ${k.workerUtilizationPct.toFixed(1)}% | Machine Util = ${k.machineUtilizationPct.toFixed(1)}% | Bottleneck = ${k.bottleneckStageName || `None (${k.bottleneckReasonEn || 'no units produced'})`}`
  );
  if (k.capacityGapReasonEn) {
    addWrapped(`Capacity & Constraint Audit: ${k.capacityGapReasonEn}`, 8.4, false, [146, 64, 14]);
  }
  if ((k.reworkCapHits ?? 0) > 0) {
    const capStages = result.stageAnalytics
      .filter((s) => (s.reworkCapHits ?? 0) > 0)
      .map((s) => `${s.stageName} (${s.reworkCapHits})`)
      .join(', ');
    addWrapped(
      `Rework Pass Limit Audit: ${k.reworkCapHits} unit(s) stopped at configured maxReworkPasses=${k.maxReworkPasses ?? 2}${capStages ? ` — ${capStages}` : ''}.`,
      8.4,
      false,
      [146, 64, 14]
    );
  }

  // OEE Breakdown & Steady-State Warm-Up (Item 20)
  addHeading('3. OEE Breakdown (A x P x Q), Warm-Up Steady-State & Little\'s Law Audit');
  const oee = k.oeePct ?? 0;
  const avail = k.availabilityPct ?? 0;
  const perf = k.performancePct ?? 0;
  const qual = k.qualityPct ?? 0;
  addWrapped(
    `OEE = ${oee.toFixed(1)}%  |  Availability (A) = ${avail.toFixed(1)}% (OEE availability, time-based: Operating / Scheduled Time)`,
    8.6,
    true
  );
  addWrapped(
    `Performance (P) = ${perf.toFixed(1)}% (Bottleneck Ideal Work / Operating Time${k.performanceAnomaly ? ' [ANOMALY >100.05%]' : ''})  |  Quality (Q) = ${qual.toFixed(1)}% (Good / Total Processed)`,
    8.6,
    true
  );
  if (k.singleProductOeeNoteEn) {
    addWrapped(`Single-Product OEE Basis Note: ${k.singleProductOeeNoteEn}`, 8.2, false, [30, 64, 175]);
  }
  if (ss) {
    addWrapped(
      `Warm-Up & Steady-State Window (Warm-Up ${formatDuration(ss.warmupSec)}, Observation ${formatDuration(ss.observationWindowSec)}): Steady-State Good Units = ${ss.goodUnits}, Throughput = ${ss.hourlyOutput.toFixed(1)} u/hr, OEE = ${ss.oeePct.toFixed(1)}% (A=${ss.availabilityPct.toFixed(1)}%, P=${ss.performancePct.toFixed(1)}%, Q=${ss.qualityPct.toFixed(1)}%)${ss.performanceAnomaly ? ' [ANOMALY >100.05%]' : ''}`
    );
  }
  if (k.littleLawAudit) {
    const ll = k.littleLawAudit;
    const unfinNote =
      ll.unfinishedUnitsAtEnd !== undefined
        ? `${ll.unfinishedUnitsAtEnd} units still in system at end (${ll.unfinishedWipSharePct.toFixed(1)}% of WIP time)`
        : ll.reasonEn || 'Boundary transient';
    addWrapped(
      `Little's Law Audit (Calendar Window): Reported Avg WIP = ${ll.reportedAvgWip.toFixed(2)} units | Implied (lambda_cal x LT) = ${ll.impliedWipFromGoodRate.toFixed(2)} units | Boundary Residual: ${unfinNote} | Scrap WIP Share = ${ll.scrapWipSharePct.toFixed(1)}%`
    );
  }
  if (econ.isDefaultEconomics) {
    addWrapped(
      'Economics Basis: Not Configured (no project economics entered — configure selling price, labor & overhead in Decision Lab to compute annual net profit and unit cost).',
      8.3,
      false,
      [146, 64, 14]
    );
  } else {
    addWrapped(
      `Economics Basis: Annual Net Profit = ${formatCurrency(econ.annualNetProfit, econ.config.currency)} | Unit Cost = ${formatCurrency(econ.unitProductionCost, econ.config.currency)} | Project-configured economics`
    );
  }

  // Stage Performance Table (Selectable Text — responsive column widths strictly bounded inside maxW)
  addHeading('4. Stage Performance Breakdown');
  const colWeights = [0.29, 0.06, 0.06, 0.06, 0.075, 0.075, 0.06, 0.075, 0.075, 0.075, 0.095];
  const colWidths = colWeights.map((w) => w * maxW);
  const colX: number[] = [];
  let runX = margin;
  for (const cw of colWidths) {
    colX.push(runX);
    runX += cw;
  }
  const headers = ['Stage', 'In', 'Done', 'Scrap', 'Cyc(s)', 'Wait(s)', 'MaxQ', 'Util%', 'Blk%', 'OEE%', 'Role'];
  doc.setFont(pdfFont, 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(15, 23, 42);
  ensureSpace(7);
  headers.forEach((h, idx) => {
    doc.text(h, colX[idx], y);
  });
  y += 4;
  doc.setFont(pdfFont, 'normal');
  doc.setFontSize(7.2);
  const stageColMaxW = Math.max(20, colWidths[0] - 2);
  for (const sa of result.stageAnalytics) {
    const stageLines = (doc.splitTextToSize(sa.stageName, stageColMaxW) as string[]).slice(0, 2);
    const rowH = Math.max(4.4, stageLines.length * 3.6 + 1.0);
    ensureSpace(rowH + 1);
    doc.setTextColor(sa.isBottleneck ? 185 : 30, sa.isBottleneck ? 28 : 41, sa.isBottleneck ? 28 : 59);
    stageLines.forEach((ln, li) => {
      doc.text(prep(ln), colX[0], y + li * 3.5, visualTextOpts);
    });
    const numVals = [
      String(sa.enteredCount),
      String(sa.completedCount),
      String(sa.scrapCount),
      sa.avgCycleTimeSec.toFixed(1),
      sa.avgWaitTimeSec.toFixed(1),
      String(sa.maxQueueLength),
      `${sa.utilizationPct.toFixed(1)}%`,
      `${sa.blockedPct.toFixed(1)}%`,
      `${(sa.oeePct ?? 0).toFixed(1)}%`,
      sa.isBottleneck ? 'BN' : '-',
    ];
    numVals.forEach((v, idx) => {
      doc.text(v, colX[idx + 1], y);
    });
    y += rowH;
  }

  // Finding 34: Explicitly state per-batch capacity basis for collect-batch stages
  const collectBatchStages = result.stageAnalytics.filter(
    (sa) => sa.batchMode === 'collect_batch' && (sa.batchSize ?? 1) > 1
  );
  for (const bsa of collectBatchStages) {
    const bSize = bsa.batchSize ?? 1;
    const cfgBatchSec = bsa.configuredCycleTimeSec ?? bsa.avgCycleTimeSec;
    const perUnitSec = bsa.effectiveTheoreticalUnitCycleSec ?? (cfgBatchSec / bSize);
    const theoUph = bsa.theoreticalCapacityPerHour ?? (perUnitSec > 0 ? 3600 / perUnitSec : 0);
    const measUph = bsa.actualCapacityPerHour ?? 0;
    addWrapped(
      `Batch Capacity Basis (${bsa.stageName}): ${cfgBatchSec.toFixed(1)}s per batch of ${bSize} (${perUnitSec.toFixed(1)}s/unit effective) | Theoretical ${theoUph.toFixed(1)} u/h | Measured ${measUph.toFixed(1)} u/h.`,
      8.0,
      false,
      [30, 64, 175]
    );
  }

  // Validation Status, Independent Review & Structural Modelling Limits Disclosure (Step 10)
  addHeading('5. Validation Status, Independent Review & Structural Modelling Limits');
  for (const vs of VALIDATION_STATUS_EN) {
    addWrapped(`- ${vs}`, 7.5, false, [120, 53, 15]);
  }
  for (const lim of MODELLING_LIMITS_EN) {
    addWrapped(`- ${lim}`, 7.5, false, [71, 85, 105]);
  }

  return doc;
}

/**
 * Package 7 (Item 21): Builds a KPI summary CSV (one row per KPI, exact precision matching screen & PDF)
 * with full provenance metadata and UTF-8 BOM for Microsoft Excel.
 */
export function buildKpiCsv(
  project: ProjectData,
  result: SimulationResult,
  isAr = false
): string {
  const k = result.kpis;
  const prov = result.provenanceRecord ?? buildRunProvenanceMetadata(project, result);
  const rep = result.replicatedSummary;
  const ss = result.steadyStateSummary;
  const econ = computeShiftEconomics(project, result);
  const header = isAr
    ? 'القسم,المؤشر,القيمة,الوحدة,الأساس_والملاحظات'
    : 'Section,Metric,Value,Unit,Basis_And_Notes';

  // Finding 26: One KPI, one headline number across UI card, CSV, and PDF when replicated (N > 1)
  const hasRep = Boolean(rep && rep.replications > 1);
  const headlineGoodVal: string | number = hasRep ? rep!.goodUnitsMean.toFixed(1) : k.goodUnits;
  const headlineGoodBasis = hasRep
    ? `Mean of N=${rep!.replications} replications (+/- ${rep!.goodUnitsCi95HalfWidth.toFixed(2)} 95% CI; primary seed ${prov.seed}: ${k.goodUnits})`
    : result.replicatedSummarySkippedReason
    ? `Primary seed ${prov.seed} (${result.replicatedSummarySkippedReason})`
    : `Primary seed ${prov.seed}`;

  const rows: Array<[string, string, string | number, string, string]> = [
    ['Output', 'Good Units', headlineGoodVal, 'units', headlineGoodBasis],
    ['Output', 'Defective / Scrap Units', k.defectiveUnits, 'units', 'Scrapped during run'],
    ['Output', 'Total Processed Units', k.actualProduction, 'units', `${k.goodUnits} good + ${k.defectiveUnits} scrap`],
    ['Output', 'Planned Target Production', (k.observedPlannedProduction ?? k.totalPlannedProduction).toFixed(0), 'units', k.observedPlannedProduction !== undefined ? `Observed-window plan (full shift plan ${k.totalPlannedProduction})` : 'Attainment denominator'],
    ['Output', 'Production Attainment', k.productionAttainmentPct.toFixed(1), '%', `${k.goodUnits} / ${(k.observedPlannedProduction ?? k.totalPlannedProduction).toFixed(0)}`],
    ['Output', 'Good Throughput', k.hourlyOutput.toFixed(1), 'good u/hr', 'Good units per scheduled hour'],
    ['Output', 'Units per Shift', k.unitsPerShift.toFixed(1), 'units/shift', `Divided by ${k.simulatedShiftCount ?? 1} observed shift(s)`],
    ['Output', 'Units per Day', (k.unitsPerDay ?? 0).toFixed(1), 'units/day', k.unitsPerDayBasisEn || (k.unitsPerDayIsExtrapolated ? 'Extrapolated from partial-day run' : 'Measured daily rate')],
    ['OEE', 'Line OEE', (k.oeePct ?? 0).toFixed(1), '%', 'Availability x Performance x Quality'],
    ['OEE', 'Availability (A)', (k.availabilityPct ?? 0).toFixed(1), '%', 'OEE availability, time-based (Operating Time / Scheduled Production Time)'],
    ['OEE', 'Performance (P)', (k.performancePct ?? 0).toFixed(1), '%', k.performanceAnomaly ? 'ANOMALY >100.05%' : 'Bottleneck Ideal Work / Operating Time'],
    ['OEE', 'Quality (Q)', (k.qualityPct ?? 0).toFixed(1), '%', 'Good Units / Total Processed'],
    ['Efficiency', 'Line Balance (Static)', k.lineEfficiencyPct.toFixed(1), '%', 'Static route balance property, NOT a run result'],
    ['Flow', 'Average Lead Time', k.avgLeadTimeSec.toFixed(1), 'sec', `Proc ${k.avgProcessingTimeSec.toFixed(1)}s + Wait ${k.avgWaitingTimeSec.toFixed(1)}s`],
    ['Flow', 'Average WIP', k.avgWip.toFixed(2), 'units', k.littleLawAudit ? `Calendar window: lambda_cal*LT=${k.littleLawAudit.impliedWipFromGoodRate.toFixed(2)}; ${k.littleLawAudit.unfinishedUnitsAtEnd ?? k.currentWip} units at end (${k.littleLawAudit.unfinishedWipSharePct.toFixed(1)}% of WIP time)` : 'Time-averaged WIP'],
    ['Flow', 'Bottleneck Stage', k.bottleneckStageName || 'None', '-', k.bottleneckStageName ? 'Most-loaded stage ranking' : (k.bottleneckReasonEn || 'No units produced')],
    ['Utilization', 'Worker Utilization', k.workerUtilizationPct.toFixed(1), '%', 'Scheduled window'],
    ['Utilization', 'Machine Utilization', k.machineUtilizationPct.toFixed(1), '%', 'Scheduled window'],
    econ.isDefaultEconomics
      ? ['Economics', 'Annual Net Profit', 'Not Configured', '-', 'No project economics configured — enter cost/price parameters in Decision Lab']
      : ['Economics', 'Annual Net Profit', econ.annualNetProfit.toFixed(2), econ.config.currency, 'Project-configured economics'],
  ];

  if ((k.reworkCapHits ?? 0) > 0) {
    rows.push([
      'Quality',
      'Rework Pass Cap Hits',
      k.reworkCapHits ?? 0,
      'units',
      `Stopped at configured maxReworkPasses=${k.maxReworkPasses ?? 2} per unit`,
    ]);
  }

  if (ss) {
    rows.push(
      ['SteadyState', 'Warm-Up Excluded', ss.warmupSec, 'sec', `Observation window ${ss.observationWindowSec}s`],
      ['SteadyState', 'Steady-State Good Units', ss.goodUnits, 'units', 'Post warm-up'],
      ['SteadyState', 'Steady-State Throughput', ss.hourlyOutput.toFixed(1), 'u/hr', 'Post warm-up'],
      ['SteadyState', 'Steady-State OEE', ss.oeePct.toFixed(1), '%', `A=${ss.availabilityPct.toFixed(1)}% P=${ss.performancePct.toFixed(1)}% Q=${ss.qualityPct.toFixed(1)}%`]
    );
  }

  if (rep) {
    rows.push(
      ['Replicated', 'Replications (N)', rep.replications, 'runs', `Base seed ${rep.baseSeed}`],
      ['Replicated', 'Good Units Mean', rep.goodUnitsMean.toFixed(1), 'units', `95% CI +/- ${rep.goodUnitsCi95HalfWidth.toFixed(2)}`],
      ['Replicated', 'Good Units 95% CI Half-Width', rep.goodUnitsCi95HalfWidth.toFixed(2), 'units', `P10=${rep.goodUnitsP10.toFixed(1)} P50=${rep.goodUnitsP50.toFixed(1)} P90=${rep.goodUnitsP90.toFixed(1)}`],
      ['Replicated', 'OEE Mean', rep.oeeMean.toFixed(1), '%', `95% CI +/- ${rep.oeeCi95HalfWidth.toFixed(2)}%`]
    );
  } else if (result.replicatedSummarySkippedReason) {
    rows.push([
      'Replicated',
      'Replications (N)',
      1,
      'run',
      result.replicatedSummarySkippedReason,
    ]);
  }

  rows.push(
    ['Provenance', 'Project Name', project.name, '-', project.factoryName],
    ['Provenance', 'App Version', prov.appVersion, '-', prov.generatedAt],
    ['Provenance', 'Random Seed', prov.seed, '-', `Replications N=${prov.replications}`],
    ['Provenance', 'Operator', prov.operatorName, '-', 'Recorded engineer'],
    ['Provenance', 'Source Drawing', prov.sourceFileName || 'None', '-', `SHA-256: ${prov.sourceFileHash || 'N/A'}`],
    ['Provenance', 'Accepted CAD Drops', prov.acceptedDropCount ?? 0, 'items', `Total dropped: ${prov.droppedItemCount ?? 0}`],
    ['Notice', 'Beta Limits', betaLimitsText(isAr), '-', 'Experimental build disclosure']
  );

  return '\uFEFF' + [header, ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
}

/**
 * Package 7 (Item 21): Builds a Stage Performance Table CSV (one row per stage, exact precision matching screen & PDF)
 * with provenance metadata and UTF-8 BOM for Microsoft Excel.
 */
export function buildStageTableCsv(
  project: ProjectData,
  result: SimulationResult,
  isAr = false
): string {
  const prov = result.provenanceRecord ?? buildRunProvenanceMetadata(project, result);
  const header = isAr
    ? 'المرحلة,الداخل,المكتمل,الهالك,زمن_الدورة_ث,زمن_الانتظار_ث,أقصى_طابور,استغلال%,حجب%,نقص_تغذية%,خمول%,تجهيز%,أعطال%,التوفر%,الأداء%,الجودة%,OEE%,اختناق'
    : 'Stage,Entered,Done,Scrap,AvgCycleSec,AvgWaitSec,MaxQueue,UtilPct,BlockedPct,StarvedPct,IdlePct,SetupPct,DownPct,AvailabilityPct,PerformancePct,QualityPct,OeePct,IsBottleneck';

  const stageRows = result.stageAnalytics.map((sa) =>
    [
      sa.stageName,
      sa.enteredCount,
      sa.completedCount,
      sa.scrapCount,
      sa.avgCycleTimeSec.toFixed(1),
      sa.avgWaitTimeSec.toFixed(1),
      sa.maxQueueLength,
      sa.utilizationPct.toFixed(1),
      sa.blockedPct.toFixed(1),
      sa.starvedPct.toFixed(1),
      (sa.idlePct ?? 0).toFixed(1),
      (sa.setupPct ?? 0).toFixed(1),
      sa.downPct.toFixed(1),
      (sa.availabilityPct ?? 0).toFixed(1),
      (sa.performancePct ?? 0).toFixed(1),
      (sa.qualityPct ?? 0).toFixed(1),
      (sa.oeePct ?? 0).toFixed(1),
      sa.isBottleneck ? 'YES' : 'NO',
    ]
      .map(csvCell)
      .join(',')
  );

  const footer = [
    csvCell(`PROVENANCE: App v${prov.appVersion} | Seed=${prov.seed} | N=${prov.replications} | Operator=${prov.operatorName} | Source=${prov.sourceFileName || 'Manual'} (${prov.sourceFileHash || 'N/A'})`),
    csvCell(`NOTICE: ${betaLimitsText(isAr)}`),
  ];

  return '\uFEFF' + [header, ...stageRows, ...footer].join('\n');
}

export function exportKpiCsv(project: ProjectData, result: SimulationResult, isAr: boolean): void {
  const csv = buildKpiCsv(project, result, isAr);
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `${sanitizeFilename(project.name)}_kpis.csv`
  );
}

export function exportStageTableCsv(project: ProjectData, result: SimulationResult, isAr: boolean): void {
  const csv = buildStageTableCsv(project, result, isAr);
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `${sanitizeFilename(project.name)}_stage_table.csv`
  );
}

