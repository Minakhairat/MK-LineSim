import { BETA_LIMITS_AR, BETA_LIMITS_EN } from './betaLimits';
import { ViewportMode } from '../types/project';
import {
  RECOMMENDED_VIDEO_BITRATE_MBPS,
  VIDEO_RESOLUTION_BASE,
  type VideoCaptureTelemetry,
  type VideoResolutionId,
  computeFrameIntervalStats,
  pickBestVideoMimeType,
  resolveVideoBitrateBps,
} from '../three/cinemaRecorder';

function saveDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(' ');
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? cur + ' ' + w : w;
    if (cur && ctx.measureText(next).width > maxW) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/** Returns a PNG data URL with the experimental-version statement (EN and AR) in a strip BELOW the image.
 * The original pixels are copied 1:1 (no crop, no scale, no overlay). */
export function addLimitsCaptionToPng(img: CanvasImageSource & { width: number; height: number }): string {
  const w = img.width;
  const h = img.height;
  const fontPx = Math.max(14, Math.round(w / 75));
  const pad = Math.round(fontPx * 0.8);
  const lineH = Math.round(fontPx * 1.45);
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = `${fontPx}px sans-serif`;
  const maxW = w - pad * 2;
  const en = wrapLines(measure, BETA_LIMITS_EN, maxW);
  const ar = wrapLines(measure, BETA_LIMITS_AR, maxW);
  const stripH = pad * 3 + (en.length + ar.length) * lineH;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h + stripH;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  ctx.fillStyle = '#fff7e0';
  ctx.fillRect(0, h, w, stripH);
  ctx.fillStyle = '#7a4a00';
  ctx.font = `${fontPx}px sans-serif`;
  ctx.textBaseline = 'top';
  let y = h + pad;
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  for (const l of en) { ctx.fillText(l, pad, y); y += lineH; }
  y += pad;
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  for (const l of ar) { ctx.fillText(l, w - pad, y); y += lineH; }
  return c.toDataURL('image/png');
}

export const PNG_STAMP_FAILED_EN =
  'PNG was NOT saved: the experimental-version statement could not be added to the image. Please try again.';
export const PNG_STAMP_FAILED_AR =
  'لم يتم حفظ صورة PNG: تعذرت إضافة بيان النسخة التجريبية إلى الصورة. حاول مرة أخرى.';

export interface PngStampDeps {
  loadImage: (dataUrl: string) => Promise<CanvasImageSource & { width: number; height: number }>;
  stamp: (img: CanvasImageSource & { width: number; height: number }) => string;
  save: (dataUrl: string, filename: string) => void;
  fail: (message: string) => void;
}

/** A PNG is saved only with the statement on it. If stamping fails, nothing is saved and the user is told. */
export async function downloadStampedPng(dataUrl: string, filename: string, deps: PngStampDeps): Promise<boolean> {
  try {
    const img = await deps.loadImage(dataUrl);
    deps.save(deps.stamp(img), filename);
    return true;
  } catch {
    deps.fail(PNG_STAMP_FAILED_EN + '\n' + PNG_STAMP_FAILED_AR);
    return false;
  }
}

const browserPngDeps: PngStampDeps = {
  loadImage: (dataUrl) =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('decode'));
      img.src = dataUrl;
    }),
  stamp: addLimitsCaptionToPng,
  save: saveDataUrl,
  fail: (m) => window.alert(m),
};

export function downloadDataUrl(dataUrl: string, filename: string): void {
  if (!/^data:image\/png/i.test(dataUrl)) {
    saveDataUrl(dataUrl, filename);
    return;
  }
  void downloadStampedPng(dataUrl, filename, browserPngDeps);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function sanitizeFilename(name: string): string {
  return (name || 'mk_linesim')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_');
}

function get3DCanvas(): HTMLCanvasElement | null {
  return document.querySelector<HTMLCanvasElement>('canvas[data-linesim-3d="true"]');
}

function get2DSvg(): SVGSVGElement | null {
  return document.querySelector<SVGSVGElement>('svg[data-linesim-2d="true"]');
}

export async function rasterize2DSvgCanvas(isDark = false): Promise<HTMLCanvasElement | null> {
  const svgEl = get2DSvg();
  if (!svgEl) return null;

  const rect = svgEl.getBoundingClientRect();
  const w = Math.max(640, Math.round(rect.width * 2));
  const h = Math.max(400, Math.round(rect.height * 2));

  const cloned = svgEl.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloned.setAttribute('width', String(Math.max(320, Math.round(rect.width))));
  cloned.setAttribute('height', String(Math.max(200, Math.round(rect.height))));
  cloned.setAttribute(
    'viewBox',
    `0 0 ${Math.max(320, Math.round(rect.width))} ${Math.max(200, Math.round(rect.height))}`
  );

  // Inject solid backdrop matching theme so transparent PNG backgrounds don't turn black
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', isDark ? '#171717' : '#f5f5f5');
  cloned.insertBefore(bg, cloned.firstChild);

  const xml = new XMLSerializer().serializeToString(cloned);
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = isDark ? '#171717' : '#f5f5f5';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  if (srcW <= 0 || srcH <= 0) return;
  const scale = Math.min(dw / srcW, dh / srcH);
  const rw = srcW * scale;
  const rh = srcH * scale;
  const rx = dx + (dw - rw) / 2;
  const ry = dy + (dh - rh) / 2;
  ctx.drawImage(source, rx, ry, rw, rh);
}

export async function captureViewportPng(
  viewportMode: ViewportMode,
  capture3DPng: (() => string | null) | null,
  isDark = false
): Promise<{ dataUrl: string; suffix: string } | null> {
  if (viewportMode === '3d' || viewportMode === 'simulation') {
    const rawUrl = capture3DPng?.() || get3DCanvas()?.toDataURL('image/png') || null;
    if (!rawUrl) return null;
    return { dataUrl: rawUrl, suffix: viewportMode === 'simulation' ? 'sim_3d' : 'view_3d' };
  }

  if (viewportMode === '2d') {
    const c2d = await rasterize2DSvgCanvas(isDark);
    if (!c2d) return null;
    return { dataUrl: c2d.toDataURL('image/png'), suffix: 'layout_2d' };
  }

  if (viewportMode === 'split') {
    const c2d = await rasterize2DSvgCanvas(isDark);
    const c3dUrl = capture3DPng?.() || get3DCanvas()?.toDataURL('image/png') || null;
    let img3d: HTMLImageElement | null = null;
    if (c3dUrl) {
      img3d = await new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = c3dUrl;
      });
    }
    if (!c2d && !img3d) return null;

    const out = document.createElement('canvas');
    out.width = 1920;
    out.height = 960;
    const ctx = out.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = isDark ? '#0b0f17' : '#e2e8f0';
    ctx.fillRect(0, 0, out.width, out.height);

    if (c2d) {
      drawCoverImage(ctx, c2d, c2d.width, c2d.height, 0, 0, 956, 960);
    }
    if (img3d) {
      drawCoverImage(ctx, img3d, img3d.width, img3d.height, 964, 0, 956, 960);
    }
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(958, 0, 4, 960);
    return { dataUrl: out.toDataURL('image/png'), suffix: 'split_2d_3d' };
  }

  // Fallback for flowchart or any DOM workspace canvas
  const fcSvg = document.querySelector<SVGSVGElement>('svg[data-linesim-flowchart="true"]');
  if (fcSvg) {
    const rect = fcSvg.getBoundingClientRect();
    const out = document.createElement('canvas');
    out.width = Math.max(960, Math.round(rect.width));
    out.height = Math.max(540, Math.round(rect.height));
    const ctx = out.getContext('2d');
    if (ctx) {
      ctx.fillStyle = isDark ? '#0f172a' : '#f8fafc';
      ctx.fillRect(0, 0, out.width, out.height);
      const xml = new XMLSerializer().serializeToString(fcSvg);
      const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = reject;
          i.src = url;
        });
        ctx.drawImage(img, 0, 0, out.width, out.height);
      } catch {
        // ignore
      } finally {
        URL.revokeObjectURL(url);
      }
      return { dataUrl: out.toDataURL('image/png'), suffix: 'flowchart' };
    }
  }

  return null;
}

export interface ViewportVideoRecorderOptions {
  resolution?: VideoResolutionId;
  width?: number;
  height?: number;
  fps?: number;
  bitrateMbps?: number;
  includeWatermark?: boolean;
}

type CanvasVideoTrackWithRequestFrame = MediaStreamTrack & {
  requestFrame?: () => void;
};

export class ViewportVideoRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: BlobPart[] = [];
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private frameTimer = 0;
  private svgRefreshTimer = 0;
  private last2DCanvas: HTMLCanvasElement | null = null;
  private isDark: boolean;
  private getMode: () => ViewportMode;
  private active = false;
  private refreshing2D = false;
  private targetFps: number;
  private bitrateBps: number;
  private includeWatermark: boolean;
  private videoTrack: CanvasVideoTrackWithRequestFrame | null = null;
  private framesDrawn = 0;
  private startTimeMs = 0;
  private frameTimestampsMs: number[] = [];
  private firstFrameResolve: (() => void) | null = null;
  private firstFramePromise: Promise<void> = Promise.resolve();

  constructor(
    getMode: () => ViewportMode,
    isDark = false,
    options?: ViewportVideoRecorderOptions
  ) {
    this.getMode = getMode;
    this.isDark = isDark;

    const resId: VideoResolutionId = options?.resolution ?? 'fhd_1080p';
    const base = VIDEO_RESOLUTION_BASE[resId] ?? VIDEO_RESOLUTION_BASE.fhd_1080p;
    const rawW = options?.width ?? base.width;
    const rawH = options?.height ?? base.height;
    const evenW = Math.max(640, rawW - (rawW % 2));
    const evenH = Math.max(360, rawH - (rawH % 2));

    this.targetFps = Math.max(15, Math.min(60, Math.round(options?.fps ?? 30)));
    this.bitrateBps = resolveVideoBitrateBps(
      resId,
      options?.bitrateMbps ?? RECOMMENDED_VIDEO_BITRATE_MBPS[resId]
    );
    this.includeWatermark = Boolean(options?.includeWatermark ?? false);

    this.canvas = document.createElement('canvas');
    this.canvas.width = evenW;
    this.canvas.height = evenH;
    const context = this.canvas.getContext('2d', { alpha: false });
    if (!context) {
      throw new Error('Canvas 2D context unavailable for video capture');
    }
    this.ctx = context;
  }

  public getCaptureStats(): VideoCaptureTelemetry {
    const elapsedSec = this.startTimeMs > 0 ? Math.max(0.001, (performance.now() - this.startTimeMs) / 1000) : 0;
    const { meanIntervalMs, intervalVariancePct } = computeFrameIntervalStats(this.frameTimestampsMs);
    return {
      width: this.canvas.width,
      height: this.canvas.height,
      targetFps: this.targetFps,
      bitrateBps: this.bitrateBps,
      framesDrawn: this.framesDrawn,
      durationSec: Number(elapsedSec.toFixed(3)),
      effectiveFps: elapsedSec > 0 ? Number((this.framesDrawn / elapsedSec).toFixed(2)) : 0,
      meanIntervalMs,
      intervalVariancePct,
    };
  }

  private drawSingleFrame(): void {
    const { width: W, height: H } = this.canvas;
    const mode = this.getMode();
    const c3d = get3DCanvas();

    this.ctx.fillStyle = this.isDark ? '#0b0f17' : '#e2e8f0';
    this.ctx.fillRect(0, 0, W, H);

    if (mode === 'split') {
      if (this.last2DCanvas) {
        drawCoverImage(this.ctx, this.last2DCanvas, this.last2DCanvas.width, this.last2DCanvas.height, 0, 0, W / 2 - 2, H);
      }
      if (c3d) {
        drawCoverImage(this.ctx, c3d, c3d.width, c3d.height, W / 2 + 2, 0, W / 2 - 2, H);
      }
      this.ctx.fillStyle = '#dc2626';
      this.ctx.fillRect(W / 2 - 2, 0, 4, H);
    } else if (mode === '2d') {
      if (this.last2DCanvas) {
        drawCoverImage(this.ctx, this.last2DCanvas, this.last2DCanvas.width, this.last2DCanvas.height, 0, 0, W, H);
      }
    } else if (c3d) {
      drawCoverImage(this.ctx, c3d, c3d.width, c3d.height, 0, 0, W, H);
    }

    if (this.includeWatermark) {
      this.ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      this.ctx.fillRect(14, H - 38, 250, 24);
      this.ctx.fillStyle = '#ffffff';
      this.ctx.font = 'bold 12px sans-serif';
      this.ctx.fillText('MK Tech · MK LineSim Live Capture', 24, H - 22);
    }

    // Explicitly push frame to captureStream(0) video track so capture cadence never stalls with rAF
    if (this.videoTrack && typeof this.videoTrack.requestFrame === 'function') {
      this.videoTrack.requestFrame();
    }

    this.framesDrawn++;
    this.frameTimestampsMs.push(performance.now());
    if (this.firstFrameResolve) {
      const resolve = this.firstFrameResolve;
      this.firstFrameResolve = null;
      resolve();
    }
  }

  public start(): void {
    if (this.active) return;
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('MediaRecorder is not supported in this browser.');
    }

    this.chunks = [];
    this.framesDrawn = 0;
    this.frameTimestampsMs = [];
    this.active = true;
    this.startTimeMs = performance.now();
    this.firstFramePromise = new Promise<void>((resolve) => {
      this.firstFrameResolve = resolve;
    });

    const refresh2D = async () => {
      if (!this.active || this.refreshing2D) return;
      const m = this.getMode();
      if (m === '2d' || m === 'split') {
        this.refreshing2D = true;
        try {
          const snap = await rasterize2DSvgCanvas(this.isDark);
          if (snap) this.last2DCanvas = snap;
        } finally {
          this.refreshing2D = false;
        }
      }
    };

    void refresh2D();
    this.svgRefreshTimer = window.setInterval(() => {
      void refresh2D();
    }, 180);

    // Prefer manual frame push via captureStream(0) + track.requestFrame() so frames are driven by fixed timer
    let stream = this.canvas.captureStream(0);
    const track = (stream.getVideoTracks()[0] as CanvasVideoTrackWithRequestFrame | undefined) ?? null;
    if (!track || typeof track.requestFrame !== 'function') {
      stream.getTracks().forEach((tr) => tr.stop());
      stream = this.canvas.captureStream(this.targetFps);
      this.videoTrack = null;
    } else {
      this.videoTrack = track;
    }

    const { mimeType } = pickBestVideoMimeType();
    try {
      this.mediaRecorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: this.bitrateBps,
      });
    } catch {
      this.mediaRecorder = new MediaRecorder(stream);
    }

    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };
    this.mediaRecorder.start(250);

    // Push frame #0 immediately so encoder has a real keyframe before any stop call
    this.drawSingleFrame();

    // Fixed-cadence drift-compensated scheduler decoupled from requestAnimationFrame
    const periodMs = 1000 / this.targetFps;
    let nextDueMs = performance.now() + periodMs;
    const scheduleNext = () => {
      if (!this.active) return;
      const now = performance.now();
      const delay = Math.max(0, nextDueMs - now);
      this.frameTimer = window.setTimeout(() => {
        if (!this.active) return;
        this.drawSingleFrame();
        const after = performance.now();
        nextDueMs += periodMs;
        if (nextDueMs < after - periodMs * 2) {
          nextDueMs = after + periodMs;
        }
        scheduleNext();
      }, delay);
    };
    scheduleNext();
  }

  public async stop(): Promise<Blob | null> {
    const recorder = this.mediaRecorder;
    if (!recorder || recorder.state === 'inactive') {
      this.active = false;
      window.clearTimeout(this.frameTimer);
      window.clearInterval(this.svgRefreshTimer);
      return null;
    }

    // Wait for at least one real frame to be drawn before stopping MediaRecorder
    if (this.framesDrawn === 0) {
      this.drawSingleFrame();
      await Promise.race([
        this.firstFramePromise,
        new Promise<void>((r) => window.setTimeout(r, 120)),
      ]);
    }

    this.active = false;
    window.clearTimeout(this.frameTimer);
    window.clearInterval(this.svgRefreshTimer);

    return new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: recorder.mimeType || 'video/webm' });
        this.chunks = [];
        this.mediaRecorder = null;
        this.videoTrack = null;
        recorder.stream.getTracks().forEach((tr) => tr.stop());
        resolve(blob);
      };
      try {
        if (typeof recorder.requestData === 'function' && recorder.state === 'recording') {
          recorder.requestData();
        }
      } catch {
        // ignore if unsupported
      }
      recorder.stop();
    });
  }
}
