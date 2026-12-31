import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type {
  Dimensions3D,
  EquipmentCategory,
  LayoutObject,
  WorkerRuntimeStatus,
} from '../types/project';

/**
 * Data-Safe Real 3D Model Registry (CC0 1.0 glTF 2.0 binary `.glb` assets).
 *
 * STRICT DATA SAFETY CONTRACT:
 * - Pure rendering layer only: NEVER mutates `ProjectData`, `LayoutObject`, `WorkerDefinition`,
 *   or persisted storage schemas.
 * - Every GLB is keyed strictly to an EXISTING `EquipmentCategory` string.
 * - Models are scaled UNIFORMLY (never single-axis stretched) and floor-lifted using their
 *   true bounding-box `min.y` so every machine and worker stands cleanly on `y = 0.000m`.
 */

export interface GlbAssetSpec {
  /** Filename inside `public/models/` */
  file: string;
  /** Human-readable asset label for diagnostics */
  label: string;
  /** Source collection / license attribution (all CC0 1.0 Public Domain) */
  license: 'CC0-1.0';
  /** 'single' fits once inside L×W×H; 'tile_x' repeats uniformly along conveyor length X */
  tilingMode: 'single' | 'tile_x';
  /** Optional extra base Y-rotation in degrees before auto-axis alignment */
  baseYawDeg?: number;
  /** Maximum conveyor length (m) for GLB tiling before falling back to procedural belt */
  maxTileLengthM?: number;
}

export interface WorkerGlbSpec {
  file: string;
  label: string;
  license: 'CC0-1.0';
  /** Base Y-rotation in degrees so a worker at rotationDeg=0 faces their machine (-Z instead of +Z camera) */
  baseYawDeg: number;
  idleClip?: string;
  walkClip?: string;
  workClip?: string;
}

/**
 * Curated mapping from EXISTING `EquipmentCategory` strings to verified CC0 1.0 `.glb` files
 * extracted from the repository's `model-library` branch into `public/models/`.
 *
 * Categories without a dedicated realistic GLB (e.g. paint booths, filling/labeling/packaging
 * specialized machines, incline conveyors) intentionally remain unmapped so they render with
 * their rich procedural 3D meshes instead of a mismatched placeholder.
 */
export const EQUIPMENT_GLB_CATALOG: Partial<Record<EquipmentCategory, GlbAssetSpec>> = {
  // Heavy Manufacturing & Forming
  injection_molding: {
    file: 'injection-moulding-250t.glb',
    label: 'Injection Moulding Machine 250T',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  hydraulic_press: {
    file: 'hydraulic-press.glb',
    label: 'Industrial Hydraulic Press',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  cnc_machine: {
    file: 'cnc-milling-machine.glb',
    label: 'CNC Milling Center',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  laser_cutter: {
    file: 'cnc-milling-machine.glb',
    label: 'Precision CNC / Laser Center',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  cutting_machine: {
    file: 'metal-lathe-machine.glb',
    label: 'Metal Cutting & Lathe Machine',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },

  // Robotics, Welding & Testing
  welding_machine: {
    file: 'welding-robot-arm.glb',
    label: 'Industrial Welding Robot Arm',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  palletizer_robot: {
    file: 'industrial-robot-arm.glb',
    label: '6-Axis Palletizer Robot Arm',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  testing_machine: {
    file: 'collaborative-robot-arm.glb',
    label: 'Automated Test & Inspection Cell',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },

  // Assembly & Workstations
  assembly_table: {
    file: 'wooden-workbench.glb',
    label: 'Industrial Assembly Workbench',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  workstation: {
    file: 'wooden-workbench.glb',
    label: 'Operator Workstation Bench',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },

  // Conveyors (tiled uniformly end-to-end up to 18m; ultra-long shared lines stay crisp procedural)
  conveyor_belt: {
    file: 'conveyor-belt.glb',
    label: 'Belt Conveyor Module',
    license: 'CC0-1.0',
    tilingMode: 'tile_x',
    maxTileLengthM: 18,
  },
  roller_conveyor: {
    file: 'straight-roller-conveyor.glb',
    label: 'Straight Roller Conveyor',
    license: 'CC0-1.0',
    tilingMode: 'tile_x',
    maxTileLengthM: 18,
  },
  pallet_conveyor: {
    file: 'straight-roller-conveyor.glb',
    label: 'Heavy Pallet Roller Conveyor',
    license: 'CC0-1.0',
    tilingMode: 'tile_x',
    maxTileLengthM: 18,
  },

  // Storage, Buffers & Carts
  storage_rack: {
    file: 'warehouse-pallet-rack.glb',
    label: 'Warehouse Pallet Rack',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  buffer: {
    file: 'industrial-steel-shelving.glb',
    label: 'Industrial Buffer Shelving',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  material_handling: {
    file: 'industrial-storage-cart.glb',
    label: 'Industrial Material Handling Cart',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },

  // Vehicles & Intralogistics
  agv_cart: {
    file: 'pallet-jack-agv.glb',
    label: 'Autonomous Pallet Jack AGV',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  forklift: {
    file: 'forklift.glb',
    label: 'Counterbalance Forklift',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  pallet_jack: {
    file: 'pallet-jack.glb',
    label: 'Manual Hydraulic Pallet Jack',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },

  // Pallets
  pallet_wood_euro: {
    file: 'wooden-pallet.glb',
    label: 'Euro Wooden Pallet',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  pallet_wood_std: {
    file: 'wooden-pallet.glb',
    label: 'Standard Wooden Pallet',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  pallet_wood_heavy: {
    file: 'wooden-pallet.glb',
    label: 'Heavy Duty Wooden Pallet',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  pallet_plastic_euro: {
    file: 'wooden-pallet.glb',
    label: 'Euro Industrial Pallet',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  pallet_plastic_heavy: {
    file: 'wooden-pallet.glb',
    label: 'Heavy Industrial Pallet',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
  pallet_plastic_compact: {
    file: 'wooden-pallet.glb',
    label: 'Compact Industrial Pallet',
    license: 'CC0-1.0',
    tilingMode: 'single',
  },
};

/**
 * Curated realistic PBR-textured CC0 1.0 industrial worker characters (models/15-people).
 * Each model is authored facing +Z, so `baseYawDeg: 180` rotates workers to face -Z (toward their
 * assigned machine/line rather than away toward the south camera) when `rotationDeg === 0`.
 */
export const WORKER_GLB_CATALOG: readonly WorkerGlbSpec[] = [
  {
    file: 'person-factory-worker.glb',
    label: 'Factory Line Operator',
    license: 'CC0-1.0',
    baseYawDeg: 180,
  },
  {
    file: 'person-line-worker.glb',
    label: 'Maintenance & Line Worker',
    license: 'CC0-1.0',
    baseYawDeg: 180,
  },
  {
    file: 'person-warehouse-worker.glb',
    label: 'Warehouse & Assembly Technician',
    license: 'CC0-1.0',
    baseYawDeg: 180,
  },
  {
    file: 'person-engineer-character.glb',
    label: 'Industrial Engineer / Marshaller',
    license: 'CC0-1.0',
    baseYawDeg: 180,
  },
];

/** Complete deduplicated list of all 21 curated `.glb` assets expected in `public/models/`. */
export const ALL_CURATED_GLB_FILES: readonly string[] = Array.from(
  new Set([
    ...Object.values(EQUIPMENT_GLB_CATALOG)
      .filter((s): s is GlbAssetSpec => Boolean(s))
      .map((s) => s.file),
    ...WORKER_GLB_CATALOG.map((w) => w.file),
  ])
).sort();

/**
 * Resolves a `.glb` asset URL safely across Vite dev (`/`), GitHub Pages (`/MK-LineSim/`),
 * and Node unit tests (where `import.meta.env` may be undefined).
 */
export function resolveGlbModelUrl(filename: string, baseUrl?: string): string {
  const cleanFile = filename.replace(/^\/+/, '');
  const envBase =
    baseUrl ??
    ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/');
  const normalizedBase = envBase.endsWith('/') ? envBase : `${envBase}/`;
  return `${normalizedBase}models/${cleanFile}`;
}

/**
 * Returns the GLB asset spec for a `LayoutObject`, or `null` when procedural/custom rendering
 * should be preserved:
 * - Objects with a user-created Photo-to-3D `customModel` ALWAYS keep their custom model.
 * - Ultra-long conveyors (`length > maxTileLengthM`, default 18m) keep crisp procedural belts.
 */
export function getGlbSpecForEquipment(obj: LayoutObject): GlbAssetSpec | null {
  if (obj.customModel && (obj.customModel.parts?.length || obj.customModel.referencePhotoDataUrl)) {
    return null;
  }
  const spec = EQUIPMENT_GLB_CATALOG[obj.category];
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
  /** Local Y offset lifting the lowest vertex (`rawMin.y`) to exact y = 0.000m. */
  offsetY: number;
  /** Local Z offset centering the scaled & rotated model at z = 0. */
  offsetZ: number;
  /** Fitted height in meters after uniform scaling (used to position status beacons above roof). */
  fittedHeightM: number;
  /** Number of end-to-end tiles along X (1 for standard machines; >=1 for tiled conveyors). */
  tileCount: number;
  /** Distance in meters between consecutive tile centers along local X. */
  tileStepX: number;
}

/**
 * Pure math helper computing a strictly UNIFORM scale, auto-axis horizontal alignment,
 * horizontal centering, exact floor-lift (`y_min = 0.000m`), and optional end-to-end X tiling
 * for any GLB bounding box against target `Dimensions3D` (`length` along X, `width` along Z, `height` along Y).
 */
export function computeUniformFloorFit(
  rawMin: Vec3Like,
  rawMax: Vec3Like,
  targetDims: Dimensions3D,
  opts?: { tileAlongX?: boolean; maxTiles?: number }
): UniformFloorFitResult {
  const rawX = Math.max(1e-4, rawMax.x - rawMin.x);
  const rawY = Math.max(1e-4, rawMax.y - rawMin.y);
  const rawZ = Math.max(1e-4, rawMax.z - rawMin.z);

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

  const rawCenterX = (rawMin.x + rawMax.x) * 0.5;
  const rawCenterZ = (rawMin.z + rawMax.z) * 0.5;

  // Under rotation around Y by +PI/2: (x', z') = (z, -x)
  const rotatedCenterX = shouldRotate90 ? rawCenterZ : rawCenterX;
  const rotatedCenterZ = shouldRotate90 ? -rawCenterX : rawCenterZ;

  let scale: number;
  let tileCount = 1;
  let tileStepX = 0;

  if (opts?.tileAlongX) {
    // Conveyor tiling: scale uniformly to match belt width & height, then tile end-to-end along length L
    const maxTiles = opts.maxTiles ?? 8;
    const crossScale = Math.min(targetW / alignedZ, targetH / rawY);
    const singleTileLen = alignedX * crossScale;
    if (singleTileLen > 0.05 && targetL > singleTileLen * 1.25) {
      tileCount = Math.max(1, Math.min(maxTiles, Math.round(targetL / singleTileLen)));
      const perTileBudgetL = targetL / tileCount;
      // Keep uniform scale so tiles fit cleanly inside L without overlapping or stretching
      scale = Math.min(crossScale, perTileBudgetL / alignedX);
      tileStepX = alignedX * scale;
    } else {
      scale = Math.min(targetL / alignedX, targetW / alignedZ, targetH / rawY);
      tileCount = 1;
      tileStepX = 0;
    }
  } else {
    // Standard single machine: fit strictly within L × W footprint and allow up to 1.15× target height
    // so realistic tall presses / robots keep true proportions while never spilling into aisles
    scale = Math.min(targetL / alignedX, targetW / alignedZ, (targetH * 1.15) / rawY);
  }

  scale = Math.max(0.01, Math.min(50, Number.isFinite(scale) ? scale : 1));

  return {
    scale,
    yawRad,
    offsetX: -rotatedCenterX * scale,
    offsetY: -rawMin.y * scale,
    offsetZ: -rotatedCenterZ * scale,
    fittedHeightM: rawY * scale,
    tileCount,
    tileStepX,
  };
}

// ─── Runtime GLTF Singleton Loader & Cache ────────────────────────────────────

let sharedLoader: GLTFLoader | null = null;
const gltfCache = new Map<string, Promise<GLTF>>();

function getLoader(): GLTFLoader {
  if (!sharedLoader) {
    sharedLoader = new GLTFLoader();
  }
  return sharedLoader;
}

/**
 * Loads and caches a parsed `GLTF` once per URL so dozens of identical machines share the same
 * GPU geometries and textures with only one network fetch.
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

/**
 * Clones a cached GLTF scene with shared geometries/textures and per-instance cloned materials
 * (so heatmap tinting or hover effects on one machine never bleed onto sibling instances).
 */
function cloneGltfSceneForInstance(source: THREE.Object3D): THREE.Object3D {
  const cloned = source.clone(true);
  cloned.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (mesh.geometry) {
      mesh.geometry.userData.sharedGlbAsset = true;
    }
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => prepareInstanceMaterial(m));
    } else if (mesh.material) {
      mesh.material = prepareInstanceMaterial(mesh.material);
    }
  });
  return cloned;
}

function prepareInstanceMaterial(src: THREE.Material): THREE.Material {
  const cloned = src.clone();
  if (cloned instanceof THREE.MeshStandardMaterial) {
    cloned.envMapIntensity = Math.max(cloned.envMapIntensity ?? 1, 1.15);
  }
  return cloned;
}

/**
 * Builds a properly scaled, floor-aligned (`y_min = 0.000m`) 3D equipment visual group
 * from a loaded CC0 `.glb` asset, preserving the object's exact footprint & orientation.
 */
export function buildGlbEquipmentVisual(
  obj: LayoutObject,
  gltf: GLTF,
  spec: GlbAssetSpec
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
    maxTiles: 8,
  });

  const baseYawRad = ((spec.baseYawDeg ?? 0) * Math.PI) / 180;
  const totalYawRad = fit.yawRad + baseYawRad;

  if (fit.tileCount > 1 && fit.tileStepX > 0) {
    const totalSpan = (fit.tileCount - 1) * fit.tileStepX;
    for (let i = 0; i < fit.tileCount; i++) {
      const tileWrapper = new THREE.Group();
      const instance = cloneGltfSceneForInstance(gltf.scene);
      instance.scale.setScalar(fit.scale);
      instance.rotation.y = totalYawRad;
      instance.position.set(fit.offsetX, fit.offsetY, fit.offsetZ);
      tileWrapper.add(instance);
      tileWrapper.position.x = -totalSpan * 0.5 + i * fit.tileStepX;
      root.add(tileWrapper);
    }
  } else {
    const instance = cloneGltfSceneForInstance(gltf.scene);
    instance.scale.setScalar(fit.scale);
    instance.rotation.y = totalYawRad;
    instance.position.set(fit.offsetX, fit.offsetY, fit.offsetZ);
    root.add(instance);
  }

  root.userData.fittedHeightM = fit.fittedHeightM;
  root.userData.glbFile = spec.file;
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
  targetHeightM = 1.75
): GlbWorkerInstance {
  const root = new THREE.Group();
  root.name = '__visual_slot';

  const hasClips = (gltf.animations?.length ?? 0) > 0;
  const cloned = hasClips ? SkeletonUtils.clone(gltf.scene) : cloneGltfSceneForInstance(gltf.scene);
  if (hasClips) {
    cloned.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (mesh.geometry) {
        mesh.geometry.userData.sharedGlbAsset = true;
      }
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => prepareInstanceMaterial(m));
      } else if (mesh.material) {
        mesh.material = prepareInstanceMaterial(mesh.material);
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
