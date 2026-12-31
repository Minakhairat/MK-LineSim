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

function getLoader(): GLTFLoader {
  if (!sharedLoader) {
    sharedLoader = new GLTFLoader();
  }
  return sharedLoader;
}

/**
 * Loads and caches a parsed `GLTF` strictly ONCE per file URL so 36+ identical machines
 * in one factory trigger only a single network fetch & parse and share GPU geometries/textures.
 */
export function loadCachedGltf(url: string): Promise<GLTF> {
  const existing = gltfCache.get(url);
  if (existing) return existing;

  const loader = getLoader();
  const promise = new Promise<GLTF>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        // Mark template geometries as shared assets so `disposeThreeObject` never deletes
        // GPU buffers still referenced by the cache or other machine instances.
        gltf.scene.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (mesh.isMesh && mesh.geometry) {
            mesh.geometry.userData.sharedGlbAsset = true;
          }
        });
        resolve(gltf);
      },
      undefined,
      (err) => {
        gltfCache.delete(url);
        reject(err);
      }
    );
  });

  gltfCache.set(url, promise);
  return promise;
}

export function getGltfCacheEntryCount(): number {
  return gltfCache.size;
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

function prepareInstanceMaterial(src: THREE.Material, isSoftwareGl = false): THREE.Material {
  if (isSoftwareGl && src instanceof THREE.MeshStandardMaterial) {
    // Preserve exact real GLB diffuse color & texture on CPU Software GL (SwiftShader)
    // without expensive per-pixel Cook-Torrance PBR + normal/roughness sampling.
    return new THREE.MeshLambertMaterial({
      color: src.color.clone(),
      map: src.map ?? null,
      transparent: src.transparent,
      opacity: src.opacity,
      side: src.side,
    });
  }
  const cloned = src.clone();
  if (cloned instanceof THREE.MeshStandardMaterial) {
    cloned.envMapIntensity = Math.max(cloned.envMapIntensity ?? 1, 1.15);
  }
  return cloned;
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

  // Compute raw bounding box directly from the template scene
  gltf.scene.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(gltf.scene);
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

  // Measure template standing height and lift feet cleanly to y = 0.000m inside a centered yaw pivot
  gltf.scene.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(gltf.scene);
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
