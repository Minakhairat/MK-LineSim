import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { BUILTIN_EQUIPMENT_TEMPLATES } from '../data/equipmentCatalog';
import modelsManifest from '../data/modelsManifest.json';
import type {
  Dimensions3D,
  EquipmentCategory,
  EquipmentTemplate,
  LayoutObject,
  WorkerRuntimeStatus,
} from '../types/project';

/**
 * Data-Safe Real 3D Model Registry (CC0 1.0 glTF 2.0 binary `.glb` assets).
 *
 * STRICT DATA SAFETY CONTRACT:
 * - Pure rendering layer only: NEVER mutates `ProjectData`, `LayoutObject`, `WorkerDefinition`,
 *   footprint dimensions, clearance, collision data, or persisted storage schemas.
 * - Equipment & worker GLB URLs are derived directly from `modelsManifest.json` (`public/models/manifest.json`)
 *   via `EquipmentTemplate.modelManifest.manifestPath` — never hardcoded category subfolders.
 * - Templates without a `modelFile` return `null` and render procedurally unchanged.
 * - Real-scale machines sit at their true real-world footprint and height, anchored at `y = 0.000m`,
 *   and are NEVER shrunk below real size to squeeze into an undersized slot.
 * - Every `.glb` is fetched and parsed strictly once per URL and shared across all instances.
 */

export interface GlbAssetSpec {
  /** Bare filename inside `public/models/` (kept for diagnostics and compatibility) */
  file: string;
  /** Exact deployed relative path recorded in `public/models/manifest.json` (source of truth for URL resolution) */
  manifestPath: string;
  /** Human-readable asset label for diagnostics */
  label: string;
  /** Source collection / license attribution (all CC0 1.0 Public Domain) */
  license: 'CC0-1.0';
  /** 'single' fits once at real size; 'tile_x' repeats uniformly along conveyor/rack length X */
  tilingMode: 'single' | 'tile_x';
  /** Optional extra base Y-rotation in degrees before auto-axis alignment */
  baseYawDeg?: number;
  /** Maximum length (m) for GLB tiling before falling back to procedural mesh */
  maxTileLengthM?: number;
  /** Manifest metadata from `public/models/manifest.json` */
  manifestCategory?: string;
  manifestSubcategory?: string;
  scaleStatus?: 'real' | 'needs-scale' | 'unverified';
  scaleFactor?: number | null;
  manifestMinY?: number;
}

export interface WorkerGlbSpec {
  file: string;
  /** Exact deployed relative path recorded in `public/models/manifest.json` */
  manifestPath: string;
  label: string;
  license: 'CC0-1.0';
  /** Base Y-rotation in degrees so a worker at rotationDeg=0 faces their machine (-Z instead of +Z camera) */
  baseYawDeg: number;
  idleClip?: string;
  walkClip?: string;
  workClip?: string;
}

interface ManifestFileEntry {
  id: string;
  path: string;
}

const DEPLOYED_MANIFEST_BY_ID = new Map<string, ManifestFileEntry>(
  (modelsManifest.models as ManifestFileEntry[]).map((m) => [m.id, m])
);

function manifestPathForId(id: string): string {
  const entry = DEPLOYED_MANIFEST_BY_ID.get(id);
  if (!entry) {
    throw new Error(`[MK-LineSim] Missing worker/asset manifest entry "${id}" in modelsManifest.json`);
  }
  return entry.path;
}

function specFromTemplate(tpl: EquipmentTemplate): GlbAssetSpec | null {
  if (!tpl.modelFile && !tpl.modelManifest?.manifestPath) return null;
  const manifestPath = tpl.modelManifest?.manifestPath || `models/${tpl.modelFile!.replace(/^\/+/, '').replace(/^models\//, '')}`;
  const bareFile = (tpl.modelFile || manifestPath).replace(/^\/+/, '').replace(/^models\//, '');
  const isConveyor = tpl.kind === 'conveyor';
  const isRack = tpl.category === 'storage_rack';
  return {
    file: bareFile,
    manifestPath,
    label: tpl.name,
    license: 'CC0-1.0',
    tilingMode: isConveyor || isRack ? 'tile_x' : 'single',
    maxTileLengthM: isConveyor ? 18 : isRack ? 40 : undefined,
    manifestCategory: tpl.modelManifest?.category,
    manifestSubcategory: tpl.modelManifest?.subcategory,
    scaleStatus: tpl.modelManifest?.scaleStatus,
    scaleFactor: tpl.modelManifest?.scaleFactor ?? null,
    manifestMinY: tpl.modelManifest?.minY,
  };
}

/**
 * Equipment GLB catalog derived directly from `BUILTIN_EQUIPMENT_TEMPLATES` (`equipmentCatalog.ts`)
 * so `EquipmentTemplate.modelManifest.manifestPath` / `modelFile` is the single source of truth.
 */
export const EQUIPMENT_GLB_CATALOG: Partial<Record<EquipmentCategory, GlbAssetSpec>> = (() => {
  const map: Partial<Record<EquipmentCategory, GlbAssetSpec>> = {};
  for (const tpl of BUILTIN_EQUIPMENT_TEMPLATES) {
    const spec = specFromTemplate(tpl);
    if (spec && !map[tpl.category]) {
      map[tpl.category] = spec;
    }
  }
  return map;
})();

const BUILTIN_TEMPLATE_BY_ID = new Map<string, EquipmentTemplate>(
  BUILTIN_EQUIPMENT_TEMPLATES.map((t) => [t.id, t])
);
const BUILTIN_TEMPLATE_BY_CATEGORY = new Map<EquipmentCategory, EquipmentTemplate>(
  BUILTIN_EQUIPMENT_TEMPLATES.map((t) => [t.category, t])
);

/**
 * Curated realistic PBR-textured CC0 1.0 industrial worker characters (`models/manifest.json`).
 * Each model is authored facing +Z, so `baseYawDeg: 180` rotates workers to face -Z (toward their
 * assigned machine/line rather than away toward the south camera) when `rotationDeg === 0`.
 */
export const WORKER_GLB_CATALOG: readonly WorkerGlbSpec[] = [
  {
    file: 'person-factory-worker.glb',
    manifestPath: manifestPathForId('person-factory-worker'),
    label: 'Factory Line Operator',
    license: 'CC0-1.0',
    baseYawDeg: 180,
  },
  {
    file: 'person-line-worker.glb',
    manifestPath: manifestPathForId('person-line-worker'),
    label: 'Maintenance & Line Worker',
    license: 'CC0-1.0',
    baseYawDeg: 180,
  },
  {
    file: 'person-warehouse-worker.glb',
    manifestPath: manifestPathForId('person-warehouse-worker'),
    label: 'Warehouse & Assembly Technician',
    license: 'CC0-1.0',
    baseYawDeg: 180,
  },
  {
    file: 'person-engineer-character.glb',
    manifestPath: manifestPathForId('person-engineer-character'),
    label: 'Industrial Engineer / Marshaller',
    license: 'CC0-1.0',
    baseYawDeg: 180,
  },
];

/** Complete deduplicated list of all curated `.glb` filenames expected in `public/models/`. */
export const ALL_CURATED_GLB_FILES: readonly string[] = Array.from(
  new Set([
    ...BUILTIN_EQUIPMENT_TEMPLATES.map((t) => t.modelFile).filter((f): f is string => Boolean(f)),
    ...WORKER_GLB_CATALOG.map((w) => w.file),
  ])
).sort();

/**
 * Resolves a `.glb` asset URL directly from its recorded manifest `path` (e.g.
 * `models/injection-moulding-250t.glb`) or bare filename safely across Vite dev (`/`),
 * GitHub Pages (`/MK-LineSim/`), and Node unit tests. Never prepends hardcoded category folders.
 */
export function resolveGlbModelUrl(manifestPathOrFile: string, baseUrl?: string): string {
  const clean = manifestPathOrFile.replace(/^\/+/, '');
  const envBase =
    baseUrl ??
    ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/');
  const normalizedBase = envBase.endsWith('/') ? envBase : `${envBase}/`;
  if (clean.startsWith('models/')) {
    return `${normalizedBase}${clean}`;
  }
  return `${normalizedBase}models/${clean}`;
}

/**
 * Resolves the `EquipmentTemplate` for a `LayoutObject`:
 * 1. Exact `templateId` match (custom templates first, then built-in catalog)
 * 2. Fallback to `category` match in built-in catalog (supports legacy/CAD-imported projects)
 */
export function resolveTemplateForObject(
  obj: LayoutObject,
  customTemplates?: readonly EquipmentTemplate[]
): EquipmentTemplate | undefined {
  if (customTemplates && obj.templateId) {
    const customMatch = customTemplates.find((t) => t.id === obj.templateId);
    if (customMatch) return customMatch;
  }
  if (obj.templateId) {
    const byId = BUILTIN_TEMPLATE_BY_ID.get(obj.templateId);
    if (byId) return byId;
  }
  return BUILTIN_TEMPLATE_BY_CATEGORY.get(obj.category);
}

/**
 * Returns the GLB asset spec for a `LayoutObject` from its `EquipmentTemplate.modelManifest` / `modelFile`,
 * or `null` when procedural/custom rendering must be used:
 * - Objects with a user-created Photo-to-3D `customModel` ALWAYS keep their custom model.
 * - Templates with no `modelFile` ALWAYS render procedurally unchanged.
 * - Ultra-long conveyors (`length > maxTileLengthM`, default 18m) keep crisp procedural belts.
 */
export function getGlbSpecForEquipment(
  obj: LayoutObject,
  customTemplates?: readonly EquipmentTemplate[]
): GlbAssetSpec | null {
  if (obj.customModel && (obj.customModel.parts?.length || obj.customModel.referencePhotoDataUrl)) {
    return null;
  }
  const tpl = resolveTemplateForObject(obj, customTemplates);
  if (!tpl?.modelFile && !tpl?.modelManifest?.manifestPath) return null;
  const spec = specFromTemplate(tpl);
  if (!spec) return null;
  if (spec.tilingMode === 'tile_x') {
    const maxLen = spec.maxTileLengthM ?? 18;
    if (obj.geometry.dimensions.length > maxLen) {
      return null;
    }
  }
  return spec;
}

export function getGlbSpecForWorkerIndex(index: number): WorkerGlbSpec {
  const safeIdx = Math.abs(Math.floor(index)) % WORKER_GLB_CATALOG.length;
  return WORKER_GLB_CATALOG[safeIdx];
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface UniformFloorFitResult {
  /** Uniform scale factor applied identically to X, Y, and Z (never stretched on one axis). */
  scale: number;
  /** Y-axis rotation in radians applied to align the GLB's long horizontal axis with target L×W. */
  yawRad: number;
  /** Local X offset centering the scaled & rotated model at x = 0. */
  offsetX: number;
  /** Local Y offset lifting the lowest vertex (`min_y`) to exact y = 0.000m. */
  offsetY: number;
  /** Local Z offset centering the scaled & rotated model at z = 0. */
  offsetZ: number;
  /** Fitted length along local X in meters after uniform scaling. */
  fittedLengthM: number;
  /** Fitted width along local Z in meters after uniform scaling. */
  fittedWidthM: number;
  /** Fitted height in meters after uniform scaling (used to position status beacons above roof). */
  fittedHeightM: number;
  /** Number of end-to-end tiles along X (1 for standard machines; >=1 for tiled conveyors/racks). */
  tileCount: number;
  /** Distance in meters between consecutive tile centers along local X. */
  tileStepX: number;
}

/**
 * Pure math helper computing a strictly UNIFORM scale, auto-axis horizontal alignment,
 * horizontal centering, exact `min_y` floor-lift (`y_min = 0.000m`), and optional end-to-end X tiling
 * for any GLB bounding box against target `Dimensions3D` (`length` along X, `width` along Z, `height` along Y).
 *
 * REAL-SIZE PRINCIPLE:
 * - Applies `manifestScaleFactor` first so raw geometry is in real-world meters.
 * - A machine NEVER scales DOWN below its real-world size (`fitScale >= 1.0`) just to squeeze into
 *   an undersized layout slot (e.g., an 8.70 m × 2.70 m × 3.61 m 250 t injection moulding machine
 *   inside a narrow 14 m × 1.8 m slot keeps its real 8.70 m footprint & 3.61 m height rather than
 *   shrinking to 5.8 m). If the slot is genuinely larger on both horizontal axes (e.g. a 14 m × 4.5 m
 *   heavy tonnage press), it scales uniformly up to match the larger machine class.
 * - Always anchors the lowest vertex (`min_y`) cleanly to `y = 0.000m`.
 */
export function computeUniformFloorFit(
  rawMin: Vec3Like,
  rawMax: Vec3Like,
  targetDims: Dimensions3D,
  opts?: {
    tileAlongX?: boolean;
    maxTiles?: number;
    scaleStatus?: 'real' | 'needs-scale' | 'unverified';
    manifestScaleFactor?: number | null;
    manifestMinY?: number;
  }
): UniformFloorFitResult {
  const sf =
    opts?.manifestScaleFactor && Number.isFinite(opts.manifestScaleFactor) && opts.manifestScaleFactor > 0
      ? opts.manifestScaleFactor
      : 1;

  // Apply manifest scale_factor first to get real-world normalized coordinates
  const normMinX = rawMin.x * sf;
  const normMaxX = rawMax.x * sf;
  const normMinY = (Number.isFinite(rawMin.y) ? rawMin.y : opts?.manifestMinY ?? 0) * sf;
  const normMaxY = rawMax.y * sf;
  const normMinZ = rawMin.z * sf;
  const normMaxZ = rawMax.z * sf;

  const rawX = Math.max(1e-4, normMaxX - normMinX);
  const rawY = Math.max(1e-4, normMaxY - normMinY);
  const rawZ = Math.max(1e-4, normMaxZ - normMinZ);

  const targetL = Math.max(0.2, targetDims.length || 1);
  const targetW = Math.max(0.2, targetDims.width || 1);
  const targetH = Math.max(0.15, targetDims.height || 1);

  // Determine whether rotating 90° around Y aligns the model's horizontal long axis with target L (X) vs W (Z)
  const rawAspect = rawX / rawZ;
  const targetAspect = targetL / targetW;
  const rawLongOnZ = rawAspect < 1 / 1.12;
  const rawLongOnX = rawAspect > 1.12;
  const targetLongOnX = targetAspect > 1.12;
  const targetLongOnZ = targetAspect < 1 / 1.12;

  const shouldRotate90 = (rawLongOnZ && targetLongOnX) || (rawLongOnX && targetLongOnZ);
  const yawRad = shouldRotate90 ? Math.PI / 2 : 0;

  const alignedX = shouldRotate90 ? rawZ : rawX;
  const alignedZ = shouldRotate90 ? rawX : rawZ;

  const rawCenterX = (normMinX + normMaxX) * 0.5;
  const rawCenterZ = (normMinZ + normMaxZ) * 0.5;

  // Under rotation around Y by +PI/2: (x', z') = (z, -x)
  const rotatedCenterX = shouldRotate90 ? rawCenterZ : rawCenterX;
  const rotatedCenterZ = shouldRotate90 ? -rawCenterX : rawCenterZ;

  let fitScale: number;
  let tileCount = 1;
  let tileStepX = 0;

  if (opts?.tileAlongX) {
    // Conveyor / multi-bay rack tiling: scale uniformly to cross-section W & H, then tile end-to-end along L
    const maxTiles = opts.maxTiles ?? 8;
    const crossScale = Math.min(targetW / alignedZ, targetH / rawY);
    const singleTileLen = alignedX * crossScale;
    if (singleTileLen > 0.05 && targetL > singleTileLen * 1.25) {
      tileCount = Math.max(1, Math.min(maxTiles, Math.round(targetL / singleTileLen)));
      const perTileBudgetL = targetL / tileCount;
      fitScale = Math.min(crossScale, perTileBudgetL / alignedX);
      tileStepX = alignedX * fitScale;
    } else {
      fitScale = Math.min(targetL / alignedX, targetW / alignedZ, targetH / rawY);
      tileCount = 1;
      tileStepX = 0;
    }
  } else if (opts?.scaleStatus === 'needs-scale' && !(opts?.manifestScaleFactor && opts.manifestScaleFactor > 0)) {
    // Uncalibrated small mesh (e.g. hydraulic press raw 0.98m × 0.59m × 1.90m): scale uniformly UP to
    // match industrial slot height/footprint, never shrinking below 1.0.
    const heightScale = targetH / rawY;
    const footprintMaxScale = Math.max(targetL / alignedX, targetW / alignedZ);
    fitScale = Math.max(1.0, Math.min(heightScale, footprintMaxScale));
  } else {
    // Real-scale machine (scale_status === 'real' or already calibrated by manifest scale_factor):
    // Sit at true real-world footprint & height (>= 1.0) — NEVER scale down to squeeze into a narrow slot.
    // Only scale uniformly UP when the layout footprint is larger on BOTH horizontal axes (e.g. 14m × 4.5m heavy press).
    const slotUpScale = Math.min(targetL / alignedX, targetW / alignedZ);
    fitScale = Math.max(1.0, slotUpScale);
  }

  // Final uniform scale applied directly to raw GLB vertices = sf * fitScale
  const totalScale = Math.max(0.01, Math.min(50, Number.isFinite(sf * fitScale) ? sf * fitScale : 1));
  const effFitScale = totalScale / sf;

  return {
    scale: totalScale,
    yawRad,
    offsetX: -rotatedCenterX * effFitScale,
    offsetY: -normMinY * effFitScale,
    offsetZ: -rotatedCenterZ * effFitScale,
    fittedLengthM: alignedX * effFitScale,
    fittedWidthM: alignedZ * effFitScale,
    fittedHeightM: rawY * effFitScale,
    tileCount,
    tileStepX,
  };
}

/**
 * Builds an unmistakable visible fallback marker attached to a 3D object whenever its configured
 * `.glb` asset fails to load, ensuring broken model URLs are never silently hidden behind a box.
 */
export function buildGlbFallbackMarker(dims: Dimensions3D, failedUrl: string): THREE.Group {
  const marker = new THREE.Group();
  marker.name = '__glb_fallback_marker';
  marker.userData.isGlbFallbackMarker = true;
  marker.userData.failedUrl = failedUrl;

  const L = Math.max(0.4, dims.length || 1);
  const W = Math.max(0.4, dims.width || 1);
  const H = Math.max(0.4, dims.height || 1);

  const wireGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(L + 0.08, H + 0.08, W + 0.08));
  const wireMat = new THREE.LineBasicMaterial({ color: 0xf43f5e });
  const wire = new THREE.LineSegments(wireGeo, wireMat);
  wire.position.y = H * 0.5 + 0.04;
  marker.add(wire);

  const beaconGeo = new THREE.OctahedronGeometry(Math.max(0.22, Math.min(0.45, Math.min(L, W) * 0.2)), 0);
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e, wireframe: false });
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.y = H + 0.55;
  marker.add(beacon);

  return marker;
}

// ─── Runtime GLTF Singleton Loader & Per-File Cache ───────────────────────────

let sharedLoader: GLTFLoader | null = null;
const gltfCache = new Map<string, Promise<GLTF>>();

const MAX_CONCURRENT_GLB_FETCHES = 3;
let activeGlbFetches = 0;
const glbFetchQueue: Array<() => void> = [];

function acquireGlbFetchSlot(): Promise<void> {
  if (activeGlbFetches < MAX_CONCURRENT_GLB_FETCHES) {
    activeGlbFetches++;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    glbFetchQueue.push(() => {
      activeGlbFetches++;
      resolve();
    });
  });
}

function releaseGlbFetchSlot(): void {
  activeGlbFetches = Math.max(0, activeGlbFetches - 1);
  const next = glbFetchQueue.shift();
  if (next) next();
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(10_000, Math.round(secs * 1000));
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) return Math.min(10_000, Math.max(250, dateMs - Date.now()));
  return null;
}

async function fetchGlbBufferWithRetry(url: string, maxRetries = 4): Promise<ArrayBuffer> {
  let lastError: Error = new Error(`Failed to fetch GLB "${url}"`);
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    await acquireGlbFetchSlot();
    let retryDelayMs: number | null = null;
    try {
      const response = await fetch(url, { cache: 'force-cache' });
      if (response.ok) {
        return await response.arrayBuffer();
      }
      const isRetryable =
        response.status === 429 ||
        response.status === 408 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504;
      lastError = new Error(`fetch for "${response.url || url}" responded with ${response.status}: ${response.statusText}`);
      if (!isRetryable || attempt === maxRetries) {
        throw lastError;
      }
      const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'));
      const backoff = 550 * Math.pow(2, attempt) + Math.round(Math.random() * 250);
      retryDelayMs = retryAfter !== null ? Math.max(retryAfter, 350) : backoff;
    } catch (err) {
      if (err === lastError) throw err;
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt === maxRetries) throw lastError;
      retryDelayMs = 550 * Math.pow(2, attempt) + Math.round(Math.random() * 250);
    } finally {
      releaseGlbFetchSlot();
    }

    if (retryDelayMs !== null) {
      await new Promise<void>((resolve) => setTimeout(resolve, retryDelayMs!));
    }
  }
  throw lastError;
}

function getLoader(): GLTFLoader {
  if (!sharedLoader) {
    sharedLoader = new GLTFLoader();
  }
  return sharedLoader;
}

/**
 * Loads and caches a parsed `GLTF` strictly ONCE per file URL so 36+ identical machines
 * in one factory trigger only a single network fetch & parse and share GPU geometries/textures.
 * Uses a concurrency limit (3 in-flight fetches) and automatic retry with backoff on HTTP 429/5xx.
 */
export function loadCachedGltf(url: string): Promise<GLTF> {
  const existing = gltfCache.get(url);
  if (existing) return existing;

  const loader = getLoader();
  const lastSlash = url.lastIndexOf('/');
  const resourcePath = lastSlash >= 0 ? url.slice(0, lastSlash + 1) : '';

  const promise = fetchGlbBufferWithRetry(url)
    .then(
      (buffer) =>
        new Promise<GLTF>((resolve, reject) => {
          loader.parse(
            buffer,
            resourcePath,
            (gltf) => {
              // Enhance PBR materials & color spaces ONCE per cached GLTF template and mark
              // shared geometries so 100+ cloned instances never repeat 2048x2048 flatness sampling.
              gltf.scene.traverse((child) => {
                const mesh = child as THREE.Mesh;
                if (!mesh.isMesh) return;
                if (mesh.geometry) {
                  mesh.geometry.userData.sharedGlbAsset = true;
                }
                const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const mat of mats) {
                  if (!mat) continue;
                  if (mat instanceof THREE.MeshStandardMaterial) {
                    enhancePbrMaterialTextures(mat);
                    mat.envMapIntensity = Math.min(1.05, Math.max(0.85, mat.envMapIntensity ?? 0.95));
                  } else if ('map' in mat) {
                    const mb = mat as THREE.MeshBasicMaterial;
                    if (mb.map && mb.map.colorSpace !== THREE.SRGBColorSpace) {
                      mb.map.colorSpace = THREE.SRGBColorSpace;
                      mb.map.needsUpdate = true;
                    }
                  }
                }
              });
              gltf.scene.updateMatrixWorld(true);
              gltf.scene.userData.__cachedRawBox = new THREE.Box3().setFromObject(gltf.scene);
              resolve(gltf);
            },
            (err) => reject(err)
          );
        })
    )
    .catch((err) => {
      gltfCache.delete(url);
      throw err;
    });

  gltfCache.set(url, promise);
  return promise;
}

export function getGltfCacheEntryCount(): number {
  return gltfCache.size;
}

interface CachedCadSurfaceMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

const cadSurfaceMapCache = new Map<string, CachedCadSurfaceMaps>();

function sampleFlatTextureColor(
  tex: THREE.Texture | null
): { isFlat: boolean; r: number; g: number; b: number } | null {
  if (!tex || !tex.image || typeof document === 'undefined') return null;
  const img = tex.image as CanvasImageSource & { width?: number; height?: number };
  const w = Number(img.width || 0);
  const h = Number(img.height || 0);
  if (w < 2 || h < 2) return null;
  try {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
    let sumR = 0, sumG = 0, sumB = 0;
    const count = 16 * 16;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r < minR) minR = r; if (r > maxR) maxR = r;
      if (g < minG) minG = g; if (g > maxG) maxG = g;
      if (b < minB) minB = b; if (b > maxB) maxB = b;
      sumR += r; sumG += g; sumB += b;
    }
    const spread = Math.max(maxR - minR, maxG - minG, maxB - minB);
    return {
      isFlat: spread <= 8,
      r: Math.round(sumR / count),
      g: Math.round(sumG / count),
      b: Math.round(sumB / count),
    };
  } catch {
    return null;
  }
}

function deterministicHash(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function buildNormalFromHeight(heightField: Float32Array, size: number, strength: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heightField[y * size + xp] - heightField[y * size + xm]) * strength;
      const dy = (heightField[yp * size + x] - heightField[ym * size + x]) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const idx = (y * size + x) * 4;
      d[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function getOrCreateCadSurfaceMaps(
  kind: 'painted_body' | 'anthracite_frame' | 'steel' | 'screen' | 'rubber' | 'window',
  baseR: number,
  baseG: number,
  baseB: number
): CachedCadSurfaceMaps {
  const key = `${kind}_${baseR}_${baseG}_${baseB}`;
  const existing = cadSurfaceMapCache.get(key);
  if (existing) return existing;

  const size = kind === 'screen' ? 512 : 256;
  const s = size / 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  const height = new Float32Array(size * size);
  height.fill(0.5);

  let emissiveMap: THREE.CanvasTexture | undefined;

  if (kind === 'screen') {
    // Crisp industrial PLC/HMI touchscreen surface with recessed dark bezel, fasteners & live telemetry UI
    cctx.fillStyle = '#0e141c';
    cctx.fillRect(0, 0, size, size);
    rctx.fillStyle = 'rgb(42,42,42)';
    rctx.fillRect(0, 0, size, size);

    // Outer anodized aluminum bezel
    cctx.strokeStyle = '#2c3645';
    cctx.lineWidth = 22;
    cctx.strokeRect(11, 11, size - 22, size - 22);
    cctx.strokeStyle = '#475569';
    cctx.lineWidth = 3;
    cctx.strokeRect(24, 24, size - 48, size - 48);

    // Inner glass display panel
    const grad = cctx.createLinearGradient(32, 32, size - 32, size - 32);
    grad.addColorStop(0, '#091929');
    grad.addColorStop(0.55, '#0c2338');
    grad.addColorStop(1, '#071422');
    cctx.fillStyle = grad;
    cctx.fillRect(32, 32, size - 64, size - 64);

    // Subtle glass reflection streak
    cctx.fillStyle = 'rgba(186, 230, 253, 0.08)';
    cctx.beginPath();
    cctx.moveTo(32, 32);
    cctx.lineTo(size * 0.62, 32);
    cctx.lineTo(size * 0.34, size - 32);
    cctx.lineTo(32, size - 32);
    cctx.closePath();
    cctx.fill();

    // Header bar
    cctx.fillStyle = '#123454';
    cctx.fillRect(42, 42, size - 84, 40);
    cctx.fillStyle = '#38bdf8';
    cctx.font = 'bold 20px monospace';
    cctx.fillText('PLC-250T  CYCLE ACTIVE', 56, 69);
    cctx.fillStyle = '#22c55e';
    cctx.beginPath();
    cctx.arc(size - 64, 62, 8, 0, Math.PI * 2);
    cctx.fill();

    // Telemetry grid & pressure waveform
    cctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    cctx.lineWidth = 1;
    for (let gx = 48; gx <= size - 48; gx += 42) {
      cctx.beginPath();
      cctx.moveTo(gx, 98);
      cctx.lineTo(gx, 265);
      cctx.stroke();
    }
    for (let gy = 98; gy <= 265; gy += 33) {
      cctx.beginPath();
      cctx.moveTo(48, gy);
      cctx.lineTo(size - 48, gy);
      cctx.stroke();
    }
    cctx.strokeStyle = '#38bdf8';
    cctx.lineWidth = 3.5;
    cctx.beginPath();
    for (let px = 48; px <= size - 48; px += 8) {
      const t = (px - 48) / (size - 96);
      const yVal = 235 - Math.sin(t * Math.PI * 2.5) * 48 - (t > 0.2 && t < 0.72 ? 52 : 0);
      if (px === 48) cctx.moveTo(px, yVal);
      else cctx.lineTo(px, yVal);
    }
    cctx.stroke();

    // Zone temp bars & metric readouts
    const bars = [
      { label: 'Z1 218C', pct: 0.82, col: '#f59e0b' },
      { label: 'Z2 224C', pct: 0.88, col: '#f97316' },
      { label: 'CLAMP', pct: 0.92, col: '#22c55e' },
      { label: 'HYD BAR', pct: 0.74, col: '#38bdf8' },
    ];
    bars.forEach((b, idx) => {
      const bx = 48 + idx * 106;
      cctx.fillStyle = '#1e293b';
      cctx.fillRect(bx, 286, 92, 128);
      cctx.fillStyle = b.col;
      const fillH = Math.round(86 * b.pct);
      cctx.fillRect(bx + 16, 396 - fillH, 60, fillH);
      cctx.fillStyle = '#cbd5e1';
      cctx.font = 'bold 13px monospace';
      cctx.fillText(b.label, bx + 8, 306);
    });

    // Bottom soft-key strip
    for (let k = 0; k < 5; k++) {
      cctx.fillStyle = k === 0 ? '#0284c7' : '#1e293b';
      cctx.fillRect(48 + k * 84, 428, 74, 34);
      cctx.strokeStyle = '#475569';
      cctx.lineWidth = 1.5;
      cctx.strokeRect(48 + k * 84, 428, 74, 34);
    }

    // Bezel height & roughness contrast (glossy glass vs matte bezel)
    rctx.fillStyle = 'rgb(165,165,165)';
    rctx.fillRect(0, 0, size, 28);
    rctx.fillRect(0, size - 28, size, 28);
    rctx.fillRect(0, 0, 28, size);
    rctx.fillRect(size - 28, 0, 28, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const isBezel = x < 28 || x >= size - 28 || y < 28 || y >= size - 28;
        height[y * size + x] = isBezel ? 0.78 : 0.35;
      }
    }

    const emCanvas = document.createElement('canvas');
    emCanvas.width = size;
    emCanvas.height = size;
    const ectx = emCanvas.getContext('2d')!;
    ectx.drawImage(colorCanvas, 0, 0);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, size, 28);
    ectx.fillRect(0, size - 28, size, 28);
    ectx.fillRect(0, 0, 28, size);
    ectx.fillRect(size - 28, 0, 28, size);
    emissiveMap = new THREE.CanvasTexture(emCanvas);
    emissiveMap.wrapS = THREE.RepeatWrapping;
    emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.anisotropy = 8;
    emissiveMap.needsUpdate = true;
  } else if (kind === 'steel') {
    // Directional brushed machined steel with subtle panel joints & anisotropic micro-grain
    const imgData = cctx.createImageData(size, size);
    const rData = rctx.createImageData(size, size);
    const cd = imgData.data;
    const rd = rData.data;
    const seamPeriod = Math.max(64, Math.round(size / 2));
    for (let y = 0; y < size; y++) {
      const rowStreak = (deterministicHash(0, y, 17) - 0.5) * 18;
      for (let x = 0; x < size; x++) {
        const fine = (deterministicHash(x >> 2, y, 31) - 0.5) * 12;
        const seam = x % seamPeriod < 2 || y % seamPeriod < 2 ? -32 : 0;
        const delta = rowStreak + fine + seam;
        const idx = (y * size + x) * 4;
        cd[idx] = Math.max(0, Math.min(255, Math.round(baseR + delta)));
        cd[idx + 1] = Math.max(0, Math.min(255, Math.round(baseG + delta)));
        cd[idx + 2] = Math.max(0, Math.min(255, Math.round(baseB + delta)));
        cd[idx + 3] = 255;
        const rv = Math.max(40, Math.min(220, Math.round(78 - rowStreak * 1.4 - fine + (seam ? 80 : 0))));
        rd[idx] = rv; rd[idx + 1] = rv; rd[idx + 2] = rv; rd[idx + 3] = 255;
        height[y * size + x] = 0.5 + rowStreak * 0.004 + (seam ? -0.35 : 0);
      }
    }
    cctx.putImageData(imgData, 0, 0);
    rctx.putImageData(rData, 0, 0);
  } else if (kind === 'rubber') {
    const imgData = cctx.createImageData(size, size);
    const rData = rctx.createImageData(size, size);
    const cd = imgData.data;
    const rd = rData.data;
    for (let y = 0; y < size; y++) {
      const rib = Math.sin((y / size) * Math.PI * 32) * 0.5 + 0.5;
      for (let x = 0; x < size; x++) {
        const grain = (deterministicHash(x, y, 53) - 0.5) * 14;
        const v = Math.round(Math.max(12, baseR + 18) + rib * 12 + grain);
        const idx = (y * size + x) * 4;
        cd[idx] = Math.max(0, Math.min(255, v));
        cd[idx + 1] = Math.max(0, Math.min(255, v));
        cd[idx + 2] = Math.max(0, Math.min(255, v + 2));
        cd[idx + 3] = 255;
        const rv = Math.round(165 + (1 - rib) * 45 + grain);
        rd[idx] = rv; rd[idx + 1] = rv; rd[idx + 2] = rv; rd[idx + 3] = 255;
        height[y * size + x] = 0.35 + rib * 0.35;
      }
    }
    cctx.putImageData(imgData, 0, 0);
    rctx.putImageData(rData, 0, 0);
  } else if (kind === 'window') {
    cctx.fillStyle = `rgb(${baseR},${baseG},${baseB})`;
    cctx.fillRect(0, 0, size, size);
    cctx.strokeStyle = 'rgba(20, 28, 36, 0.85)';
    cctx.lineWidth = 18;
    cctx.strokeRect(9, 9, size - 18, size - 18);
    rctx.fillStyle = 'rgb(20,20,20)';
    rctx.fillRect(0, 0, size, size);
  } else {
    // Industrial powder-coated sheet-metal body or anthracite frame:
    // Preserves GLB base RGB while adding fine powder-coat stipple, recessed panel seams, hex bolts & vents
    const imgData = cctx.createImageData(size, size);
    const rData = rctx.createImageData(size, size);
    const cd = imgData.data;
    const rd = rData.data;
    const isDark = kind === 'anthracite_frame';
    // Keep very dark anthracite readable instead of crushed to pure 0
    const effR = isDark ? Math.max(30, baseR) : baseR;
    const effG = isDark ? Math.max(32, baseG) : baseG;
    const effB = isDark ? Math.max(36, baseB) : baseB;
    const baseRough = isDark ? 132 : 112;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // Multi-scale industrial powder-coat variation (macro mottling + fine stipple)
        const macro =
          Math.sin(x * 0.0245 + y * 0.0122) * 4.5 +
          Math.cos(y * 0.0368 - x * 0.0184) * 3.5;
        const fine = (deterministicHash(x >> 1, y >> 1, 97) - 0.5) * 11;
        const micro = (deterministicHash(x, y, 131) - 0.5) * 5;
        const tone = macro + fine + micro;
        const idx = (y * size + x) * 4;
        cd[idx] = Math.max(0, Math.min(255, Math.round(effR + tone)));
        cd[idx + 1] = Math.max(0, Math.min(255, Math.round(effG + tone)));
        cd[idx + 2] = Math.max(0, Math.min(255, Math.round(effB + tone)));
        cd[idx + 3] = 255;
        const rv = Math.max(55, Math.min(225, Math.round(baseRough - macro * 2.2 + fine * 1.8)));
        rd[idx] = rv; rd[idx + 1] = rv; rd[idx + 2] = rv; rd[idx + 3] = 255;
        height[y * size + x] = 0.5 + fine * 0.006;
      }
    }
    cctx.putImageData(imgData, 0, 0);
    rctx.putImageData(rData, 0, 0);

    // Recessed sheet-metal panel seams (2x2 industrial enclosure panels)
    const half = size >> 1;
    const drawSeamLine = (x1: number, y1: number, x2: number, y2: number) => {
      // Dark shadow groove
      cctx.strokeStyle = isDark ? 'rgba(4,6,8,0.85)' : 'rgba(42,48,56,0.72)';
      cctx.lineWidth = Math.max(2, 4 * s);
      cctx.beginPath();
      cctx.moveTo(x1, y1);
      cctx.lineTo(x2, y2);
      cctx.stroke();
      // Crisp bevel highlight right next to seam
      cctx.strokeStyle = isDark ? 'rgba(130,145,165,0.32)' : 'rgba(255,255,255,0.45)';
      cctx.lineWidth = Math.max(1, 1.5 * s);
      cctx.beginPath();
      cctx.moveTo(x1 + 3 * s, y1 + 3 * s);
      cctx.lineTo(x2 + 3 * s, y2 + 3 * s);
      cctx.stroke();
      // Higher roughness in recessed seam
      rctx.strokeStyle = 'rgb(220,220,220)';
      rctx.lineWidth = Math.max(2.5, 5 * s);
      rctx.beginPath();
      rctx.moveTo(x1, y1);
      rctx.lineTo(x2, y2);
      rctx.stroke();
    };

    const edgeOff = Math.max(1, Math.round(2 * s));
    drawSeamLine(0, edgeOff, size, edgeOff);
    drawSeamLine(0, half, size, half);
    drawSeamLine(edgeOff, 0, edgeOff, size);
    drawSeamLine(half, 0, half, size);

    // Etch recessed seams into normal heightfield
    const grooveW = Math.max(2, Math.round(5 * s));
    const halfStart = Math.max(0, half - Math.floor(grooveW / 2));
    for (let i = 0; i < size; i++) {
      for (let d = 0; d < grooveW; d++) {
        height[d * size + i] = 0.08;
        height[(halfStart + d) * size + i] = 0.08;
        height[i * size + d] = 0.08;
        height[i * size + (halfStart + d)] = 0.08;
      }
    }

    // Subtle inspection panel bevel & hex fasteners in panel corners
    const boltOffsets = [
      [22, 22], [234, 22], [22, 234], [234, 234],
      [278, 22], [490, 22], [278, 234], [490, 234],
      [22, 278], [234, 278], [22, 490], [234, 490],
      [278, 278], [490, 278], [278, 490], [490, 490],
    ];
    const boltR = Math.max(2, Math.round(5 * s));
    const boltR2 = boltR * boltR;
    for (const [rawBx, rawBy] of boltOffsets) {
      const bx = Math.round(rawBx * s);
      const by = Math.round(rawBy * s);
      cctx.fillStyle = isDark ? 'rgba(110,120,132,0.72)' : 'rgba(92,100,110,0.68)';
      cctx.beginPath();
      cctx.arc(bx, by, 5.2 * s, 0, Math.PI * 2);
      cctx.fill();
      cctx.strokeStyle = 'rgba(15,20,28,0.65)';
      cctx.lineWidth = Math.max(0.8, 1.2 * s);
      cctx.stroke();
      cctx.fillStyle = 'rgba(230,238,246,0.45)';
      cctx.beginPath();
      cctx.arc(bx - 1.3 * s, by - 1.3 * s, Math.max(1, 1.8 * s), 0, Math.PI * 2);
      cctx.fill();

      for (let dy = -boltR; dy <= boltR; dy++) {
        for (let dx = -boltR; dx <= boltR; dx++) {
          if (dx * dx + dy * dy <= boltR2) {
            const px = (bx + dx + size) % size;
            const py = (by + dy + size) % size;
            height[py * size + px] = 0.85;
          }
        }
      }
    }

    // Subtle recessed louver vents on lower-right panel quadrant for industrial realism
    if (!isDark) {
      const vx0 = Math.round(310 * s);
      const vx1 = Math.round(458 * s);
      const vw = vx1 - vx0;
      const vh = Math.max(3, Math.round(7 * s));
      for (let slot = 0; slot < 5; slot++) {
        const sy = Math.round((340 + slot * 18) * s);
        cctx.fillStyle = 'rgba(35,42,50,0.65)';
        cctx.fillRect(vx0, sy, vw, vh);
        cctx.fillStyle = 'rgba(255,255,255,0.38)';
        cctx.fillRect(vx0, sy + vh, vw, Math.max(1, Math.round(2 * s)));
        for (let y = sy; y < Math.min(size, sy + vh); y++) {
          for (let x = vx0; x < Math.min(size, vx1); x++) {
            height[y * size + x] = 0.14;
          }
        }
      }
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = 8;
  roughnessMap.needsUpdate = true;

  const normalMap = buildNormalFromHeight(height, size, kind === 'screen' ? 2.0 : 3.2);

  const entry: CachedCadSurfaceMaps = { map, normalMap, roughnessMap, emissiveMap };
  cadSurfaceMapCache.set(key, entry);
  return entry;
}

/**
 * Enforces correct texture color spaces (`SRGBColorSpace` on color maps, `NoColorSpace` on
 * linear data maps) and enhances CAD-exported GLB materials whose embedded baseColor PNGs are
 * flat single-color fills with zero normal/roughness maps so close-ups show real industrial
 * seams, powder-coat paint variation, brushed steel, and active PLC control screens.
 */
function enhancePbrMaterialTextures(mat: THREE.MeshStandardMaterial): void {
  if (mat.userData.materialEnhanced) return;
  mat.userData.materialEnhanced = true;
  // 1. Always enforce sRGB color space on albedo/emissive maps and linear on data maps
  if (mat.map) {
    if (mat.map.colorSpace !== THREE.SRGBColorSpace) {
      mat.map.colorSpace = THREE.SRGBColorSpace;
      mat.map.needsUpdate = true;
    }
    mat.map.anisotropy = Math.max(mat.map.anisotropy || 1, 8);
  }
  if (mat.emissiveMap) {
    if (mat.emissiveMap.colorSpace !== THREE.SRGBColorSpace) {
      mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
      mat.emissiveMap.needsUpdate = true;
    }
    mat.emissiveMap.anisotropy = Math.max(mat.emissiveMap.anisotropy || 1, 8);
  }
  for (const dataTex of [mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]) {
    if (dataTex) {
      if (dataTex.colorSpace !== THREE.NoColorSpace) {
        dataTex.colorSpace = THREE.NoColorSpace;
        dataTex.needsUpdate = true;
      }
      dataTex.anisotropy = Math.max(dataTex.anisotropy || 1, 8);
    }
  }

  // 2. Keep native PBR-textured GLB materials untouched (already carry normal/roughness or rich albedo)
  if (mat.normalMap || mat.roughnessMap || mat.metalnessMap) {
    mat.userData.materialSource = 'native_glb_pbr';
    return;
  }

  const flatCheck = sampleFlatTextureColor(mat.map);
  if (!flatCheck || !flatCheck.isFlat) {
    mat.userData.materialSource = mat.map ? 'native_glb_albedo' : 'native_glb_scalar';
    return;
  }

  // 3. CAD-exported flat-PNG material (e.g. injection-moulding-250t.glb 8 flat PNGs):
  //    Preserve exact base color while synthesizing crisp sRGB seams, paint variation, steel grain, or HMI screen.
  const nameLower = (mat.name || '').toLowerCase();
  let kind: 'painted_body' | 'anthracite_frame' | 'steel' | 'screen' | 'rubber' | 'window' = 'painted_body';
  if (nameLower.includes('screen') || nameLower.includes('display') || nameLower.includes('hmi')) {
    kind = 'screen';
  } else if (nameLower.includes('window') || nameLower.includes('glass') || mat.transparent) {
    kind = 'window';
  } else if (nameLower.includes('rubber') || nameLower.includes('hose') || nameLower.includes('cable')) {
    kind = 'rubber';
  } else if (nameLower.includes('steel') || nameLower.includes('roll') || nameLower.includes('rail') || (mat.metalness ?? 0) >= 0.6) {
    kind = 'steel';
  } else if (nameLower.includes('anthracite') || nameLower.includes('frame') || nameLower.includes('graphite') || nameLower.includes('dark grey')) {
    kind = 'anthracite_frame';
  }

  const maps = getOrCreateCadSurfaceMaps(kind, flatCheck.r, flatCheck.g, flatCheck.b);
  mat.map = maps.map;
  mat.normalMap = maps.normalMap;
  mat.normalScale = new THREE.Vector2(kind === 'screen' ? 0.6 : 0.85, kind === 'screen' ? 0.6 : 0.85);
  mat.roughnessMap = maps.roughnessMap;
  if (kind === 'screen') {
    mat.roughness = 0.28;
    mat.metalness = 0.08;
    if (maps.emissiveMap) {
      mat.emissive = new THREE.Color(0xffffff);
      mat.emissiveMap = maps.emissiveMap;
      mat.emissiveIntensity = 0.55;
    }
  } else if (kind === 'window') {
    mat.roughness = 0.08;
  } else {
    mat.roughness = Math.max(0.42, mat.roughness ?? 0.5);
  }
  mat.userData.materialSource = `cad_flat_png_enhanced:${kind}`;
  mat.needsUpdate = true;
}

/**
 * Clones a cached GLTF scene with shared geometries/textures and per-instance cloned materials
 * (so heatmap tinting or hover effects on one machine never bleed onto sibling instances).
 */
function cloneGltfSceneForInstance(source: THREE.Object3D, isSoftwareGl = false): THREE.Object3D {
  const cloned = source.clone(true);
  cloned.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = !isSoftwareGl;
    mesh.receiveShadow = !isSoftwareGl;
    if (mesh.geometry) {
      mesh.geometry.userData.sharedGlbAsset = true;
    }
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => prepareInstanceMaterial(m, isSoftwareGl));
    } else if (mesh.material) {
      mesh.material = prepareInstanceMaterial(mesh.material, isSoftwareGl);
    }
  });
  return cloned;
}

/**
 * Always preserves the GLB's own PBR `MeshStandardMaterial` (never downgrading to a flat
 * `MeshLambertMaterial` on software GL) and guarantees proper sRGB / linear color spaces.
 */
function prepareInstanceMaterial(src: THREE.Material, isSoftwareGl = false): THREE.Material {
  const cloned = src.clone();
  if (cloned instanceof THREE.MeshStandardMaterial) {
    enhancePbrMaterialTextures(cloned);
    cloned.envMapIntensity = Math.min(1.05, Math.max(0.85, cloned.envMapIntensity ?? 0.95));
    if (isSoftwareGl && cloned.metalness > 0.32) {
      // Without RoomEnvironment PMREM on software GL, clamp high metalness so steel stays readable under direct + hemisphere light
      cloned.metalness = 0.32;
    }
  } else if ('map' in cloned) {
    const m = cloned as THREE.MeshBasicMaterial;
    if (m.map && m.map.colorSpace !== THREE.SRGBColorSpace) {
      m.map.colorSpace = THREE.SRGBColorSpace;
      m.map.needsUpdate = true;
    }
  }
  return cloned;
}

export interface TemplateModelCoverageEntry {
  templateId: string;
  name: string;
  category: EquipmentCategory;
  kind: EquipmentTemplate['kind'];
  hasGlbModel: boolean;
  modelFile: string | null;
  manifestPath: string | null;
  status: 'textured_glb' | 'unmapped_procedural_fallback';
  note: string;
}

/**
 * Explicit per-template audit of which built-in equipment templates map to a textured GLB model
 * versus which templates have no GLB asset and use procedural geometry (no silent fallbacks).
 */
export function getTemplateModelCoverageReport(): TemplateModelCoverageEntry[] {
  return BUILTIN_EQUIPMENT_TEMPLATES.map((tpl) => {
    const spec = specFromTemplate(tpl);
    if (spec) {
      return {
        templateId: tpl.id,
        name: tpl.name,
        category: tpl.category,
        kind: tpl.kind,
        hasGlbModel: true,
        modelFile: spec.file,
        manifestPath: spec.manifestPath,
        status: 'textured_glb',
        note: `Mapped to ${spec.manifestPath}`,
      };
    }
    return {
      templateId: tpl.id,
      name: tpl.name,
      category: tpl.category,
      kind: tpl.kind,
      hasGlbModel: false,
      modelFile: null,
      manifestPath: null,
      status: 'unmapped_procedural_fallback',
      note: 'No textured GLB asset in manifest — renders procedural fallback mesh',
    };
  });
}

export interface LoadedMaterialAuditEntry {
  meshName: string;
  materialName: string;
  materialType: string;
  hasMap: boolean;
  mapColorSpace: string | null;
  hasNormalMap: boolean;
  hasRoughnessMap: boolean;
  hasMetalnessMap: boolean;
  hasEmissiveMap: boolean;
  metalness: number | null;
  roughness: number | null;
  source: string;
}

/**
 * Inspects live meshes inside a loaded GLB visual group to verify that `map`, `normalMap`,
 * `roughnessMap`, and `SRGBColorSpace` are active on the rendered `MeshStandardMaterial`.
 */
export function auditLoadedGlbMaterials(root: THREE.Object3D): LoadedMaterialAuditEntry[] {
  const entries: LoadedMaterialAuditEntry[] = [];
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const std = mat instanceof THREE.MeshStandardMaterial ? mat : null;
      entries.push({
        meshName: mesh.name || '(mesh)',
        materialName: mat.name || '(unnamed)',
        materialType: mat.type,
        hasMap: Boolean(std?.map),
        mapColorSpace: std?.map ? String(std.map.colorSpace) : null,
        hasNormalMap: Boolean(std?.normalMap),
        hasRoughnessMap: Boolean(std?.roughnessMap),
        hasMetalnessMap: Boolean(std?.metalnessMap),
        hasEmissiveMap: Boolean(std?.emissiveMap),
        metalness: std ? Number(std.metalness.toFixed(2)) : null,
        roughness: std ? Number(std.roughness.toFixed(2)) : null,
        source: String(mat.userData?.materialSource || 'unknown'),
      });
    }
  });
  return entries;
}

/**
 * Builds a properly scaled, floor-aligned (`y_min = 0.000m`) 3D equipment visual group
 * from a loaded CC0 `.glb` asset, applying the template manifest's `scale_factor` and `min_y`
 * without altering the layout object's footprint, clearance, or collision data.
 */
export function buildGlbEquipmentVisual(
  obj: LayoutObject,
  gltf: GLTF,
  spec: GlbAssetSpec,
  isSoftwareGl = false
): THREE.Group {
  const root = new THREE.Group();
  root.name = '__visual_slot';

  // Reuse cached raw bounding box computed once per GLTF template (avoids traversing 100k+ verts per instance)
  let rawBox = gltf.scene.userData.__cachedRawBox as THREE.Box3 | undefined;
  if (!rawBox) {
    gltf.scene.updateMatrixWorld(true);
    rawBox = new THREE.Box3().setFromObject(gltf.scene);
    gltf.scene.userData.__cachedRawBox = rawBox;
  }
  if (rawBox.isEmpty()) {
    root.userData.fittedHeightM = obj.geometry.dimensions.height;
    root.userData.glbFile = spec.file;
    return root;
  }

  const fit = computeUniformFloorFit(rawBox.min, rawBox.max, obj.geometry.dimensions, {
    tileAlongX: spec.tilingMode === 'tile_x',
    maxTiles: isSoftwareGl ? 2 : 8,
    scaleStatus: spec.scaleStatus,
    manifestScaleFactor: spec.scaleFactor,
    manifestMinY: spec.manifestMinY,
  });

  const baseYawRad = ((spec.baseYawDeg ?? 0) * Math.PI) / 180;
  const totalYawRad = fit.yawRad + baseYawRad;

  if (fit.tileCount > 1 && fit.tileStepX > 0) {
    const totalSpan = (fit.tileCount - 1) * fit.tileStepX;
    for (let i = 0; i < fit.tileCount; i++) {
      const tileWrapper = new THREE.Group();
      const instance = cloneGltfSceneForInstance(gltf.scene, isSoftwareGl);
      instance.scale.setScalar(fit.scale);
      instance.rotation.y = totalYawRad;
      instance.position.set(fit.offsetX, fit.offsetY, fit.offsetZ);
      tileWrapper.add(instance);
      tileWrapper.position.x = -totalSpan * 0.5 + i * fit.tileStepX;
      root.add(tileWrapper);
    }
  } else {
    const instance = cloneGltfSceneForInstance(gltf.scene, isSoftwareGl);
    instance.scale.setScalar(fit.scale);
    instance.rotation.y = totalYawRad;
    instance.position.set(fit.offsetX, fit.offsetY, fit.offsetZ);
    root.add(instance);
  }

  root.userData.fittedLengthM = fit.fittedLengthM;
  root.userData.fittedWidthM = fit.fittedWidthM;
  root.userData.fittedHeightM = fit.fittedHeightM;
  root.userData.glbFile = spec.file;
  root.userData.glbManifestPath = spec.manifestPath;
  root.userData.isGlbAsset = true;
  return root;
}

export interface GlbWorkerInstance {
  visual: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  setState: (status: WorkerRuntimeStatus) => void;
}

/**
 * Builds a realistic 3D worker visual (`1.75m` tall, standing cleanly at `y = 0.000m`, oriented by
 * `spec.baseYawDeg` so workers face their machine at `rotationDeg === 0`). Supports both static
 * PBR character GLBs and optional skeletal `AnimationMixer` clips when present.
 */
export function buildGlbWorkerVisual(
  gltf: GLTF,
  spec: WorkerGlbSpec,
  targetHeightM = 1.75,
  isSoftwareGl = false
): GlbWorkerInstance {
  const root = new THREE.Group();
  root.name = '__visual_slot';

  const hasClips = (gltf.animations?.length ?? 0) > 0;
  const cloned = hasClips
    ? SkeletonUtils.clone(gltf.scene)
    : cloneGltfSceneForInstance(gltf.scene, isSoftwareGl);
  if (hasClips) {
    cloned.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = !isSoftwareGl;
      if (mesh.geometry) {
        mesh.geometry.userData.sharedGlbAsset = true;
      }
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => prepareInstanceMaterial(m, isSoftwareGl));
      } else if (mesh.material) {
        mesh.material = prepareInstanceMaterial(mesh.material, isSoftwareGl);
      }
    });
  }

  // Reuse cached standing height Box3 computed once per GLTF template and lift feet cleanly to y = 0.000m
  let rawBox = gltf.scene.userData.__cachedRawBox as THREE.Box3 | undefined;
  if (!rawBox) {
    gltf.scene.updateMatrixWorld(true);
    rawBox = new THREE.Box3().setFromObject(gltf.scene);
    gltf.scene.userData.__cachedRawBox = rawBox;
  }
  const rawH = Math.max(0.1, rawBox.max.y - rawBox.min.y);
  const scale = Math.max(0.1, Math.min(10, targetHeightM / rawH));
  const cx = (rawBox.min.x + rawBox.max.x) * 0.5;
  const cz = (rawBox.min.z + rawBox.max.z) * 0.5;

  const yawPivot = new THREE.Group();
  yawPivot.rotation.y = ((spec.baseYawDeg ?? 180) * Math.PI) / 180;
  cloned.scale.setScalar(scale);
  cloned.position.set(-cx * scale, -rawBox.min.y * scale, -cz * scale);
  yawPivot.add(cloned);
  root.add(yawPivot);

  // Wire optional skeletal AnimationMixer if the GLB embeds animation clips
  const clips = gltf.animations ?? [];
  let mixer: THREE.AnimationMixer | null = null;
  let setState: (status: WorkerRuntimeStatus) => void = () => {};

  if (clips.length > 0) {
    const activeMixer = new THREE.AnimationMixer(cloned);
    mixer = activeMixer;
    const findClip = (name?: string): THREE.AnimationClip | undefined => {
      if (!name) return undefined;
      return (
        clips.find((c) => c.name.toLowerCase() === name.toLowerCase()) ??
        clips.find((c) => c.name.toLowerCase().includes(name.toLowerCase()))
      );
    };

    const idleClip = findClip(spec.idleClip) ?? clips[0];
    const walkClip = findClip(spec.walkClip) ?? idleClip;
    const workClip = findClip(spec.workClip) ?? idleClip;

    const actions = {
      idle: idleClip ? activeMixer.clipAction(idleClip) : null,
      walk: walkClip ? activeMixer.clipAction(walkClip) : null,
      work: workClip ? activeMixer.clipAction(workClip) : null,
    };

    let activeKey: 'idle' | 'walk' | 'work' = 'idle';
    if (actions.idle) {
      actions.idle.reset().play();
    }

    setState = (status: WorkerRuntimeStatus) => {
      const nextKey: 'idle' | 'walk' | 'work' =
        status === 'walking' ? 'walk' : status === 'busy' ? 'work' : 'idle';
      if (nextKey === activeKey) return;
      const prevAction = actions[activeKey];
      const nextAction = actions[nextKey];
      activeKey = nextKey;
      if (!nextAction) return;
      if (prevAction && prevAction !== nextAction) {
        nextAction.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
        prevAction.crossFadeTo(nextAction, 0.25, false);
      } else {
        nextAction.reset().play();
      }
    };
  }

  root.userData.glbFile = spec.file;
  root.userData.isGlbAsset = true;
  root.userData.baseYawDeg = spec.baseYawDeg;
  return { visual: root, mixer, setState };
}
