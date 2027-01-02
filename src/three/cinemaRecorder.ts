import type { LayoutObject, ProjectData } from '../types/project';
import type { CaptureLightingMode } from './factoryRenderStudio';

export type PhotoResolutionId = 'hd_1080p' | 'qhd_2k' | 'uhd_4k';
export type PhotoAspectRatioId = 'viewport' | '16:9' | '21:9' | '4:3' | '1:1';
export type PhotoFormatId = 'png' | 'jpeg';

export type VideoResolutionId = 'hd_720p' | 'fhd_1080p' | 'qhd_2k' | 'uhd_4k';
export type VideoFpsOption = 30 | 60;
export type VideoDirectorShotId =
  | 'manual'
  | 'orbit_drone'
  | 'line_dolly'
  | 'interior_walkthrough'
  | 'hero_reveal';

export interface PhotoExportOptions {
  resolution: PhotoResolutionId;
  aspectRatio: PhotoAspectRatioId;
  format: PhotoFormatId;
  lightingMode: CaptureLightingMode;
  cinemaLetterbox: boolean;
  includeWatermark: boolean;
  hideGridAndZones: boolean;
}

export interface VideoExportOptions {
  directorShot: VideoDirectorShotId;
  resolution: VideoResolutionId;
  fps: VideoFpsOption;
  durationSec: number;
  bitrateMbps: number;
  lightingMode: CaptureLightingMode;
  cinemaLetterbox: boolean;
  includeWatermark: boolean;
  autoRunSimulation: boolean;
  hideGridAndZones: boolean;
}

export const DEFAULT_PHOTO_OPTIONS: PhotoExportOptions = {
  resolution: 'qhd_2k',
  aspectRatio: '16:9',
  format: 'png',
  lightingMode: 'clean_studio',
  cinemaLetterbox: false,
  includeWatermark: false,
  hideGridAndZones: true,
};

export const DEFAULT_VIDEO_OPTIONS: VideoExportOptions = {
  directorShot: 'orbit_drone',
  resolution: 'fhd_1080p',
  fps: 30,
  durationSec: 10,
  bitrateMbps: 30,
  lightingMode: 'clean_studio',
  cinemaLetterbox: false,
  includeWatermark: false,
  autoRunSimulation: true,
  hideGridAndZones: true,
};

export const PHOTO_RESOLUTION_BASE: Record<PhotoResolutionId, { width: number; height: number; label: string }> = {
  hd_1080p: { width: 1920, height: 1080, label: 'Full HD 1080p (1920×1080)' },
  qhd_2k: { width: 2560, height: 1440, label: 'QHD 2K (2560×1440)' },
  uhd_4k: { width: 3840, height: 2160, label: 'Ultra HD 4K (3840×2160)' },
};

export const VIDEO_RESOLUTION_BASE: Record<VideoResolutionId, { width: number; height: number; label: string }> = {
  hd_720p: { width: 1280, height: 720, label: 'HD 720p (1280×720)' },
  fhd_1080p: { width: 1920, height: 1080, label: 'Full HD 1080p (1920×1080)' },
  qhd_2k: { width: 2560, height: 1440, label: 'QHD 2K (2560×1440)' },
  uhd_4k: { width: 3840, height: 2160, label: 'Ultra HD 4K (3840×2160)' },
};

/** Recommended high-bitrate defaults per resolution (1080p30 floor: 30 Mbps; 4K30 target: 60–80 Mbps). */
export const RECOMMENDED_VIDEO_BITRATE_MBPS: Record<VideoResolutionId, number> = {
  hd_720p: 18,
  fhd_1080p: 30,
  qhd_2k: 48,
  uhd_4k: 70,
};

/**
 * Resolves target `videoBitsPerSecond`, enforcing broadcast-grade bitrate floors
 * (30 Mbps floor at 1080p, 60–80 Mbps target at 4K) while capping safely at 80 Mbps.
 */
export function resolveVideoBitrateBps(
  resolution: VideoResolutionId,
  requestedMbps?: number
): number {
  const rec = RECOMMENDED_VIDEO_BITRATE_MBPS[resolution] ?? 30;
  const floorMbps = resolution === 'uhd_4k' ? 60 : resolution === 'qhd_2k' ? 40 : resolution === 'fhd_1080p' ? 30 : 12;
  const chosen = Number.isFinite(requestedMbps) ? (requestedMbps as number) : rec;
  const clamped = Math.max(floorMbps, Math.min(80, chosen));
  return Math.round(clamped * 1_000_000);
}

/**
 * Defines every video take strictly by exact frame count (`round(durationSec * fps)`),
 * never by wall-clock elapsed time. E.g. 10 s at 30 fps is always exactly 300 frames.
 */
export function computeTargetFrameCount(durationSec: number, fps: number): number {
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 10;
  const safeFps = Math.max(1, Math.round(Number.isFinite(fps) && fps > 0 ? fps : 30));
  return Math.max(1, Math.round(safeDuration * safeFps));
}

export interface VideoCaptureTelemetry {
  width: number;
  height: number;
  targetFps: number;
  bitrateBps: number;
  framesDrawn: number;
  durationSec: number;
  effectiveFps: number;
  meanIntervalMs: number;
  intervalVariancePct: number;
  encoderBackend?: 'webcodecs_mp4' | 'webcodecs_webm' | 'mediarecorder';
  codec?: string;
  actualBitrateMbps?: number;
  fileSizeBytes?: number;
  wallElapsedSec?: number;
  lightingMode?: CaptureLightingMode;
}

/**
 * Computes frame-timing stability statistics (coefficient of variation % of inter-frame intervals)
 * for captured video verification.
 */
export function computeFrameIntervalStats(
  frameTimestampsMs: readonly number[]
): { meanIntervalMs: number; intervalVariancePct: number } {
  if (frameTimestampsMs.length < 2) {
    return { meanIntervalMs: 0, intervalVariancePct: 0 };
  }
  const diffs: number[] = [];
  for (let i = 1; i < frameTimestampsMs.length; i++) {
    const dt = frameTimestampsMs[i] - frameTimestampsMs[i - 1];
    if (dt >= 0) diffs.push(dt);
  }
  if (diffs.length === 0) return { meanIntervalMs: 0, intervalVariancePct: 0 };
  const mean = diffs.reduce((s, d) => s + d, 0) / diffs.length;
  if (mean <= 1e-6) return { meanIntervalMs: 0, intervalVariancePct: 0 };
  const variance = diffs.reduce((s, d) => s + (d - mean) * (d - mean), 0) / diffs.length;
  const stdDev = Math.sqrt(variance);
  return {
    meanIntervalMs: Number(mean.toFixed(2)),
    intervalVariancePct: Number(((stdDev / mean) * 100).toFixed(2)),
  };
}

/**
 * Computes exact even-pixel output dimensions honoring target resolution, aspect ratio,
 * and safe GPU texture size caps.
 */
export function resolvePhotoDimensions(
  resolution: PhotoResolutionId,
  aspectRatio: PhotoAspectRatioId,
  viewportW: number,
  viewportH: number,
  maxGpuDim = 4096
): { width: number; height: number } {
  const base = PHOTO_RESOLUTION_BASE[resolution] || PHOTO_RESOLUTION_BASE.qhd_2k;
  const maxDim = Math.max(512, Math.min(4096, maxGpuDim));
  let targetW = base.width;
  let targetH = base.height;

  const ratioMap: Record<Exclude<PhotoAspectRatioId, 'viewport'>, number> = {
    '16:9': 16 / 9,
    '21:9': 21 / 9,
    '4:3': 4 / 3,
    '1:1': 1,
  };

  if (aspectRatio === 'viewport') {
    const vpRatio = Math.max(0.4, Math.min(3.0, (viewportW || 16) / Math.max(1, viewportH || 9)));
    targetH = Math.round(targetW / vpRatio);
  } else {
    const ratio = ratioMap[aspectRatio];
    targetH = Math.round(targetW / ratio);
  }

  // Clamp cleanly within maxDim while preserving aspect ratio
  if (targetW > maxDim || targetH > maxDim) {
    const scale = Math.min(maxDim / targetW, maxDim / targetH);
    targetW = Math.round(targetW * scale);
    targetH = Math.round(targetH * scale);
  }

  // Even dimensions keep video encoders & crisp image pipelines happy
  return {
    width: Math.max(320, targetW - (targetW % 2)),
    height: Math.max(240, targetH - (targetH % 2)),
  };
}

export interface DirectorCameraPose {
  position: { x: number; y: number; z: number };
  lookAt: { x: number; y: number; z: number };
}

function smoothstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * Evaluates a smooth, collision-aware cinematic camera pose at normalized progress `t` in [0, 1]
 * for automated factory showcase videos (Drone Orbit, Line Dolly, Interior Walkthrough, Hero Reveal).
 */
export function evaluateDirectorCameraPose(
  shot: Exclude<VideoDirectorShotId, 'manual'>,
  progressRaw: number,
  factory: { lengthM: number; widthM: number; heightM: number },
  objects: readonly LayoutObject[]
): DirectorCameraPose {
  const t = Math.max(0, Math.min(1, progressRaw));
  const eased = smoothstep(t);
  const L = Math.max(8, factory.lengthM);
  const W = Math.max(8, factory.widthM);
  const H = Math.max(4, factory.heightM);
  const cx = L * 0.5;
  const cz = W * 0.5;
  const span = Math.max(L, W);

  // Locate primary production line / equipment bounds for intelligent framing
  const equip = objects.filter(
    (o) => o.rendering.visible && (o.kind === 'machine' || o.kind === 'workstation' || o.kind === 'conveyor')
  );
  let minX = L * 0.14;
  let maxX = L * 0.86;
  let meanZ = cz;
  if (equip.length > 0) {
    minX = Math.min(...equip.map((o) => o.geometry.position.x));
    maxX = Math.max(...equip.map((o) => o.geometry.position.x));
    meanZ = equip.reduce((s, o) => s + o.geometry.position.z, 0) / equip.length;
    if (maxX - minX < 4) {
      minX = Math.max(1.5, cx - L * 0.32);
      maxX = Math.min(L - 1.5, cx + L * 0.32);
    }
  }

  if (shot === 'orbit_drone') {
    const angle = -Math.PI * 0.35 + t * Math.PI * 2;
    const radius = Math.max(16, span * 0.72);
    const height = Math.max(9, H * 1.45 + Math.sin(t * Math.PI * 2) * (H * 0.35));
    return {
      position: {
        x: cx + Math.cos(angle) * radius,
        y: height,
        z: cz + Math.sin(angle) * radius,
      },
      lookAt: { x: cx, y: Math.min(2.2, H * 0.25), z: cz },
    };
  }

  if (shot === 'line_dolly') {
    const startX = Math.max(1.5, minX - 2.5);
    const endX = Math.min(L - 1.5, maxX + 2.5);
    const x = startX + (endX - startX) * eased;
    // Offset cleanly onto the wider aisle side of the production line
    const sideOffset = meanZ > W * 0.52 ? -Math.min(4.8, W * 0.22) : Math.min(4.8, W * 0.22);
    const z = Math.max(1.4, Math.min(W - 1.4, meanZ + sideOffset));
    const camY = Math.min(H - 1.2, 2.35 + Math.sin(eased * Math.PI) * 0.45);
    const lookAheadX = Math.min(L - 1, x + Math.max(4, (endX - startX) * 0.22));
    return {
      position: { x, y: camY, z },
      lookAt: { x: lookAheadX, y: 1.15, z: meanZ },
    };
  }

  if (shot === 'interior_walkthrough') {
    const aisleZ = meanZ > W * 0.5 ? Math.max(1.8, meanZ - 3.6) : Math.min(W - 1.8, meanZ + 3.6);
    const startX = Math.max(2.0, minX - 1.5);
    const endX = Math.min(L - 2.0, maxX + 1.5);
    const x = startX + (endX - startX) * eased;
    // Subtle natural walking camera sway
    const swayY = 1.68 + Math.sin(t * Math.PI * 16) * 0.025;
    const lookAngleSweep = Math.sin(t * Math.PI * 2) * 1.4;
    return {
      position: { x, y: swayY, z: aisleZ },
      lookAt: {
        x: Math.min(L - 0.5, x + 5.5),
        y: 1.42,
        z: meanZ + lookAngleSweep,
      },
    };
  }

  // 'hero_reveal': Dramatic crane pull-back from intimate line floor up to grand architectural hero shot
  const startPos = {
    x: Math.max(2, minX - 2),
    y: Math.min(H - 1.4, 2.1),
    z: Math.min(W - 1.8, meanZ + Math.min(4.2, W * 0.22)),
  };
  const endPos = {
    x: cx + span * 0.45,
    y: Math.max(14, span * 0.52),
    z: W + span * 0.42,
  };
  return {
    position: {
      x: startPos.x + (endPos.x - startPos.x) * eased,
      y: startPos.y + (endPos.y - startPos.y) * Math.pow(eased, 0.85),
      z: startPos.z + (endPos.z - startPos.z) * eased,
    },
    lookAt: {
      x: (minX + 3) + (cx - (minX + 3)) * eased,
      y: 1.2 + (0.6 - 1.2) * eased,
      z: meanZ + (cz - meanZ) * eased,
    },
  };
}

/**
 * Selects the highest-quality video-only MediaRecorder MIME type capable of 1080p/4K at 30–80 Mbps.
 * Never requests an audio codec on video-only canvas streams, and avoids H.264 Level 3.0/3.1 caps.
 */
export function pickBestVideoMimeType(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { mimeType: 'video/webm', ext: 'webm' };
  }
  const candidates: Array<{ mimeType: string; ext: 'mp4' | 'webm' }> = [
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/mp4;codecs=avc1.640033', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    } catch {
      // keep probing
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}

export interface OverlayPlateInfo {
  projectName: string;
  hallText: string;
  kpiLine: string;
  isAr: boolean;
  cinemaLetterbox: boolean;
  includeWatermark: boolean;
}

/**
 * Composites a source WebGL canvas onto a target 2D canvas with optional Cinema 2.39:1 letterbox
 * matte bars and a crisp architectural/engineering lower-third presentation plate.
 */
export function compositeCinemaFrame(
  sourceCanvas: HTMLCanvasElement,
  targetCtx: CanvasRenderingContext2D,
  targetW: number,
  targetH: number,
  overlay: OverlayPlateInfo
): void {
  // Center-crop / cover fit from source WebGL canvas into exact output aspect ratio
  const srcW = sourceCanvas.width || targetW;
  const srcH = sourceCanvas.height || targetH;
  const srcRatio = srcW / Math.max(1, srcH);
  const dstRatio = targetW / Math.max(1, targetH);

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;
  if (srcRatio > dstRatio + 0.005) {
    sw = Math.round(srcH * dstRatio);
    sx = Math.round((srcW - sw) * 0.5);
  } else if (dstRatio > srcRatio + 0.005) {
    sh = Math.round(srcW / dstRatio);
    sy = Math.round((srcH - sh) * 0.5);
  }

  targetCtx.clearRect(0, 0, targetW, targetH);
  targetCtx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, targetW, targetH);

  const barH = overlay.cinemaLetterbox ? Math.round(targetH * 0.085) : 0;
  if (barH > 0) {
    targetCtx.fillStyle = '#05070c';
    targetCtx.fillRect(0, 0, targetW, barH);
    targetCtx.fillRect(0, targetH - barH, targetW, barH);
  }

  if (overlay.includeWatermark) {
    const padX = Math.round(targetW * 0.025);
    const baseBottom = barH > 0 ? targetH - Math.round(barH * 0.28) : targetH - Math.round(targetH * 0.032);
    const plateH = Math.max(44, Math.round(targetH * 0.068));
    const titlePx = Math.max(14, Math.round(targetH * 0.022));
    const subPx = Math.max(11, Math.round(targetH * 0.015));

    if (barH === 0) {
      // Sleek translucent glass gradient strip along bottom edge
      const grad = targetCtx.createLinearGradient(0, targetH - plateH * 1.55, 0, targetH);
      grad.addColorStop(0, 'rgba(3, 7, 18, 0)');
      grad.addColorStop(1, 'rgba(3, 7, 18, 0.78)');
      targetCtx.fillStyle = grad;
      targetCtx.fillRect(0, targetH - plateH * 1.55, targetW, plateH * 1.55);
    }

    targetCtx.save();
    targetCtx.textBaseline = 'alphabetic';

    // Left accent bar + Project title & hall metadata
    targetCtx.fillStyle = '#dc2626';
    targetCtx.fillRect(padX, baseBottom - titlePx - subPx * 0.55, Math.max(3, Math.round(targetW * 0.0025)), titlePx + subPx * 0.7);

    const textX = padX + Math.max(10, Math.round(targetW * 0.008));
    targetCtx.fillStyle = '#f8fafc';
    targetCtx.font = `700 ${titlePx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    targetCtx.fillText(overlay.projectName.slice(0, 56), textX, baseBottom - subPx * 0.95);

    targetCtx.fillStyle = '#cbd5e1';
    targetCtx.font = `500 ${subPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    targetCtx.fillText(overlay.hallText, textX, baseBottom + subPx * 0.28);

    // Right side: KPI line & Studio badge
    targetCtx.textAlign = 'right';
    targetCtx.fillStyle = '#fbbf24';
    targetCtx.font = `700 ${subPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    targetCtx.fillText('MK LineSim · Industrial Render Studio', targetW - padX, baseBottom - subPx * 0.95);

    targetCtx.fillStyle = '#e2e8f0';
    targetCtx.font = `500 ${subPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    targetCtx.fillText(overlay.kpiLine, targetW - padX, baseBottom + subPx * 0.28);
    targetCtx.restore();
  }
}

/**
 * Formats a concise engineering KPI summary string for photo/video lower-thirds.
 */
export function buildProjectOverlayMeta(project: ProjectData, isAr: boolean): Omit<OverlayPlateInfo, 'cinemaLetterbox' | 'includeWatermark'> {
  const { lengthM, widthM, heightM } = project.factory;
  const kpi = project.lastSimulationResult?.kpis;
  const hallText = isAr
    ? `${lengthM}م × ${widthM}م × ${heightM}م · ${project.stages.length} مرحلة · ${project.workers.length} عامل`
    : `${lengthM}m × ${widthM}m × ${heightM}m · ${project.stages.length} stages · ${project.workers.length} operators`;
  const kpiLine = kpi
    ? `Good: ${Math.round(kpi.goodUnits).toLocaleString()} · OEE: ${(kpi.oeePct ?? 0).toFixed(1)}% · ${kpi.throughputPerHour.toFixed(1)} u/hr`
    : isAr
    ? `${project.layoutObjects.length} عنصر صناعي ثلاثي الأبعاد`
    : `${project.layoutObjects.length} 3D Industrial Assets`;

  return {
    projectName: project.name || 'MK LineSim Factory',
    hallText,
    kpiLine,
    isAr,
  };
}

/**
 * Triggers a clean browser download for any Blob or Data URL.
 */
export function downloadMediaFile(blobOrDataUrl: Blob | string, filename: string): void {
  if (typeof document === 'undefined') return;
  const a = document.createElement('a');
  let objectUrl: string | null = null;
  if (typeof blobOrDataUrl === 'string') {
    a.href = blobOrDataUrl;
  } else {
    objectUrl = URL.createObjectURL(blobOrDataUrl);
    a.href = objectUrl;
  }
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (objectUrl) {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl!), 8000);
  }
}
