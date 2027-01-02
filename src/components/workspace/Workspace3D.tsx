import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Camera,
  Check,
  Crosshair,
  Eye,
  Flag,
  Footprints,
  Hand,
  MapPin,
  Maximize2,
  Minimize2,
  MousePointer2,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Timer,
  Truck,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import {
  AdminBuildingSpec,
  ThirdPersonEngineerRig,
  buildEquipmentGroup,
  buildFactoryEnvironmentGroup,
  buildFactoryStructuresGroup,
  buildFirstPersonHandsGroup,
  buildProductGroup,
  buildThirdPersonEngineerAvatar,
  buildWorkerGroup,
  disposeThreeObject,
  getAdminBuildingsForFactory,
} from '../../three/proceduralModels';
import { FactoryAudioEngine } from '../../three/factoryAudioEngine';
import {
  HUMAN_SPRINT_SPEED_MPS,
  HUMAN_WALK_SPEED_MPS,
  findSafeWalkSpawn,
  resolveWalkCollision,
} from '../../three/walkCollision';
import {
  DrivableForkliftRig,
  DrivableSemiTruckRig,
  ImmersiveDriveMode,
  VehicleCameraView,
  VehicleDriveState,
  buildArticulatedSemiTruckRig,
  buildDrivableForkliftRig,
  findSafeVehicleSpawn,
  forwardVectorFromYaw,
  stepForkliftDrive,
  stepSemiTrailerDrive,
} from '../../three/vehicleDrivePhysics';
import {
  CINEMA_GRADE_SHADER,
  CaptureLightingMode,
  DEFAULT_BLOOM_RADIUS,
  DEFAULT_BLOOM_THRESHOLD,
  DEFAULT_RENDER_SETTINGS,
  FactoryRenderSettings,
  FloorPbrTextureSet,
  HighBayLightingRig,
  LIGHTING_PRESETS,
  LightingPresetId,
  buildHighBayLightingRig,
  buildProceduralSkyDome,
  computeSkyPalette,
  computeSunPosition,
  createFactoryFloorPbrTextures,
  focalLengthMmToFovDeg,
  kelvinToRgbHex,
  resolveCaptureLightingSettings,
  resolveThreeToneMapping,
} from '../../three/factoryRenderStudio';
import {
  auditLoadedGlbMaterials,
  buildGlbEquipmentVisual,
  buildGlbFallbackMarker,
  buildGlbWorkerVisual,
  getGlbSpecForEquipment,
  getGlbSpecForWorkerIndex,
  getTemplateModelCoverageReport,
  loadCachedGltf,
  resolveGlbModelUrl,
} from '../../three/glbModelRegistry';
import {
  DEFAULT_PHOTO_OPTIONS,
  DEFAULT_VIDEO_OPTIONS,
  PhotoExportOptions,
  VIDEO_RESOLUTION_BASE,
  VideoCaptureTelemetry,
  VideoExportOptions,
  buildProjectOverlayMeta,
  compositeCinemaFrame,
  computeFrameIntervalStats,
  computeTargetFrameCount,
  downloadMediaFile,
  evaluateDirectorCameraPose,
  pickBestVideoMimeType,
  resolvePhotoDimensions,
  resolveVideoBitrateBps,
} from '../../three/cinemaRecorder';
import { WebCodecsVideoExporter } from '../../three/webCodecsVideoExporter';
import {
  RenderStudioPanel,
  RenderedPhotoPreview,
  RenderedVideoPreview,
} from './RenderStudioPanel';
import {
  CameraPreset,
  FactoryEnvironmentTheme,
  MachineRuntimeStatus,
  WorkerRuntimeStatus,
} from '../../types/project';
import { snapValue } from '../../utils/units';
import { getT } from '../../i18n/translations';
import {
  computeObjectHeatmapMetrics,
  HEATMAP_LEGEND_STOPS,
  resolveHeatmapActiveTimeSec,
} from '../../simulation/heatmap';

const EYE_HEIGHT_M = 1.68;
const STEP_LENGTH_M = 0.72;
/** Package 8 (Item 13): Maximum 3D objects supported in interactive Walkthrough mode. */
export const MAX_3D_WALKTHROUGH_OBJECTS = 600;

const STATUS_COLORS: Record<MachineRuntimeStatus, number> = {
  running: 0x16a34a,
  idle: 0x64748b,
  blocked: 0xd97706,
  starved: 0xca8a04,
  setup: 0x0284c7,
  down: 0xdc2626,
  maintenance: 0x7c3aed,
  unavailable: 0x94a3b8,
};

const WORKER_STATUS_COLORS: Record<WorkerRuntimeStatus, number> = {
  busy: 0x16a34a,
  walking: 0x2563eb,
  idle: 0x1d4ed8,
  break: 0x64748b,
  unavailable: 0x475569,
};

const isSoftwareGl = (() => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
})();

interface WalkHudStats {
  x: number;
  z: number;
  floor: number;
  isOutside: boolean;
  distanceM: number;
  steps: number;
  headingDeg: number;
  nearestName: string | null;
  nearestDistM: number | null;
  nearestStatus: MachineRuntimeStatus | null;
  nearestStageId: string | null;
  nearestStageName: string | null;
  laserLiveDistM: number | null;
}

type WalkToolMode = 'hands' | 'laser' | 'stopwatch';

export const Workspace3D: React.FC = () => {
  const rootContainerRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);

  const project = useAppStore((s) => s.project);
  const selection = useAppStore((s) => s.selection);
  const cameraPreset = useAppStore((s) => s.cameraPreset);
  const visualVariant = useAppStore((s) => s.visualVariant);
  const layersVisible = useAppStore((s) => s.layersVisible);
  const heatmapOverlayEnabled = useAppStore((s) => s.heatmapOverlayEnabled);
  const walkMode3D = useAppStore((s) => s.walkMode3D);
  const setWalkMode3D = useAppStore((s) => s.setWalkMode3D);
  const factoryEnvironment = useAppStore((s) => s.factoryEnvironment);
  const setFactoryEnvironment = useAppStore((s) => s.setFactoryEnvironment);
  const walkAudioEnabled = useAppStore((s) => s.walkAudioEnabled);
  const toggleWalkAudio = useAppStore((s) => s.toggleWalkAudio);
  const commitProjectEdit = useAppStore((s) => s.commitProjectEdit);
  const setToast = useAppStore((s) => s.setToast);
  const theme = useAppStore((s) => s.theme);
  const language = useAppStore((s) => s.language);
  const simSnapshot = useAppStore((s) => s.simSnapshot);
  const customEquipment = useAppStore((s) => s.customEquipment);
  const t = getT(language);
  const isAr = language === 'ar';

  const [walkStats, setWalkStats] = useState<WalkHudStats>({
    x: 2,
    z: 2,
    floor: 1,
    isOutside: false,
    distanceM: 0,
    steps: 0,
    headingDeg: 0,
    nearestName: null,
    nearestDistM: null,
    nearestStatus: null,
    nearestStageId: null,
    nearestStageName: null,
    laserLiveDistM: null,
  });

  const [walkTool, setWalkTool] = useState<WalkToolMode>('hands');
  const [walkMenuOpen, setWalkMenuOpen] = useState(false);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [freeMouseLook, setFreeMouseLook] = useState(true);
  const [, setPointerLocked] = useState(false);
  const [grabbedLabel, setGrabbedLabel] = useState<string | null>(null);
  const [laserMeasure, setLaserMeasure] = useState<{
    pointA: { x: number; y: number; z: number } | null;
    pointB: { x: number; y: number; z: number } | null;
    distM: number | null;
    dx: number;
    dy: number;
    dz: number;
  }>({ pointA: null, pointB: null, distM: null, dx: 0, dy: 0, dz: 0 });
  const [stopwatch, setStopwatch] = useState<{
    running: boolean;
    elapsedSec: number;
    laps: number[];
  }>({ running: false, elapsedSec: 0, laps: [] });
  const [joystickKnob, setJoystickKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [lookKnob, setLookKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Vehicle Driving Mode (Walk / Diesel Forklift / Articulated Semi-Trailer Truck)
  const [driveMode, setDriveMode] = useState<ImmersiveDriveMode>('walk');
  const [vehicleCamView, setVehicleCamView] = useState<VehicleCameraView>('cab');
  // Walk Camera Perspective: First-Person (realistic engineer arms) or Third-Person (GTA chase cam)
  const [walkCamView, setWalkCamView] = useState<'first_person' | 'third_person'>('first_person');
  const [walkCamDistanceM, setWalkCamDistanceM] = useState<number>(4.2);
  const [vehicleHud, setVehicleHud] = useState<{
    speedKmh: number;
    gear: 'R' | 'N' | 'D';
    forkHeightM: number;
    articulationDeg: number;
    nearestDockDistM: number | null;
    nearestDockLabel: string | null;
  }>({
    speedKmh: 0,
    gear: 'N',
    forkHeightM: 0.22,
    articulationDeg: 0,
    nearestDockDistM: null,
    nearestDockLabel: null,
  });

  // Render, Lighting & Cinema Photo/Video Studio State
  const [renderStudioOpen, setRenderStudioOpen] = useState(false);
  const [renderSettings, setRenderSettings] = useState<FactoryRenderSettings>(() => ({
    ...DEFAULT_RENDER_SETTINGS,
  }));
  const [photoOptions, setPhotoOptions] = useState<PhotoExportOptions>(() => ({ ...DEFAULT_PHOTO_OPTIONS }));
  const [isRenderingPhoto, setIsRenderingPhoto] = useState(false);
  const [lastRenderedPhoto, setLastRenderedPhoto] = useState<RenderedPhotoPreview | null>(null);
  const [videoOptions, setVideoOptions] = useState<VideoExportOptions>(() => ({ ...DEFAULT_VIDEO_OPTIONS }));
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [recordingProgressPct, setRecordingProgressPct] = useState(0);
  const [recordingFramesRendered, setRecordingFramesRendered] = useState(0);
  const [recordingTargetFrames, setRecordingTargetFrames] = useState(0);
  const [lastRenderedVideo, setLastRenderedVideo] = useState<RenderedVideoPreview | null>(null);
  const [glbLoadFailures, setGlbLoadFailures] = useState<
    Array<{ id: string; name: string; url: string }>
  >([]);

  const renderSettingsRef = useRef<FactoryRenderSettings>(renderSettings);
  renderSettingsRef.current = renderSettings;

  // Refs for stable WebGL loop
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const rimLightRef = useRef<THREE.DirectionalLight | null>(null);
  const composerRef = useRef<EffectComposer | null>(null);
  const bloomPassRef = useRef<UnrealBloomPass | null>(null);
  const gradePassRef = useRef<ShaderPass | null>(null);
  const lightingGroupRef = useRef<THREE.Group | null>(null);
  const skyDomeRef = useRef<THREE.Mesh | null>(null);
  const highBayRigRef = useRef<HighBayLightingRig | null>(null);
  const floorTexturesRef = useRef<FloorPbrTextureSet | null>(null);
  const gridHelperRef = useRef<THREE.GridHelper | null>(null);
  const zoneMeshesRef = useRef<THREE.Mesh[]>([]);
  const workerBadgesRef = useRef<THREE.Mesh[]>([]);
  const audioRef = useRef<FactoryAudioEngine | null>(null);
  const adminSpecsRef = useRef<AdminBuildingSpec[]>([]);

  const videoSessionRef = useRef<{
    active: boolean;
    deterministicMode: boolean;
    stopNow: () => void;
    abortNow: () => void;
  } | null>(null);

  const factoryGroupRef = useRef<THREE.Group | null>(null);
  const objectsGroupRef = useRef<THREE.Group | null>(null);
  const workersGroupRef = useRef<THREE.Group | null>(null);
  const productsGroupRef = useRef<THREE.Group | null>(null);
  const flowGroupRef = useRef<THREE.Group | null>(null);
  const selectionBoxRef = useRef<THREE.BoxHelper | null>(null);

  const handsRigRef = useRef<ReturnType<typeof buildFirstPersonHandsGroup> | null>(null);
  const engineerAvatarRef = useRef<ThirdPersonEngineerRig | null>(null);
  const avatarYawRef = useRef<number>(0);
  const forkliftRigRef = useRef<DrivableForkliftRig | null>(null);
  const semiTruckRigRef = useRef<DrivableSemiTruckRig | null>(null);
  const vehicleStateRef = useRef<VehicleDriveState | null>(null);
  const driveModeRef = useRef<ImmersiveDriveMode>(driveMode);
  driveModeRef.current = driveMode;
  const vehicleCamViewRef = useRef<VehicleCameraView>(vehicleCamView);
  vehicleCamViewRef.current = vehicleCamView;
  const walkCamViewRef = useRef<'first_person' | 'third_person'>(walkCamView);
  walkCamViewRef.current = walkCamView;
  const walkCamDistanceRef = useRef<number>(walkCamDistanceM);
  walkCamDistanceRef.current = walkCamDistanceM;
  const mobileForkDeltaRef = useRef<number>(0);

  const laserGroupRef = useRef<THREE.Group | null>(null);
  const laserDotRef = useRef<THREE.Mesh | null>(null);
  const laserLiveHitRef = useRef<THREE.Vector3 | null>(null);
  const grabbedRef = useRef<{
    kind: 'object' | 'sample';
    objectId?: string;
    label: string;
    mesh: THREE.Group;
  } | null>(null);

  const objectMeshMap = useRef<
    Map<string, { group: THREE.Group; beacon?: THREE.Mesh; heatmapPad?: THREE.Mesh }>
  >(new Map());
  const workerMeshMap = useRef<Map<string, { group: THREE.Group; vest: THREE.Mesh }>>(new Map());
  const workerMixersRef = useRef<
    Map<string, { mixer: THREE.AnimationMixer; setState: (status: WorkerRuntimeStatus) => void }>
  >(new Map());
  const productMeshMap = useRef<Map<string, THREE.Group>>(new Map());

  const targetCamPos = useRef<THREE.Vector3 | null>(null);
  const targetOrbitCenter = useRef<THREE.Vector3 | null>(null);

  const walkToolRef = useRef<WalkToolMode>(walkTool);
  walkToolRef.current = walkTool;
  const freeMouseLookRef = useRef<boolean>(freeMouseLook);
  freeMouseLookRef.current = freeMouseLook;
  const stopwatchRunningRef = useRef<boolean>(stopwatch.running);
  stopwatchRunningRef.current = stopwatch.running;
  const joystickVecRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    active: boolean;
    centerX: number;
    centerY: number;
    moved: boolean;
  }>({
    pointerId: -1,
    x: 0,
    y: 0,
    active: false,
    centerX: 0,
    centerY: 0,
    moved: false,
  });
  const lookPadRef = useRef<{
    pointerId: number;
    active: boolean;
    centerX: number;
    centerY: number;
    lastX: number;
    lastY: number;
  }>({
    pointerId: -1,
    active: false,
    centerX: 0,
    centerY: 0,
    lastX: 0,
    lastY: 0,
  });

  // First-person walkthrough live state (mutated inside animation loop for zero React overhead)
  const walkRef = useRef({
    x: 2,
    y: 0,
    targetY: 0,
    currentFloor: 1,
    z: 2,
    yaw: 0,
    pitch: -0.05,
    bobPhase: 0,
    lastStepHalfCycle: 0,
    distanceM: 0,
    lastHudSyncMs: 0,
    keys: {
      forward: false,
      backward: false,
      left: false,
      right: false,
      turnLeft: false,
      turnRight: false,
      sprint: false,
      forkUp: false,
      forkDown: false,
      handbrake: false,
    },
    lookDragging: false,
    lastMouseX: -1,
    lastMouseY: -1,
  });

  const storeRef = useRef(useAppStore.getState());
  storeRef.current = useAppStore.getState();

  // Initialize Three.js once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = Math.max(200, container.clientWidth);
    const height = Math.max(200, container.clientHeight);

    const fL = storeRef.current.project.factory.lengthM;
    const fW = storeRef.current.project.factory.widthM;
    const initSpan = Math.max(fL, fW);

    const scene = new THREE.Scene();
    const bgHex = storeRef.current.theme === 'dark' ? 0x0b0f17 : 0x93c5fd;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, Math.min(0.0024, 0.25 / Math.max(40, initSpan)));

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.2, Math.max(1200, initSpan * 6));
    camera.position.set(fL * 0.5, Math.max(16, initSpan * 0.65), fW + initSpan * 0.45);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      preserveDrawingBuffer: true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.setAttribute('data-linesim-3d', 'true');
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    // Procedural Studio Environment on hardware GPUs (skipped on Software GL to prevent
    // multi-second CPU PMREM baking & per-fragment IBL stalls across 100+ GLB meshes).
    let envTex: THREE.Texture | null = null;
    if (!isSoftwareGl) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      pmrem.dispose();
    }

    // 3-point lighting rig (sun-aligned key light + skylight hemisphere + cool rim)
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x334155, 0.78);
    scene.add(hemi);
    hemiLightRef.current = hemi;

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.45);
    const initShadowHalf = Math.min(200, Math.max(35, initSpan * 0.75));
    keyLight.position.set(fL * 0.8 + initSpan * 0.35, Math.max(40, initSpan * 0.55), fW * 0.15 - initSpan * 0.3);
    keyLight.target.position.set(fL / 2, 0, fW / 2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.left = -initShadowHalf;
    keyLight.shadow.camera.right = initShadowHalf;
    keyLight.shadow.camera.top = initShadowHalf;
    keyLight.shadow.camera.bottom = -initShadowHalf;
    keyLight.shadow.camera.far = Math.max(300, initSpan * 3.2);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.025;
    scene.add(keyLight);
    scene.add(keyLight.target);
    keyLightRef.current = keyLight;

    const rimLight = new THREE.DirectionalLight(0xbfdbfe, 0.52);
    rimLight.position.set(-18, 18, -15);
    scene.add(rimLight);
    rimLightRef.current = rimLight;

    // GPU Post-Processing Pipeline (Bloom + Filmic Color Grade + Vignette + Output) — bypassed on Software GL so headless tests keep peak FPS
    let composer: EffectComposer | null = null;
    if (!isSoftwareGl) {
      try {
        composer = new EffectComposer(renderer);
        composer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        composer.setSize(width, height);
        const renderPass = new RenderPass(scene, camera);
        const bloomPass = new UnrealBloomPass(
          new THREE.Vector2(width, height),
          renderSettingsRef.current.bloomStrength,
          DEFAULT_BLOOM_RADIUS,
          DEFAULT_BLOOM_THRESHOLD
        );
        const gradePass = new ShaderPass(CINEMA_GRADE_SHADER);
        const outputPass = new OutputPass();
        composer.addPass(renderPass);
        composer.addPass(bloomPass);
        composer.addPass(gradePass);
        composer.addPass(outputPass);
        composerRef.current = composer;
        bloomPassRef.current = bloomPass;
        gradePassRef.current = gradePass;
      } catch {
        composer = null;
      }
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = 3;
    controls.maxDistance = Math.max(200, initSpan * 2.6);
    controls.target.set(fL / 2, 0.6, fW / 2);
    controls.update();

    controls.addEventListener('start', () => {
      targetCamPos.current = null;
      targetOrbitCenter.current = null;
    });

    const lightingGroup = new THREE.Group();
    const factoryGroup = new THREE.Group();
    const objectsGroup = new THREE.Group();
    const workersGroup = new THREE.Group();
    const productsGroup = new THREE.Group();
    const flowGroup = new THREE.Group();
    const laserGroup = new THREE.Group();

    // VR-ready camera rig: add camera to scene so First-Person Hands & tools follow head smoothly
    scene.add(camera);
    const handsRig = buildFirstPersonHandsGroup();
    handsRig.group.visible = false;
    camera.add(handsRig.group);

    // Articulated 3rd-Person Engineer Avatar for GTA-style follow camera
    const engineerAvatar = buildThirdPersonEngineerAvatar();
    engineerAvatar.root.visible = false;
    scene.add(engineerAvatar.root);

    // Drivable Diesel Forklift & Articulated 13.6m Semi-Trailer rigs (hidden unless driving)
    const forkliftRig = buildDrivableForkliftRig();
    forkliftRig.root.visible = false;
    scene.add(forkliftRig.root);
    const semiTruckRig = buildArticulatedSemiTruckRig();
    semiTruckRig.root.visible = false;
    scene.add(semiTruckRig.root);

    // Live glowing red laser hit-dot reticle
    const laserDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xff1e1e })
    );
    laserDot.visible = false;
    scene.add(laserDot);

    scene.add(lightingGroup, factoryGroup, objectsGroup, workersGroup, productsGroup, flowGroup, laserGroup);

    const audio = new FactoryAudioEngine();
    audioRef.current = audio;

    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    controlsRef.current = controls;
    lightingGroupRef.current = lightingGroup;
    factoryGroupRef.current = factoryGroup;
    objectsGroupRef.current = objectsGroup;
    workersGroupRef.current = workersGroup;
    productsGroupRef.current = productsGroup;
    flowGroupRef.current = flowGroup;
    handsRigRef.current = handsRig;
    engineerAvatarRef.current = engineerAvatar;
    forkliftRigRef.current = forkliftRig;
    semiTruckRigRef.current = semiTruckRig;
    laserGroupRef.current = laserGroup;
    laserDotRef.current = laserDot;

    // Diagnostic inspection hook for close-up material/lighting verification
    (window as unknown as {
      __mkLineSimInspect?: {
        setCamera: (px: number, py: number, pz: number, tx: number, ty: number, tz: number) => void;
        setNeutralLighting: (enabled: boolean) => void;
        renderNow: () => void;
        getWalkState: () => { x: number; y: number; z: number; yaw: number; view: string; dist: number };
      };
    }).__mkLineSimInspect = {
      setCamera: (px, py, pz, tx, ty, tz) => {
        targetCamPos.current = null;
        targetOrbitCenter.current = null;
        camera.position.set(px, py, pz);
        controls.target.set(tx, ty, tz);
        camera.lookAt(tx, ty, tz);
        controls.update();
        camera.updateMatrixWorld();
      },
      setNeutralLighting: (enabled) => {
        if (enabled) {
          renderer.toneMapping = THREE.NeutralToneMapping;
          renderer.toneMappingExposure = 0.95;
          keyLight.color.setHex(0xffffff);
          keyLight.intensity = 1.05;
          hemi.color.setHex(0xffffff);
          hemi.groundColor.setHex(0x64748b);
          hemi.intensity = 0.65;
          rimLight.color.setHex(0xf1f5f9);
          rimLight.intensity = 0.45;
        } else {
          const rs = renderSettingsRef.current;
          renderer.toneMapping = resolveThreeToneMapping(rs.toneMapping);
          renderer.toneMappingExposure = rs.exposure;
          keyLight.intensity = rs.sunIntensity;
          hemi.intensity = rs.ambientIntensity;
        }
      },
      renderNow: () => {
        if (!isSoftwareGl && composerRef.current && renderSettingsRef.current.quality !== 'performance') {
          composerRef.current.render();
        } else {
          renderer.render(scene, camera);
        }
      },
      getWalkState: () => ({
        x: walkRef.current.x,
        y: walkRef.current.y,
        z: walkRef.current.z,
        yaw: walkRef.current.yaw,
        view: walkCamViewRef.current,
        dist: walkCamDistanceRef.current,
      }),
    };

    // Register 3D PNG capture hook (uses post-processing pipeline when active)
    storeRef.current.register3DCapture(() => {
      if (!isSoftwareGl && composerRef.current && renderSettingsRef.current.quality !== 'performance') {
        composerRef.current.render();
      } else {
        renderer.render(scene, camera);
      }
      return renderer.domElement.toDataURL('image/png');
    });

    // Pointer raycasting & floor-plane drag
    const raycaster = new THREE.Raycaster();
    const centerNdc = new THREE.Vector2(0, 0);
    const pointer = new THREE.Vector2();
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();

    let draggingId: string | null = null;
    let dragKind: 'object' | 'worker' | null = null;
    let dragOffsetX = 0;
    let dragOffsetZ = 0;
    let didDragMove = false;
    let canvasLookPointerId = -1;

    const updatePointer = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const findEntityRoot = (obj: THREE.Object3D | null): { kind: 'object' | 'worker'; id: string } | null => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur.userData?.entityKind && cur.userData?.entityId) {
          return { kind: cur.userData.entityKind, id: cur.userData.entityId };
        }
        cur = cur.parent;
      }
      return null;
    };

    const onPointerLockChange = () => {
      setPointerLocked(document.pointerLockElement === renderer.domElement);
    };
    const onFullscreenChange = () => {
      setNativeFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('pointerlockchange', onPointerLockChange);
    document.addEventListener('fullscreenchange', onFullscreenChange);

    const onPointerDown = (ev: PointerEvent) => {
      if (storeRef.current.walkMode3D) {
        if (storeRef.current.walkAudioEnabled) {
          audio.start();
        }
        if (ev.pointerId === joystickVecRef.current.pointerId || ev.pointerId === lookPadRef.current.pointerId) {
          return;
        }
        if (ev.button === 0 || ev.pointerType === 'touch') {
          canvasLookPointerId = ev.pointerId;
          walkRef.current.lookDragging = true;
          walkRef.current.lastMouseX = ev.clientX;
          walkRef.current.lastMouseY = ev.clientY;
          // In desktop mode, clicking the 3D canvas engages true FPS Pointer Lock (safe in iframes)
          if (ev.pointerType === 'mouse' && document.pointerLockElement !== renderer.domElement && renderer.domElement.requestPointerLock) {
            try {
              const maybePromise = renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
              maybePromise?.catch?.(() => {});
            } catch {
              // Hover free-look still works seamlessly
            }
          }
        }
        return;
      }
      if (ev.button !== 0) return;
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      const targets = [...objectsGroup.children, ...workersGroup.children];
      const hits = raycaster.intersectObjects(targets, true);
      if (hits.length > 0) {
        const found = findEntityRoot(hits[0].object);
        if (found) {
          storeRef.current.selectItem(found.kind, found.id, ev.shiftKey);
          const proj = storeRef.current.project;
          if (found.kind === 'object') {
            const lo = proj.layoutObjects.find((o) => o.id === found.id);
            if (lo && !lo.rendering.locked && raycaster.ray.intersectPlane(floorPlane, hitPoint)) {
              draggingId = found.id;
              dragKind = 'object';
              dragOffsetX = lo.geometry.position.x - hitPoint.x;
              dragOffsetZ = lo.geometry.position.z - hitPoint.z;
              didDragMove = false;
              controls.enabled = false;
            }
          } else if (found.kind === 'worker') {
            const w = proj.workers.find((wk) => wk.id === found.id);
            if (w && raycaster.ray.intersectPlane(floorPlane, hitPoint)) {
              draggingId = found.id;
              dragKind = 'worker';
              dragOffsetX = w.position.x - hitPoint.x;
              dragOffsetZ = w.position.z - hitPoint.z;
              didDragMove = false;
              controls.enabled = false;
            }
          }
          return;
        }
      }
      if (!ev.shiftKey) {
        storeRef.current.clearSelection();
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (storeRef.current.walkMode3D) {
        // Ignore pointers captured by the Left Walk Joystick or Right Look Pad
        if (ev.pointerId === joystickVecRef.current.pointerId || ev.pointerId === lookPadRef.current.pointerId) {
          return;
        }
        const w = walkRef.current;
        if (document.pointerLockElement === renderer.domElement) {
          // True FPS Pointer Lock: move mouse freely left/right/up/down without clicking!
          w.yaw -= ev.movementX * 0.0028;
          w.pitch = Math.max(-1.18, Math.min(1.18, w.pitch - ev.movementY * 0.0024));
        } else if (w.lookDragging && (canvasLookPointerId === -1 || ev.pointerId === canvasLookPointerId)) {
          const dx = ev.clientX - w.lastMouseX;
          const dy = ev.clientY - w.lastMouseY;
          w.lastMouseX = ev.clientX;
          w.lastMouseY = ev.clientY;
          w.yaw -= dx * 0.0052;
          w.pitch = Math.max(-1.18, Math.min(1.18, w.pitch - dy * 0.0042));
        } else if (freeMouseLookRef.current && ev.pointerType === 'mouse') {
          // Free Hover Look: move mouse over the 3D viewport to look around WITHOUT holding click!
          const rect = renderer.domElement.getBoundingClientRect();
          const inside =
            ev.clientX >= rect.left &&
            ev.clientX <= rect.right &&
            ev.clientY >= rect.top &&
            ev.clientY <= rect.bottom;
          if (inside) {
            if (w.lastMouseX >= 0 && w.lastMouseY >= 0) {
              const dx = ev.clientX - w.lastMouseX;
              const dy = ev.clientY - w.lastMouseY;
              if (Math.abs(dx) < 120 && Math.abs(dy) < 120) {
                w.yaw -= dx * 0.0042;
                w.pitch = Math.max(-1.12, Math.min(1.12, w.pitch - dy * 0.003));
              }
            }
            w.lastMouseX = ev.clientX;
            w.lastMouseY = ev.clientY;
          } else {
            w.lastMouseX = -1;
            w.lastMouseY = -1;
          }
        }
        return;
      }
      if (!draggingId || !dragKind) return;
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      if (raycaster.ray.intersectPlane(floorPlane, hitPoint)) {
        const proj = storeRef.current.project;
        const nx = snapValue(
          Math.max(0.4, Math.min(proj.factory.lengthM - 0.4, hitPoint.x + dragOffsetX)),
          proj.factory.gridSizeM,
          proj.factory.snapToGrid
        );
        const nz = snapValue(
          Math.max(0.4, Math.min(proj.factory.widthM - 0.4, hitPoint.z + dragOffsetZ)),
          proj.factory.gridSizeM,
          proj.factory.snapToGrid
        );
        didDragMove = true;
        if (dragKind === 'object') {
          const curObj = proj.layoutObjects.find((o) => o.id === draggingId);
          if (curObj) {
            storeRef.current.updateLayoutObject(
              draggingId,
              { geometry: { ...curObj.geometry, position: { ...curObj.geometry.position, x: nx, z: nz } } },
              true
            );
          }
        } else if (dragKind === 'worker') {
          storeRef.current.updateWorker(
            draggingId,
            { position: { x: nx, y: 0, z: nz } },
            true
          );
        }
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (walkRef.current.lookDragging && (canvasLookPointerId === -1 || ev.pointerId === canvasLookPointerId)) {
        walkRef.current.lookDragging = false;
        canvasLookPointerId = -1;
      }
      if (draggingId) {
        draggingId = null;
        dragKind = null;
        if (!storeRef.current.walkMode3D) {
          controls.enabled = true;
        }
        if (didDragMove) {
          storeRef.current.saveCurrentProject();
        }
      }
    };

    const resolveWalkKeyAction = (ev: KeyboardEvent): string => {
      if (ev.code) return ev.code;
      const lower = (ev.key || '').toLowerCase();
      if (lower === 'w' || lower === 'ص') return 'KeyW';
      if (lower === 's' || lower === 'س') return 'KeyS';
      if (lower === 'a' || lower === 'ش') return 'KeyA';
      if (lower === 'd' || lower === 'ي') return 'KeyD';
      if (lower === 'v' || lower === 'ر') return 'KeyV';
      if (lower === 'q' || lower === 'ض') return 'KeyQ';
      if (lower === 'e' || lower === 'ث') return 'KeyE';
      return ev.key;
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (!storeRef.current.walkMode3D) return;
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (storeRef.current.walkAudioEnabled) audio.start();
      const k = walkRef.current.keys;
      const code = resolveWalkKeyAction(ev);
      switch (code) {
        case 'KeyW':
        case 'ArrowUp':
          k.forward = true;
          ev.preventDefault();
          break;
        case 'KeyS':
        case 'ArrowDown':
          k.backward = true;
          ev.preventDefault();
          break;
        case 'KeyA':
          k.left = true;
          ev.preventDefault();
          break;
        case 'KeyD':
          k.right = true;
          ev.preventDefault();
          break;
        case 'ArrowLeft':
          k.turnLeft = true;
          ev.preventDefault();
          break;
        case 'KeyQ':
          if (driveModeRef.current === 'forklift') {
            k.forkDown = true;
          } else {
            k.turnLeft = true;
          }
          ev.preventDefault();
          break;
        case 'ArrowRight':
          k.turnRight = true;
          ev.preventDefault();
          break;
        case 'KeyE':
          if (driveModeRef.current === 'forklift') {
            k.forkUp = true;
          } else if (driveModeRef.current === 'walk') {
            window.dispatchEvent(new CustomEvent('mk-walk-grab'));
          }
          ev.preventDefault();
          break;
        case 'KeyH':
          if (driveModeRef.current === 'semi_trailer') {
            audio.playTruckAirHorn(0.8);
            ev.preventDefault();
          } else if (driveModeRef.current === 'forklift') {
            audio.playForkliftHorn(0.75);
            ev.preventDefault();
          }
          break;
        case 'KeyV':
          if (driveModeRef.current !== 'walk') {
            setVehicleCamView((prev) => (prev === 'cab' ? 'chase' : 'cab'));
          } else {
            setWalkCamView((prev) => (prev === 'first_person' ? 'third_person' : 'first_person'));
          }
          ev.preventDefault();
          break;
        case 'KeyL':
          if (driveModeRef.current === 'walk') {
            setWalkTool((prev) => (prev === 'laser' ? 'hands' : 'laser'));
            ev.preventDefault();
          }
          break;
        case 'KeyT':
          if (driveModeRef.current === 'walk') {
            setWalkTool((prev) => (prev === 'stopwatch' ? 'hands' : 'stopwatch'));
            ev.preventDefault();
          }
          break;
        case 'Space':
          if (driveModeRef.current !== 'walk') {
            k.handbrake = true;
            ev.preventDefault();
          } else if (walkToolRef.current === 'laser') {
            window.dispatchEvent(new CustomEvent('mk-walk-laser-mark'));
            ev.preventDefault();
          } else if (walkToolRef.current === 'stopwatch') {
            window.dispatchEvent(new CustomEvent('mk-walk-stopwatch-lap'));
            ev.preventDefault();
          }
          break;
        case 'PageUp':
          window.dispatchEvent(new CustomEvent('mk-walk-floor-delta', { detail: 1 }));
          ev.preventDefault();
          break;
        case 'PageDown':
          window.dispatchEvent(new CustomEvent('mk-walk-floor-delta', { detail: -1 }));
          ev.preventDefault();
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          k.sprint = true;
          break;
        case 'Escape':
          if (document.pointerLockElement === renderer.domElement) {
            document.exitPointerLock?.();
          }
          storeRef.current.setWalkMode3D(false);
          break;
      }
    };

    const onKeyUp = (ev: KeyboardEvent) => {
      const k = walkRef.current.keys;
      const code = resolveWalkKeyAction(ev);
      switch (code) {
        case 'KeyW':
        case 'ArrowUp':
          k.forward = false;
          break;
        case 'KeyS':
        case 'ArrowDown':
          k.backward = false;
          break;
        case 'KeyA':
          k.left = false;
          break;
        case 'KeyD':
          k.right = false;
          break;
        case 'ArrowLeft':
          k.turnLeft = false;
          break;
        case 'KeyQ':
          k.turnLeft = false;
          k.forkDown = false;
          break;
        case 'KeyE':
          k.forkUp = false;
          break;
        case 'ArrowRight':
          k.turnRight = false;
          break;
        case 'Space':
          k.handbrake = false;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          k.sprint = false;
          break;
      }
    };

    const clearWalkKeysOnBlur = () => {
      const k = walkRef.current.keys;
      k.forward = false;
      k.backward = false;
      k.left = false;
      k.right = false;
      k.turnLeft = false;
      k.turnRight = false;
      k.sprint = false;
      k.forkUp = false;
      k.forkDown = false;
      k.handbrake = false;
    };

    // GTA-style smooth camera distance wheel zoom during Walk Mode
    const onWalkWheel = (ev: WheelEvent) => {
      if (!storeRef.current.walkMode3D || driveModeRef.current !== 'walk') return;
      ev.preventDefault();
      const step = ev.deltaY > 0 ? 0.55 : -0.55;
      if (walkCamViewRef.current === 'first_person') {
        if (step > 0) {
          setWalkCamView('third_person');
          setWalkCamDistanceM(3.0);
        }
      } else {
        const nextDist = walkCamDistanceRef.current + step;
        if (nextDist < 2.0) {
          setWalkCamView('first_person');
          setWalkCamDistanceM(4.2);
        } else {
          setWalkCamDistanceM(Math.min(10.5, Math.max(2.2, Number(nextDist.toFixed(2)))));
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('wheel', onWalkWheel, { passive: false });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearWalkKeysOnBlur);

    // ResizeObserver for split-pane / responsive resizing
    const ro = new ResizeObserver(() => {
      if (!container) return;
      const cw = Math.max(100, container.clientWidth);
      const ch = Math.max(100, container.clientHeight);
      camera.aspect = cw / ch;
      camera.updateProjectionMatrix();
      renderer.setSize(cw, ch);
      if (composerRef.current) {
        composerRef.current.setSize(cw, ch);
      }
    });
    ro.observe(container);

    // Animation loop (paced for software GL if needed)
    let frameId = 0;
    let disposed = false;
    const timer = new THREE.Timer();
    timer.connect(document);
    let lastTickPerfMs = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 75);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const walkEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    const gtaCamDesired = new THREE.Vector3();
    const gtaLookTarget = new THREE.Vector3();

    function tick() {
      if (disposed) return;
      timer.update();
      const nowTickMs = performance.now();
      const perfDelta = Math.min(0.1, Math.max(0.004, (nowTickMs - lastTickPerfMs) / 1000));
      lastTickPerfMs = nowTickMs;
      const rawTimerDelta = timer.getDelta();
      const delta = Math.min(0.1, rawTimerDelta > 1e-5 ? rawTimerDelta : perfDelta);

      // Advance live DES clock if running
      const st = storeRef.current;
      if (st.simSnapshot.status === 'running') {
        st.tickSimulation(delta);
      }

      if (st.walkMode3D) {
        const activeDrive = driveModeRef.current;
        const w = walkRef.current;
        const k = w.keys;
        const joy = joystickVecRef.current;

        if (activeDrive === 'forklift' || activeDrive === 'semi_trailer') {
          handsRig.group.visible = false;
          engineerAvatar.root.visible = false;
          laserDot.visible = false;
          const isTruck = activeDrive === 'semi_trailer';
          let v = vehicleStateRef.current;
          if (!v || v.mode !== activeDrive) {
            v = findSafeVehicleSpawn(activeDrive, st.project.factory, st.project.layoutObjects, w.x, w.z);
            vehicleStateRef.current = v;
          }

          const throttle = Math.max(-1, Math.min(1, (k.forward ? 1 : 0) - (k.backward ? 1 : 0) + (joy.active ? -joy.y : 0)));
          const steer = Math.max(-1, Math.min(1, (k.right || k.turnRight ? 1 : 0) - (k.left || k.turnLeft ? 1 : 0) + (joy.active ? joy.x : 0)));
          const forkDelta = (k.forkUp ? 1 : 0) - (k.forkDown ? 1 : 0) + mobileForkDeltaRef.current;

          const prevX = v.x;
          const prevZ = v.z;
          v = isTruck
            ? stepSemiTrailerDrive(
                v,
                { throttle, steer, handbrake: k.handbrake },
                delta,
                st.project.factory,
                st.project.layoutObjects,
                st.factoryEnvironment !== 'open_daylight'
              )
            : stepForkliftDrive(
                v,
                { throttle, steer, handbrake: k.handbrake, forkDelta },
                delta,
                st.project.factory,
                st.project.layoutObjects,
                st.factoryEnvironment !== 'open_daylight'
              );
          vehicleStateRef.current = v;
          w.x = v.x;
          w.z = v.z;
          w.distanceM += Math.hypot(v.x - prevX, v.z - prevZ);

          // Update 3D vehicle rigs
          forkliftRig.root.visible = !isTruck;
          semiTruckRig.root.visible = isTruck;

          const { fx, fz } = forwardVectorFromYaw(v.yaw);
          if (!isTruck) {
            forkliftRig.root.position.set(v.x, 0, v.z);
            forkliftRig.root.rotation.y = v.yaw;
            forkliftRig.carriage.position.y = v.forkHeightM;
            forkliftRig.steeringWheel.rotation.y = v.steerAngleRad * 2.2;
            const beaconMat = forkliftRig.beacon.material as THREE.MeshStandardMaterial;
            if (beaconMat?.emissiveIntensity !== undefined) {
              beaconMat.emissiveIntensity = 1.0 + Math.sin(performance.now() * 0.012) * 0.8;
            }
          } else {
            semiTruckRig.tractorGroup.position.set(v.x, 0, v.z);
            semiTruckRig.tractorGroup.rotation.y = v.yaw;
            semiTruckRig.steeringWheel.rotation.y = v.steerAngleRad * 3.0;
            // Fifth-wheel kingpin sits 1.4m behind tractor center (-fx*1.4, -fz*1.4)
            semiTruckRig.trailerGroup.position.set(v.x - fx * 1.4, 0, v.z - fz * 1.4);
            semiTruckRig.trailerGroup.rotation.y = v.trailerYaw;
          }

          // Camera positioning: 1st-Person Cab OR 3rd-Person Chase View
          const camView = vehicleCamViewRef.current;
          if (camView === 'cab') {
            // Smoothly pull look yaw toward vehicle heading when moving so driving feels natural
            if (Math.abs(v.speedMps) > 0.3 && !w.lookDragging && !lookPadRef.current.active) {
              let diff = v.yaw - w.yaw;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              w.yaw += diff * Math.min(1, delta * 4.5);
            }
            if (!isTruck) {
              // Seated in diesel forklift operator cab looking right through the ROPS & live moving forks
              camera.position.set(v.x - fx * 0.14, 1.66, v.z - fz * 0.14);
            } else {
              // High semi-truck left driver seat looking over the hood / side mirrors
              const rx = Math.cos(v.yaw);
              const rz = -Math.sin(v.yaw);
              camera.position.set(v.x + fx * 1.72 - rx * 0.55, 2.74, v.z + fz * 1.72 - rz * 0.55);
            }
            walkEuler.set(w.pitch, w.yaw, 0, 'YXZ');
            camera.quaternion.setFromEuler(walkEuler);
          } else {
            // 3rd-person chase camera with free orbit offset from right stick / mouse
            const camDist = isTruck ? 17.5 : 5.6;
            const camH = isTruck ? 7.6 : 3.1;
            const camYaw = isTruck ? v.trailerYaw : v.yaw;
            const cFwd = forwardVectorFromYaw(camYaw);
            const lookTargetX = isTruck ? v.x - fx * 2.5 : v.x;
            const lookTargetZ = isTruck ? v.z - fz * 2.5 : v.z;
            const desiredX = lookTargetX - cFwd.fx * camDist;
            const desiredZ = lookTargetZ - cFwd.fz * camDist;
            camera.position.lerp(new THREE.Vector3(desiredX, camH, desiredZ), Math.min(1, delta * 7.5));
            camera.lookAt(lookTargetX, isTruck ? 2.1 : 1.35, lookTargetZ);
            w.yaw = v.yaw;
          }

          // Diesel engine rumble & reverse backup beeper
          if (st.walkAudioEnabled) {
            audio.updateVehicleEngine(true, Math.abs(v.speedMps), isTruck, v.speedMps < -0.15, delta);
          } else {
            audio.updateVehicleEngine(false, 0, isTruck, false, delta);
          }

          const nowMs = performance.now();
          if (nowMs - w.lastHudSyncMs > 120) {
            w.lastHudSyncMs = nowMs;
            const fLNow = st.project.factory.lengthM;
            const fWNow = st.project.factory.widthM;
            const isOutside = v.x < -0.2 || v.x > fLNow + 0.2 || v.z < -0.2 || v.z > fWNow + 0.2;
            const headingDeg = ((Math.round((-v.yaw * 180) / Math.PI) % 360) + 360) % 360;
            setVehicleHud({
              speedKmh: Math.round(Math.abs(v.speedMps) * 3.6),
              gear: v.speedMps > 0.15 ? 'D' : v.speedMps < -0.15 ? 'R' : 'N',
              forkHeightM: Number(v.forkHeightM.toFixed(2)),
              articulationDeg: v.articulationDeg,
              nearestDockDistM: v.nearestDockDistM,
              nearestDockLabel: v.nearestDockLabel,
            });
            setWalkStats((prevStats) => ({
              ...prevStats,
              x: Math.round(v.x * 10) / 10,
              z: Math.round(v.z * 10) / 10,
              floor: 1,
              isOutside,
              distanceM: Math.round(w.distanceM * 10) / 10,
              headingDeg,
            }));
          }
        } else {
        // First-Person Engineer Walkthrough physics & VR-ready camera rig
        forkliftRig.root.visible = false;
        semiTruckRig.root.visible = false;
        audio.updateVehicleEngine(false, 0, false, false, delta);
        const turnSpeed = 1.85;
        if (k.turnLeft) w.yaw += turnSpeed * delta;
        if (k.turnRight) w.yaw -= turnSpeed * delta;

        const activeAdminBefore = adminSpecsRef.current.find(
          (adm) =>
            w.x >= adm.minX - 0.35 &&
            w.x <= adm.maxX + 0.35 &&
            w.z >= adm.minZ - 0.35 &&
            w.z <= adm.maxZ + 0.35
        );
        const moveSpeed = k.sprint ? HUMAN_SPRINT_SPEED_MPS : HUMAN_WALK_SPEED_MPS;
        const fwdKey = (k.forward ? 1 : 0) - (k.backward ? 1 : 0);
        const strafeKey = (k.right ? 1 : 0) - (k.left ? 1 : 0);
        const fwd = fwdKey + (joy.active ? -joy.y : 0);
        const strafe = strafeKey + (joy.active ? joy.x : 0);

        const prevWalkX = w.x;
        const prevWalkZ = w.z;
        let movedDist = 0;
        let moveDirX = 0;
        let moveDirZ = 0;
        if (Math.abs(fwd) > 0.05 || Math.abs(strafe) > 0.05) {
          const mag = Math.max(1, Math.hypot(fwd, strafe));
          const nf = fwd / mag;
          const ns = strafe / mag;
          const sinY = Math.sin(w.yaw);
          const cosY = Math.cos(w.yaw);
          const vx = (-sinY * nf + cosY * ns) * moveSpeed * delta;
          const vz = (-cosY * nf - sinY * ns) * moveSpeed * delta;
          moveDirX = vx;
          moveDirZ = vz;
          const resolved = resolveWalkCollision({
            prevX: w.x,
            prevZ: w.z,
            targetX: w.x + vx,
            targetZ: w.z + vz,
            currentFloor: w.currentFloor,
            factory: st.project.factory,
            layoutObjects: st.project.layoutObjects,
            activeAdmin: activeAdminBefore ?? null,
            hasWalls: st.factoryEnvironment !== 'open_daylight',
          });
          movedDist = Math.hypot(resolved.x - prevWalkX, resolved.z - prevWalkZ);
          w.x = resolved.x;
          w.z = resolved.z;
          w.distanceM += movedDist;
          w.bobPhase += delta * (k.sprint ? 11.2 : 8.2);

          // Trigger realistic boot footstep every half-cycle
          const halfCycle = Math.floor(w.bobPhase / Math.PI);
          if (halfCycle !== w.lastStepHalfCycle && movedDist > 0.002) {
            w.lastStepHalfCycle = halfCycle;
            if (st.walkAudioEnabled) audio.playFootstep();
          }
        } else {
          w.bobPhase *= Math.max(0, 1 - 6 * delta);
        }

        // Multi-Story Administrative Building Staircase & Floor Elevation Physics
        const activeAdmin = adminSpecsRef.current.find(
          (adm) =>
            w.x >= adm.minX - 0.35 &&
            w.x <= adm.maxX + 0.35 &&
            w.z >= adm.minZ - 0.35 &&
            w.z <= adm.maxZ + 0.35
        );
        if (activeAdmin) {
          const inStair =
            w.x >= activeAdmin.stairMinX - 0.45 &&
            w.x <= activeAdmin.stairMaxX + 0.45 &&
            w.z >= activeAdmin.stairMinZ - 0.45 &&
            w.z <= activeAdmin.stairMaxZ + 0.45;
          if (inStair) {
            const stairSpan = Math.max(0.5, activeAdmin.stairMaxX - activeAdmin.stairMinX);
            const frac = Math.max(0, Math.min(1, (w.x - activeAdmin.stairMinX) / stairSpan));
            const fh = activeAdmin.floorHeightM;
            if (w.currentFloor === 1) {
              w.targetY = frac * fh;
              if (frac > 0.9 && activeAdmin.floors >= 2) {
                w.currentFloor = 2;
                w.targetY = fh;
              }
            } else if (w.currentFloor === 2) {
              if (activeAdmin.floors >= 3 && frac < 0.85) {
                w.targetY = fh + (1 - frac) * fh;
                if (frac < 0.1) {
                  w.currentFloor = 3;
                  w.targetY = 2 * fh;
                }
              } else {
                w.targetY = fh;
              }
            } else {
              w.targetY = (w.currentFloor - 1) * fh;
            }
          } else {
            const clampedFloor = Math.max(1, Math.min(activeAdmin.floors, w.currentFloor));
            w.currentFloor = clampedFloor;
            w.targetY = (clampedFloor - 1) * activeAdmin.floorHeightM;
          }
        } else {
          w.currentFloor = 1;
          w.targetY = 0;
        }
        w.y += (w.targetY - w.y) * Math.min(1, 10 * delta);

        const isMovingWalk = movedDist > 0.0004;
        const walkView = walkCamViewRef.current;
        if (walkView === 'third_person') {
          // ── GTA-STYLE THIRD-PERSON ENGINEER CAMERA & ARTICULATED WALK ANIMATION ──
          handsRig.group.visible = false;
          engineerAvatar.root.visible = true;
          engineerAvatar.root.position.set(w.x, w.y, w.z);

          // Turn engineer smoothly toward actual movement direction (GTA style), or align with look yaw when idle
          const targetBodyYaw =
            isMovingWalk && Math.hypot(moveDirX, moveDirZ) > 1e-4
              ? Math.atan2(-moveDirX, -moveDirZ)
              : w.yaw;
          let yawDiff = targetBodyYaw - avatarYawRef.current;
          while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
          while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
          avatarYawRef.current += yawDiff * Math.min(1, delta * (isMovingWalk ? 10.5 : 3.5));
          engineerAvatar.root.rotation.y = avatarYawRef.current;

          // Articulated stride cycle (legs, knees, arms, elbows & subtle torso bounce)
          const strideAmp = isMovingWalk ? (k.sprint ? 0.68 : 0.48) : 0;
          const strideSin = Math.sin(w.bobPhase);
          const strideCos = Math.cos(w.bobPhase);
          engineerAvatar.leftLeg.rotation.x = strideSin * strideAmp;
          engineerAvatar.rightLeg.rotation.x = -strideSin * strideAmp;
          engineerAvatar.leftShin.rotation.x = Math.max(0, -strideCos * strideAmp * 0.85);
          engineerAvatar.rightShin.rotation.x = Math.max(0, strideCos * strideAmp * 0.85);
          engineerAvatar.leftArm.rotation.x = -strideSin * strideAmp * 0.78;
          engineerAvatar.rightArm.rotation.x = strideSin * strideAmp * 0.78;
          engineerAvatar.leftForearm.rotation.x = -0.18 - Math.max(0, strideSin * strideAmp * 0.42);
          engineerAvatar.rightForearm.rotation.x = -0.18 - Math.max(0, -strideSin * strideAmp * 0.42);
          engineerAvatar.bodyGroup.position.y = isMovingWalk ? Math.abs(strideSin) * 0.036 : Math.sin(nowTickMs * 0.0022) * 0.006;
          engineerAvatar.bodyGroup.rotation.x = isMovingWalk ? (k.sprint ? -0.09 : -0.04) : 0;

          // Over-the-shoulder / GTA pull-back chase camera behind the walking engineer
          const dist = walkCamDistanceRef.current;
          const clampedPitch = Math.max(-0.55, Math.min(0.68, w.pitch));
          const horizDist = Math.cos(clampedPitch) * dist;
          const shoulderOffset = dist < 5.0 ? 0.34 * Math.max(0, (5.0 - dist) / 2.8) : 0;
          const sinCam = Math.sin(w.yaw);
          const cosCam = Math.cos(w.yaw);
          const rawCamX = w.x + sinCam * horizDist + cosCam * shoulderOffset;
          const rawCamZ = w.z + cosCam * horizDist - sinCam * shoulderOffset;
          const rawCamY = Math.max(w.y + 0.55, w.y + 1.55 + Math.sin(-clampedPitch) * dist + dist * 0.16);
          const maxRoofY = Math.max(3.2, (st.project.factory.heightM || 6) + 0.2);

          gtaCamDesired.set(rawCamX, Math.min(maxRoofY, rawCamY), rawCamZ);
          camera.position.lerp(gtaCamDesired, 1 - Math.exp(-12 * delta));
          gtaLookTarget.set(w.x + cosCam * shoulderOffset * 0.45, w.y + 1.42, w.z - sinCam * shoulderOffset * 0.45);
          camera.lookAt(gtaLookTarget);
        } else {
          // ── FIRST-PERSON CAMERA WITH REALISTIC SCULPTED ENGINEER ARMS ──
          engineerAvatar.root.visible = false;
          const bobY = isMovingWalk ? Math.sin(w.bobPhase) * 0.032 : 0;
          camera.position.set(w.x, w.y + EYE_HEIGHT_M + bobY, w.z);
          walkEuler.set(w.pitch, w.yaw, 0, 'YXZ');
          camera.quaternion.setFromEuler(walkEuler);

          // Natural alternating arm stride swing + gentle breathing idle sway
          handsRig.group.visible = true;
          const breath = Math.sin(nowTickMs * 0.0024) * 0.003;
          const swingL = isMovingWalk ? Math.sin(w.bobPhase) : 0;
          const swingR = -swingL;
          const swayX = Math.cos(w.bobPhase * 0.5) * (isMovingWalk ? 0.011 : 0.002);
          const holding = Boolean(grabbedRef.current);

          handsRig.leftHand.position.set(
            holding ? -0.19 : -0.25 + swayX,
            holding ? -0.18 + breath : -0.22 + breath + Math.abs(swingL) * -0.014,
            holding ? -0.52 : -0.37 + swingL * 0.028
          );
          handsRig.leftHand.rotation.set(
            holding ? 0.06 : 0.08 + swingL * 0.07,
            holding ? 0.1 : 0.24,
            -0.32 + swingL * 0.03
          );

          handsRig.rightHand.position.set(
            holding ? 0.19 : walkToolRef.current === 'laser' ? 0.18 : 0.25 - swayX,
            holding ? -0.18 + breath : walkToolRef.current === 'laser' ? -0.16 + breath : -0.22 + breath + Math.abs(swingR) * -0.014,
            holding ? -0.52 : walkToolRef.current === 'laser' ? -0.46 : -0.37 + swingR * 0.028
          );
          handsRig.rightHand.rotation.set(
            holding ? 0.06 : walkToolRef.current === 'laser' ? 0.04 : 0.08 + swingR * 0.07,
            holding ? -0.1 : walkToolRef.current === 'laser' ? -0.08 : -0.24,
            0.32 + swingR * 0.03
          );

          handsRig.laserDevice.visible = walkToolRef.current === 'laser';
          handsRig.stopwatchDevice.visible = walkToolRef.current === 'stopwatch';
        }

        // Spatial industrial factory soundscape (air screwdrivers, forklift horn, press, welder)
        if (st.walkAudioEnabled) {
          audio.tickAmbient(delta, w.x, w.z, st.project.layoutObjects);
        }

        // Live 3D Laser Rangefinder raycast
        let liveLaserDist: number | null = null;
        if (walkToolRef.current === 'laser') {
          raycaster.setFromCamera(centerNdc, camera);
          const laserTargets = [...objectsGroup.children, ...factoryGroup.children];
          const lHits = raycaster.intersectObjects(laserTargets, true);
          if (lHits.length > 0 && lHits[0].distance < 150) {
            const pt = lHits[0].point;
            laserDot.position.copy(pt);
            laserDot.visible = true;
            laserLiveHitRef.current = pt.clone();
            liveLaserDist = Math.round(lHits[0].distance * 100) / 100;
          } else {
            laserDot.visible = false;
            laserLiveHitRef.current = null;
          }
        } else {
          laserDot.visible = false;
          laserLiveHitRef.current = null;
        }

        const nowMs = performance.now();
        if (nowMs - w.lastHudSyncMs > 160) {
          w.lastHudSyncMs = nowMs;
          let nearestName: string | null = null;
          let nearestDistM: number | null = null;
          let nearestStatus: MachineRuntimeStatus | null = null;
          let nearestStageId: string | null = null;
          let nearestStageName: string | null = null;
          const curFL = st.project.factory.lengthM;
          const curFW = st.project.factory.widthM;
          const isMega = Math.max(curFL, curFW) >= 90;
          let bestDist = isMega ? 14 : 6.5;
          for (const obj of st.project.layoutObjects) {
            if (obj.kind === 'conveyor' && !isMega) continue;
            const d = Math.hypot(obj.geometry.position.x - w.x, obj.geometry.position.z - w.z);
            if (d < bestDist) {
              bestDist = d;
              nearestName = obj.name;
              nearestDistM = Math.round(d * 10) / 10;
              nearestStatus = st.simSnapshot.objects[obj.id]?.status || null;
              const stg = st.project.stages.find(
                (s) => s.id === obj.stageId || s.assignedObjectIds.includes(obj.id)
              );
              nearestStageId = stg?.id || null;
              nearestStageName = stg ? `${stg.code} · ${stg.name}` : null;
            }
          }
          const headingDeg = ((Math.round((-w.yaw * 180) / Math.PI) % 360) + 360) % 360;
          const isOutside = w.x < -0.2 || w.x > curFL + 0.2 || w.z < -0.2 || w.z > curFW + 0.2;
          setWalkStats({
            x: Math.round(w.x * 10) / 10,
            z: Math.round(w.z * 10) / 10,
            floor: w.currentFloor,
            isOutside,
            distanceM: Math.round(w.distanceM * 10) / 10,
            steps: Math.round(w.distanceM / STEP_LENGTH_M),
            headingDeg,
            nearestName,
            nearestDistM,
            nearestStatus,
            nearestStageId,
            nearestStageName,
            laserLiveDistM: liveLaserDist,
          });
        }
        }
      } else {
        handsRig.group.visible = false;
        engineerAvatar.root.visible = false;
        forkliftRig.root.visible = false;
        semiTruckRig.root.visible = false;
        audio.updateVehicleEngine(false, 0, false, false, delta);
        laserDot.visible = false;
        // Smooth exponential camera preset transition
        if (targetCamPos.current && targetOrbitCenter.current) {
          const alpha = 1 - Math.exp(-8 * delta);
          camera.position.lerp(targetCamPos.current, alpha);
          controls.target.lerp(targetOrbitCenter.current, alpha);
          if (camera.position.distanceTo(targetCamPos.current) < 0.05) {
            targetCamPos.current = null;
            targetOrbitCenter.current = null;
          }
        }
        controls.update();
      }

      // Yield WebGL exclusively to the deterministic WebCodecs video exporter while a timed shot renders
      const vidSess = videoSessionRef.current;
      if (vidSess && vidSess.active && vidSess.deterministicMode) {
        frameId = window.setTimeout(tick, 80);
        return;
      }

      // Advance skeletal animations for real GLB workers
      if (workerMixersRef.current.size > 0) {
        const animDt = Math.min(delta, 0.1);
        for (const entry of workerMixersRef.current.values()) {
          entry.mixer.update(animDt);
        }
      }

      if (!isSoftwareGl && composerRef.current && renderSettingsRef.current.quality !== 'performance') {
        composerRef.current.render();
      } else {
        renderer.render(scene, camera);
      }

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      for (const entry of workerMixersRef.current.values()) {
        entry.mixer.stopAllAction();
      }
      workerMixersRef.current.clear();
      ro.disconnect();
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('wheel', onWalkWheel);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearWalkKeysOnBlur);
      if (videoSessionRef.current?.active) {
        try {
          videoSessionRef.current.abortNow();
        } catch {
          // ignore
        }
      }
      audio.dispose();
      storeRef.current.register3DCapture(null);

      floorTexturesRef.current?.dispose();
      floorTexturesRef.current = null;
      composerRef.current?.dispose();
      composerRef.current = null;
      bloomPassRef.current = null;
      gradePassRef.current = null;
      disposeThreeObject(scene);
      timer.dispose();
      envTex?.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Live Lighting, Sky Dome, High-Bay LEDs, Fog, Lens FOV, Shadows & Post-FX sync (60fps responsive!)
  useEffect(() => {
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const renderer = rendererRef.current;
    const controls = controlsRef.current;
    const keyLight = keyLightRef.current;
    const hemi = hemiLightRef.current;
    const rim = rimLightRef.current;
    const lg = lightingGroupRef.current;
    if (!scene) return;

    const L = Math.max(4, Math.min(600, Number.isFinite(project.factory.lengthM) ? project.factory.lengthM : 30));
    const W = Math.max(4, Math.min(400, Number.isFinite(project.factory.widthM) ? project.factory.widthM : 20));
    const H = Math.max(2.5, Math.min(35, Number.isFinite(project.factory.heightM) ? project.factory.heightM : 6));
    const span = Math.max(L, W);

    const isNight =
      factoryEnvironment === 'night_shift' || renderSettings.preset === 'night_shift_led';
    const skyPalette = computeSkyPalette(
      renderSettings.sunElevationDeg,
      isNight,
      theme === 'dark',
      walkMode3D
    );

    scene.background = new THREE.Color(skyPalette.fogHex);
    scene.environmentIntensity = renderSettings.ambientIntensity;

    const baseFogDensity = isNight
      ? Math.min(0.0048, 0.36 / Math.max(45, span))
      : Math.min(0.002, 0.22 / Math.max(45, span));
    const effFog = baseFogDensity * Math.max(0, renderSettings.fogMultiplier);
    scene.fog = effFog > 0.00002 ? new THREE.FogExp2(skyPalette.fogHex, effFog) : null;

    if (camera) {
      camera.fov = focalLengthMmToFovDeg(renderSettings.focalLengthMm);
      camera.far = Math.max(1400, span * 7);
      camera.updateProjectionMatrix();
    }
    if (controls) {
      controls.maxDistance = Math.max(200, span * 2.6);
    }
    if (renderer) {
      renderer.toneMapping = resolveThreeToneMapping(renderSettings.toneMapping);
      renderer.toneMappingExposure = renderSettings.exposure;
      const targetPr = isSoftwareGl
        ? 1
        : renderSettings.quality === 'ultra_cinema'
        ? Math.min(window.devicePixelRatio, 2)
        : renderSettings.quality === 'realistic'
        ? Math.min(window.devicePixelRatio, 1.5)
        : 1;
      renderer.setPixelRatio(targetPr);
      if (composerRef.current) {
        composerRef.current.setPixelRatio(targetPr);
      }
      renderer.shadowMap.enabled = !isSoftwareGl && renderSettings.quality !== 'performance';
    }

    // Update Sun Key Light position, color temperature, intensity & shadow map size
    if (keyLight) {
      const sunRadius = Math.max(55, span * 0.95);
      const sunPos = computeSunPosition(
        L * 0.5,
        W * 0.5,
        sunRadius,
        renderSettings.sunElevationDeg,
        renderSettings.sunAzimuthDeg
      );
      keyLight.position.set(sunPos.x, sunPos.y, sunPos.z);
      keyLight.target.position.set(L / 2, 0, W / 2);
      keyLight.target.updateMatrixWorld();

      const sunKelvin = isNight
        ? 7500
        : renderSettings.sunElevationDeg <= 18
        ? 3100
        : renderSettings.sunElevationDeg <= 32
        ? 4400
        : 5600;
      keyLight.color.setHex(kelvinToRgbHex(sunKelvin));
      keyLight.intensity = renderSettings.sunIntensity;

      const wantShadows = !isSoftwareGl && renderSettings.quality !== 'performance';
      keyLight.castShadow = wantShadows;
      const wantMapSize = renderSettings.quality === 'ultra_cinema' ? 4096 : 2048;
      if (wantShadows && keyLight.shadow.mapSize.width !== wantMapSize) {
        keyLight.shadow.mapSize.width = wantMapSize;
        keyLight.shadow.mapSize.height = wantMapSize;
        keyLight.shadow.map?.dispose();
        keyLight.shadow.map = null;
      }

      const half = Math.min(220, Math.max(35, span * 0.75));
      keyLight.shadow.camera.left = -half;
      keyLight.shadow.camera.right = half;
      keyLight.shadow.camera.top = half;
      keyLight.shadow.camera.bottom = -half;
      keyLight.shadow.camera.far = Math.max(360, span * 3.8);
      keyLight.shadow.camera.updateProjectionMatrix();
    }

    if (hemi) {
      hemi.color.set(skyPalette.horizon);
      hemi.groundColor.setHex(isNight ? 0x0f172a : 0x334155);
      hemi.intensity = Math.max(0.12, renderSettings.ambientIntensity * (isNight ? 0.45 : 0.85));
    }
    if (rim) {
      rim.color.setHex(kelvinToRgbHex(Math.min(8500, renderSettings.lightTempKelvin + 900)));
      rim.intensity = Math.max(0.1, renderSettings.ambientIntensity * 0.55);
    }

    // Update GPU post-processing uniforms
    if (bloomPassRef.current) {
      bloomPassRef.current.strength = renderSettings.bloomStrength;
      bloomPassRef.current.threshold = DEFAULT_BLOOM_THRESHOLD;
      bloomPassRef.current.radius = DEFAULT_BLOOM_RADIUS;
    }
    if (gradePassRef.current) {
      gradePassRef.current.uniforms.uContrast.value = renderSettings.contrast;
      gradePassRef.current.uniforms.uSaturation.value = renderSettings.saturation;
      gradePassRef.current.uniforms.uWarmth.value = Math.max(
        -0.6,
        Math.min(0.6, (5200 - renderSettings.lightTempKelvin) / 3000)
      );
      gradePassRef.current.uniforms.uVignette.value = renderSettings.vignette;
    }

    // Rebuild lightweight procedural Sky Dome & Industrial High-Bay LED fixtures inside lightingGroup
    if (lg) {
      while (lg.children.length > 0) {
        const c = lg.children[0];
        lg.remove(c);
        disposeThreeObject(c);
      }
      skyDomeRef.current = null;
      highBayRigRef.current = null;

      if (!isSoftwareGl) {
        const dome = buildProceduralSkyDome(
          Math.max(460, span * 2.8),
          renderSettings.sunElevationDeg,
          renderSettings.sunAzimuthDeg,
          isNight,
          theme === 'dark',
          walkMode3D
        );
        dome.position.set(L * 0.5, 0, W * 0.5);
        lg.add(dome);
        skyDomeRef.current = dome;
      }

      if (factoryEnvironment !== 'open_daylight' && renderSettings.highBayIntensity > 0.02) {
        const rig = buildHighBayLightingRig(L, W, H, renderSettings, isSoftwareGl);
        lg.add(rig.group);
        highBayRigRef.current = rig;
      }
    }

    if (renderer) {
      renderer.shadowMap.needsUpdate = true;
    }
  }, [
    theme,
    factoryEnvironment,
    walkMode3D,
    project.factory.lengthM,
    project.factory.widthM,
    project.factory.heightM,
    renderSettings,
  ]);

  // Factory Ambient Audio lifecycle
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (walkMode3D && walkAudioEnabled) {
      audio.start();
    } else {
      audio.stop();
    }
  }, [walkMode3D, walkAudioEnabled]);

  // Live Stopwatch timer
  useEffect(() => {
    if (!stopwatch.running) return;
    const id = window.setInterval(() => {
      setStopwatch((prev) => (prev.running ? { ...prev, elapsedSec: Number((prev.elapsedSec + 0.1).toFixed(1)) } : prev));
    }, 100);
    return () => window.clearInterval(id);
  }, [stopwatch.running]);

  // Helper: release any held object cleanly
  const clearGrabbedItem = (placeOnFloor = false) => {
    const g = grabbedRef.current;
    const hands = handsRigRef.current;
    if (!g || !hands) return;
    hands.grabAnchor.remove(g.mesh);
    disposeThreeObject(g.mesh);
    if (placeOnFloor && g.kind === 'object' && g.objectId) {
      const w = walkRef.current;
      const sinY = Math.sin(w.yaw);
      const cosY = Math.cos(w.yaw);
      const dropX = Math.max(0.8, Math.min(project.factory.lengthM - 0.8, w.x - sinY * 1.9));
      const dropZ = Math.max(0.8, Math.min(project.factory.widthM - 0.8, w.z - cosY * 1.9));
      const curObj = storeRef.current.project.layoutObjects.find((o) => o.id === g.objectId);
      if (curObj) {
        storeRef.current.updateLayoutObject(
          g.objectId,
          { geometry: { ...curObj.geometry, position: { ...curObj.geometry.position, x: Number(dropX.toFixed(2)), z: Number(dropZ.toFixed(2)) } } },
          false
        );
      }
    }
    grabbedRef.current = null;
    setGrabbedLabel(null);
  };

  // Grab or Drop any component / product in front of the engineer's hands
  const handleGrabToggle = () => {
    const hands = handsRigRef.current;
    const cam = cameraRef.current;
    const objs = objectsGroupRef.current;
    if (!hands || !cam || !objs) return;

    if (grabbedRef.current) {
      const droppedName = grabbedRef.current.label;
      clearGrabbedItem(true);
      if (storeRef.current.walkAudioEnabled) audioRef.current?.playGrabSound(false);
      setToast(
        isAr ? `تم وضع "${droppedName}" في موقعه الجديد.` : `Placed "${droppedName}" down.`,
        'info'
      );
      return;
    }

    // Raycast from center crosshair up to 5.5m to grab any component/machine/cart, or pick up an active product sample
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(0, 0), cam);
    const hits = rc.intersectObjects(objs.children, true);
    let targetObjId: string | null = null;
    if (hits.length > 0 && hits[0].distance <= 5.5) {
      let cur: THREE.Object3D | null = hits[0].object;
      while (cur) {
        if (cur.userData?.entityKind === 'object' && cur.userData?.entityId) {
          targetObjId = cur.userData.entityId;
          break;
        }
        cur = cur.parent;
      }
    }

    const st = storeRef.current;
    const lo = targetObjId ? st.project.layoutObjects.find((o) => o.id === targetObjId) : undefined;
    if (lo && !lo.rendering.locked && (lo.kind === 'storage' || lo.kind === 'buffer' || lo.kind === 'vehicle' || lo.kind === 'workstation' || lo.kind === 'machine')) {
      const built = buildEquipmentGroup(lo, st.visualVariant);
      // Scale miniature handheld preview cleanly so it fits naturally between the engineer's gloved hands
      const maxDim = Math.max(lo.geometry.dimensions.length, lo.geometry.dimensions.width, lo.geometry.dimensions.height, 0.5);
      const s = 0.28 / maxDim;
      built.group.scale.setScalar(s);
      built.group.position.set(0, -0.06, 0);
      hands.grabAnchor.add(built.group);
      grabbedRef.current = { kind: 'object', objectId: lo.id, label: lo.name, mesh: built.group };
      setGrabbedLabel(lo.name);
      if (st.walkAudioEnabled) audioRef.current?.playGrabSound(true);
      setToast(
        isAr ? `أمسكت "${lo.name}" — تحرك واضغط E لوضعه في المكان الجديد!` : `Grabbed "${lo.name}" — walk and press E to place!`,
        'success'
      );
      return;
    }

    // Otherwise pick up an actual product unit from the line so the engineer can inspect it in their hands!
    const activeProd = st.project.products[0];
    if (activeProd) {
      const prodMesh = buildProductGroup(activeProd);
      const maxD = Math.max(activeProd.dimensions.length, activeProd.dimensions.width, activeProd.dimensions.height, 0.25);
      prodMesh.scale.setScalar(0.26 / maxD);
      prodMesh.position.set(0, -0.05, 0);
      hands.grabAnchor.add(prodMesh);
      grabbedRef.current = { kind: 'sample', label: activeProd.name, mesh: prodMesh };
      setGrabbedLabel(activeProd.name);
      if (st.walkAudioEnabled) audioRef.current?.playGrabSound(true);
      setToast(
        isAr ? `أمسكت قطعة منتج "${activeProd.name}" للفحص الميداني!` : `Picked up "${activeProd.name}" unit for Gemba inspection!`,
        'success'
      );
    }
  };

  const handleClearLaser = () => {
    const lg = laserGroupRef.current;
    if (lg) {
      while (lg.children.length > 0) {
        const c = lg.children[0];
        lg.remove(c);
        disposeThreeObject(c);
      }
    }
    setLaserMeasure({ pointA: null, pointB: null, distM: null, dx: 0, dy: 0, dz: 0 });
  };

  const handleLaserMark = () => {
    const lg = laserGroupRef.current;
    const cam = cameraRef.current;
    const objs = objectsGroupRef.current;
    const fg = factoryGroupRef.current;
    if (!lg || !cam || !objs || !fg) return;

    let pt = laserLiveHitRef.current?.clone() || null;
    if (!pt) {
      const rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2(0, 0), cam);
      const hits = rc.intersectObjects([...objs.children, ...fg.children], true);
      if (hits.length > 0) pt = hits[0].point.clone();
      else {
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
        pt = cam.position.clone().addScaledVector(dir, 3.0);
      }
    }
    if (storeRef.current.walkAudioEnabled) audioRef.current?.playLaserBeep();

    setLaserMeasure((prev) => {
      if (!prev.pointA || (prev.pointA && prev.pointB)) {
        // Start new measurement at Point A
        while (lg.children.length > 0) {
          const c = lg.children[0];
          lg.remove(c);
          disposeThreeObject(c);
        }
        const mA = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 14, 14),
          new THREE.MeshBasicMaterial({ color: 0xef4444 })
        );
        mA.position.copy(pt!);
        lg.add(mA);
        return {
          pointA: { x: pt!.x, y: pt!.y, z: pt!.z },
          pointB: null,
          distM: null,
          dx: 0,
          dy: 0,
          dz: 0,
        };
      } else {
        // Complete measurement at Point B and draw glowing 3D laser beam
        const mB = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 14, 14),
          new THREE.MeshBasicMaterial({ color: 0x22c55e })
        );
        mB.position.copy(pt!);
        lg.add(mB);

        const vA = new THREE.Vector3(prev.pointA.x, prev.pointA.y, prev.pointA.z);
        const lineGeo = new THREE.BufferGeometry().setFromPoints([vA, pt!]);
        const lineMat = new THREE.LineBasicMaterial({ color: 0xff2222, linewidth: 2 });
        lg.add(new THREE.Line(lineGeo, lineMat));

        const dx = Math.abs(pt!.x - vA.x);
        const dy = Math.abs(pt!.y - vA.y);
        const dz = Math.abs(pt!.z - vA.z);
        const distM = Math.round(vA.distanceTo(pt!) * 100) / 100;
        return {
          pointA: prev.pointA,
          pointB: { x: pt!.x, y: pt!.y, z: pt!.z },
          distM,
          dx: Math.round(dx * 100) / 100,
          dy: Math.round(dy * 100) / 100,
          dz: Math.round(dz * 100) / 100,
        };
      }
    });
  };

  const handleStopwatchToggle = () => {
    if (storeRef.current.walkAudioEnabled) audioRef.current?.playStopwatchClick();
    setStopwatch((prev) => ({ ...prev, running: !prev.running }));
  };

  const handleStopwatchLap = () => {
    if (storeRef.current.walkAudioEnabled) audioRef.current?.playStopwatchClick();
    setStopwatch((prev) => {
      if (!prev.running) return { ...prev, running: true };
      const lapVal = Number(prev.elapsedSec.toFixed(1));
      if (lapVal <= 0) return prev;
      return {
        running: true,
        elapsedSec: 0,
        laps: [...prev.laps, lapVal],
      };
    });
  };

  const handleApplyStopwatchToStage = () => {
    const allSamples = stopwatch.laps.length > 0 ? stopwatch.laps : stopwatch.elapsedSec > 0.5 ? [stopwatch.elapsedSec] : [];
    if (allSamples.length === 0) return;
    const avgSec = Number((allSamples.reduce((a, b) => a + b, 0) / allSamples.length).toFixed(1));
    const targetId = walkStats.nearestStageId || project.stages[0]?.id;
    const targetStg = project.stages.find((s) => s.id === targetId);
    if (!targetStg) return;
    commitProjectEdit((draft) => {
      const s = draft.stages.find((st) => st.id === targetStg.id);
      if (s) s.processingTimeSec = avgSec;
      for (const obj of draft.layoutObjects) {
        if (obj.stageId === targetStg.id || targetStg.assignedObjectIds.includes(obj.id)) {
          if (obj.kind === 'machine' || obj.kind === 'workstation') {
            obj.operations.processingTimeSec = avgSec;
          }
        }
      }
    });
    setToast(
      isAr
        ? `تم اعتماد زمن الدورة المقاس (${avgSec} ث) على مرحلة "${targetStg.name}"!`
        : `Applied measured cycle time (${avgSec}s) to stage "${targetStg.name}"!`,
      'success'
    );
  };

  // First-Person Walk Mode entry, outdoor placement & multi-floor Admin Building helpers
  const placeEngineerAt = (
    x: number,
    z: number,
    lookAtX: number,
    lookAtZ: number,
    resetCounter = false,
    floorNum = 1
  ) => {
    const fL = project.factory.lengthM;
    const fW = project.factory.widthM;
    const padOut = Math.max(fL, fW) >= 90 ? 44 : 24;
    const cx = Math.max(-padOut, Math.min(fL + padOut, x));
    const cz = Math.max(-padOut, Math.min(fW + padOut, z));
    const dx = lookAtX - cx;
    const dz = lookAtZ - cz;
    const yaw = Math.atan2(-dx, -dz);
    const w = walkRef.current;
    const safeFloor = Math.max(1, Math.min(3, Math.round(floorNum)));
    w.x = cx;
    w.z = cz;
    w.currentFloor = safeFloor;
    w.y = (safeFloor - 1) * 3.6;
    w.targetY = w.y;
    w.yaw = yaw;
    w.pitch = safeFloor > 1 ? -0.14 : -0.05;
    if (resetCounter) w.distanceM = 0;
    w.lastHudSyncMs = 0;
    const isOutside = cx < -0.2 || cx > fL + 0.2 || cz < -0.2 || cz > fW + 0.2;
    setWalkStats((prev) => ({
      ...prev,
      x: Math.round(cx * 10) / 10,
      z: Math.round(cz * 10) / 10,
      floor: safeFloor,
      isOutside,
      distanceM: resetCounter ? 0 : prev.distanceM,
      steps: resetCounter ? 0 : prev.steps,
      headingDeg: ((Math.round((-yaw * 180) / Math.PI) % 360) + 360) % 360,
    }));
  };

  const handleGoToFloor = (targetFloor: number) => {
    const specs = adminSpecsRef.current;
    if (specs.length === 0) return;
    const w = walkRef.current;
    const curAdm = specs.find(
      (a) => w.x >= a.minX - 1 && w.x <= a.maxX + 1 && w.z >= a.minZ - 1 && w.z <= a.maxZ + 1
    );
    const adm = curAdm || specs[0];
    const clampedFloor = Math.max(1, Math.min(adm.floors, targetFloor));
    if (curAdm) {
      w.currentFloor = clampedFloor;
      w.targetY = (clampedFloor - 1) * adm.floorHeightM;
      w.lastHudSyncMs = 0;
      setWalkStats((prev) => ({ ...prev, floor: clampedFloor }));
    } else {
      const bx = (adm.minX + adm.maxX) / 2;
      const bz = Math.max(adm.minZ + 1.5, adm.maxZ - 2.2);
      placeEngineerAt(bx, bz, bx, Math.min(project.factory.widthM, adm.maxZ + 32), false, clampedFloor);
    }
  };

  // Wire keyboard custom events from window to fresh React callbacks
  const walkActionsRef = useRef({ handleGrabToggle, handleLaserMark, handleStopwatchLap, handleGoToFloor });
  walkActionsRef.current = { handleGrabToggle, handleLaserMark, handleStopwatchLap, handleGoToFloor };

  useEffect(() => {
    const onGrab = () => walkActionsRef.current.handleGrabToggle();
    const onLaser = () => walkActionsRef.current.handleLaserMark();
    const onLap = () => walkActionsRef.current.handleStopwatchLap();
    const onFloorDelta = (ev: Event) => {
      const delta = (ev as CustomEvent<number>).detail || 0;
      const cur = walkRef.current.currentFloor || 1;
      walkActionsRef.current.handleGoToFloor(cur + delta);
    };
    window.addEventListener('mk-walk-grab', onGrab);
    window.addEventListener('mk-walk-laser-mark', onLaser);
    window.addEventListener('mk-walk-stopwatch-lap', onLap);
    window.addEventListener('mk-walk-floor-delta', onFloorDelta);
    return () => {
      window.removeEventListener('mk-walk-grab', onGrab);
      window.removeEventListener('mk-walk-laser-mark', onLaser);
      window.removeEventListener('mk-walk-stopwatch-lap', onLap);
      window.removeEventListener('mk-walk-floor-delta', onFloorDelta);
    };
  }, []);

  const nudgeWalkStep = (fwdDir: number, strafeDir = 0, turnDir = 0) => {
    const w = walkRef.current;
    if (turnDir !== 0) {
      w.yaw += turnDir * 0.28;
    }
    if (fwdDir !== 0 || strafeDir !== 0) {
      const sinY = Math.sin(w.yaw);
      const cosY = Math.cos(w.yaw);
      const stepDist = 1.1;
      const vx = (-sinY * fwdDir + cosY * strafeDir) * stepDist;
      const vz = (-cosY * fwdDir - sinY * strafeDir) * stepDist;
      const activeAdm = adminSpecsRef.current.find(
        (adm) =>
          w.x >= adm.minX - 0.35 &&
          w.x <= adm.maxX + 0.35 &&
          w.z >= adm.minZ - 0.35 &&
          w.z <= adm.maxZ + 0.35
      );
      const resolved = resolveWalkCollision({
        prevX: w.x,
        prevZ: w.z,
        targetX: w.x + vx,
        targetZ: w.z + vz,
        currentFloor: w.currentFloor,
        factory: project.factory,
        layoutObjects: project.layoutObjects,
        activeAdmin: activeAdm ?? null,
        hasWalls: factoryEnvironment !== 'open_daylight',
      });
      w.distanceM += Math.hypot(resolved.x - w.x, resolved.z - w.z);
      w.x = resolved.x;
      w.z = resolved.z;
      if (storeRef.current.walkAudioEnabled) audioRef.current?.playFootstep();
    }
    w.lastHudSyncMs = 0;
    setWalkStats((prev) => ({
      ...prev,
      x: Math.round(w.x * 10) / 10,
      z: Math.round(w.z * 10) / 10,
      distanceM: Math.round(w.distanceM * 10) / 10,
      steps: Math.round(w.distanceM / STEP_LENGTH_M),
      headingDeg: ((Math.round((-w.yaw * 180) / Math.PI) % 360) + 360) % 360,
    }));
  };

  useEffect(() => {
    const cam = cameraRef.current;
    const controls = controlsRef.current;
    if (!cam || !controls) return;

    if (walkMode3D) {
      controls.enabled = false;
      targetCamPos.current = null;
      targetOrbitCenter.current = null;
      cam.fov = 64;
      cam.updateProjectionMatrix();

      const firstMachine =
        project.layoutObjects.find((o) => o.kind === 'machine' || o.kind === 'workstation') ||
        project.layoutObjects[0];
      const fL = project.factory.lengthM;
      const fW = project.factory.widthM;
      const desiredX = firstMachine ? Math.max(1.5, firstMachine.geometry.position.x - 2.6) : 2.0;
      const desiredZ = firstMachine ? Math.min(fW - 2.0, firstMachine.geometry.position.z + 4.4) : fW - 2.0;
      const safeSpawn = findSafeWalkSpawn(desiredX, desiredZ, project.factory, project.layoutObjects);
      placeEngineerAt(safeSpawn.x, safeSpawn.z, fL * 0.5, fW * 0.5, true);
      avatarYawRef.current = walkRef.current.yaw;
      // Release focus from any sidebar/toolbar button/select and focus the 3D container so WASD/Arrows work immediately
      (document.activeElement as HTMLElement | null)?.blur?.();
      window.setTimeout(() => {
        rootContainerRef.current?.focus({ preventScroll: true });
      }, 0);
    } else {
      clearGrabbedItem(false);
      handleClearLaser();
      setWalkTool('hands');
      setStopwatch((prev) => ({ ...prev, running: false }));
      setWalkMenuOpen(false);
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
      walkRef.current.keys = {
        forward: false,
        backward: false,
        left: false,
        right: false,
        turnLeft: false,
        turnRight: false,
        sprint: false,
        forkUp: false,
        forkDown: false,
        handbrake: false,
      };
      walkRef.current.lookDragging = false;
      walkRef.current.lastMouseX = -1;
      walkRef.current.lastMouseY = -1;
      joystickVecRef.current.pointerId = -1;
      joystickVecRef.current.active = false;
      joystickVecRef.current.x = 0;
      joystickVecRef.current.y = 0;
      lookPadRef.current.pointerId = -1;
      lookPadRef.current.active = false;
      setJoystickKnob({ x: 0, y: 0 });
      setLookKnob({ x: 0, y: 0 });
      controls.enabled = true;
      cam.fov = 46;
      cam.updateProjectionMatrix();
      const f = project.factory;
      const cx = f.lengthM / 2;
      const cz = f.widthM / 2;
      const span = Math.max(f.lengthM, f.widthM);
      targetCamPos.current = new THREE.Vector3(cx, Math.max(15, span * 0.65), f.widthM + span * 0.45);
      targetOrbitCenter.current = new THREE.Vector3(cx, 0.5, cz);
    }
  }, [walkMode3D]);

  // Camera preset transitions
  useEffect(() => {
    if (walkMode3D) return;
    const f = project.factory;
    const cx = f.lengthM / 2;
    const cz = f.widthM / 2;
    const span = Math.max(f.lengthM, f.widthM);
    const map: Record<CameraPreset, THREE.Vector3> = {
      perspective: new THREE.Vector3(cx, Math.max(15, span * 0.65), f.widthM + span * 0.45),
      top: new THREE.Vector3(cx, span * 1.15, cz + 0.01),
      front: new THREE.Vector3(cx, f.heightM * 1.4, f.widthM + span * 0.65),
      side: new THREE.Vector3(f.lengthM + span * 0.65, f.heightM * 1.4, cz),
    };
    targetCamPos.current = map[cameraPreset];
    targetOrbitCenter.current = new THREE.Vector3(cx, 0.5, cz);
  }, [cameraPreset, walkMode3D, project.factory.lengthM, project.factory.widthM, project.factory.heightM]);

  // Sync Factory Floor, Walls, Columns, Zones (same geometry as 2D)
  useEffect(() => {
    const fg = factoryGroupRef.current;
    if (!fg) return;
    while (fg.children.length > 0) {
      const c = fg.children[0];
      fg.remove(c);
      disposeThreeObject(c);
    }

    const { lengthM: L, widthM: W, heightM: H, columns, zones, openings, structures } = project.factory;

    // Photorealistic Factory Floor Slab (Polished Epoxy / Brushed Concrete / Cleanroom ESD with PBR normal+roughness maps)
    floorTexturesRef.current?.dispose();
    floorTexturesRef.current = null;
    const floorGeo = new THREE.BoxGeometry(L, 0.16, W);
    let floorMat: THREE.Material;
    if (!isSoftwareGl) {
      const pbr = createFactoryFloorPbrTextures(renderSettings.floorFinish, theme === 'dark', L, W);
      floorTexturesRef.current = pbr;
      floorMat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: pbr?.map ?? null,
        roughnessMap: pbr?.roughnessMap ?? null,
        bumpMap: pbr?.bumpMap ?? null,
        bumpScale: renderSettings.floorFinish === 'raw_concrete' ? 0.025 : 0.012,
        roughness:
          renderSettings.floorFinish === 'cleanroom_white'
            ? 0.24
            : renderSettings.floorFinish === 'polished_epoxy'
            ? 0.34
            : 0.88,
        metalness: renderSettings.floorFinish === 'raw_concrete' ? 0.04 : 0.12,
        clearcoat:
          renderSettings.floorFinish === 'cleanroom_white'
            ? 0.72
            : renderSettings.floorFinish === 'polished_epoxy'
            ? 0.56
            : 0.05,
        clearcoatRoughness:
          renderSettings.floorFinish === 'cleanroom_white'
            ? 0.12
            : renderSettings.floorFinish === 'polished_epoxy'
            ? 0.22
            : 0.65,
        envMapIntensity: renderSettings.floorFinish === 'raw_concrete' ? 0.65 : 1.3,
      });
    } else {
      floorMat = new THREE.MeshStandardMaterial({
        color:
          renderSettings.floorFinish === 'cleanroom_white'
            ? 0xe2e8f0
            : theme === 'dark'
            ? 0x1e293b
            : 0xcbd5e1,
        roughness: renderSettings.floorFinish === 'raw_concrete' ? 0.9 : 0.55,
        metalness: 0.06,
      });
    }
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.set(L / 2, -0.08, W / 2);
    floor.receiveShadow = true;
    fg.add(floor);

    // Metric grid overlay
    gridHelperRef.current = null;
    if (layersVisible.grid !== false) {
      const span = Math.max(L, W);
      const divisions = Math.max(4, Math.min(200, Math.round(span / Math.max(0.2, project.factory.gridSizeM || 1))));
      const gridHelper = new THREE.GridHelper(span, divisions, 0x64748b, 0x94a3b8);
      gridHelper.position.set(L / 2, 0.005, W / 2);
      (gridHelper.material as THREE.Material).transparent = true;
      (gridHelper.material as THREE.Material).opacity = 0.22;
      gridHelper.visible = !renderSettings.cleanPhotoMode;
      fg.add(gridHelper);
      gridHelperRef.current = gridHelper;
    }

    // Full Factory Building Shell (Industrial Hangar with Steel Trusses, Open Gates aligned 1:1 with openings, Sun, Outdoor Yard & Admin Buildings)
    adminSpecsRef.current = getAdminBuildingsForFactory(L, W, H, zones);
    fg.add(buildFactoryEnvironmentGroup(L, W, H, factoryEnvironment, theme === 'dark', walkMode3D, zones, openings, structures));
    if (structures && structures.length > 0) {
      fg.add(buildFactoryStructuresGroup(structures, theme === 'dark', walkMode3D));
    }

    // Windows (translucent panes) & open-daylight doorway frames (never block walkable doors with a solid slab!)
    const windowMat = new THREE.MeshPhysicalMaterial({
      color: 0x7dd3fc,
      emissive: 0x0284c7,
      emissiveIntensity: 0.22,
      transparent: true,
      opacity: 0.42,
      roughness: 0.1,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
    });
    const openFrameMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.25 });
    for (const op of openings) {
      const opH = Math.min(H, Math.max(0.4, op.heightM || 3.0));
      const sill = Math.max(0, op.sillHeightM || 0);
      if (op.type === 'window') {
        let ox = L / 2;
        let oz = 0;
        let bw = op.widthM;
        let bd = 0.08;
        if (op.wall === 'north') { ox = op.offsetM + op.widthM / 2; oz = -0.25; }
        else if (op.wall === 'south') { ox = op.offsetM + op.widthM / 2; oz = W + 0.25; }
        else if (op.wall === 'west') { ox = -0.25; oz = op.offsetM + op.widthM / 2; bw = 0.08; bd = op.widthM; }
        else if (op.wall === 'east') { ox = L + 0.25; oz = op.offsetM + op.widthM / 2; bw = 0.08; bd = op.widthM; }
        const pane = new THREE.Mesh(new THREE.BoxGeometry(bw, opH, bd), windowMat);
        pane.position.set(ox, sill + opH / 2, oz);
        fg.add(pane);
      } else if (factoryEnvironment === 'open_daylight') {
        // Draw an open walk-through portal frame (two side posts + top header, completely open in the middle)
        const postT = 0.16;
        if (op.wall === 'north' || op.wall === 'south') {
          const oz = op.wall === 'north' ? -0.08 : W + 0.08;
          const x0 = op.offsetM;
          const x1 = op.offsetM + op.widthM;
          const pLeft = new THREE.Mesh(new THREE.BoxGeometry(postT, opH, postT), openFrameMat);
          pLeft.position.set(x0, opH / 2, oz);
          const pRight = new THREE.Mesh(new THREE.BoxGeometry(postT, opH, postT), openFrameMat);
          pRight.position.set(x1, opH / 2, oz);
          const lintel = new THREE.Mesh(new THREE.BoxGeometry(op.widthM + postT, postT, postT), openFrameMat);
          lintel.position.set((x0 + x1) / 2, opH + postT / 2, oz);
          fg.add(pLeft, pRight, lintel);
        } else {
          const ox = op.wall === 'west' ? -0.08 : L + 0.08;
          const z0 = op.offsetM;
          const z1 = op.offsetM + op.widthM;
          const pLeft = new THREE.Mesh(new THREE.BoxGeometry(postT, opH, postT), openFrameMat);
          pLeft.position.set(ox, opH / 2, z0);
          const pRight = new THREE.Mesh(new THREE.BoxGeometry(postT, opH, postT), openFrameMat);
          pRight.position.set(ox, opH / 2, z1);
          const lintel = new THREE.Mesh(new THREE.BoxGeometry(postT, postT, op.widthM + postT), openFrameMat);
          lintel.position.set(ox, opH + postT / 2, (z0 + z1) / 2);
          fg.add(pLeft, pRight, lintel);
        }
      }
    }

    // Structural Columns — single InstancedMesh draw call (Item 13)
    if (layersVisible.columns && columns.length > 0) {
      const colMat = isSoftwareGl
        ? new THREE.MeshLambertMaterial({ color: 0x475569 })
        : new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.65 });
      const unitColGeo = new THREE.BoxGeometry(1, 1, 1);
      const inst = new THREE.InstancedMesh(unitColGeo, colMat, columns.length);
      inst.castShadow = !isSoftwareGl;
      inst.receiveShadow = !isSoftwareGl;
      const mat4 = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      columns.forEach((col, i) => {
        pos.set(col.x, H / 2, col.z);
        scl.set(col.width, H, col.depth);
        mat4.compose(pos, quat, scl);
        inst.setMatrixAt(i, mat4);
      });
      inst.instanceMatrix.needsUpdate = true;
      fg.add(inst);
    }

    // Floor Zones
    zoneMeshesRef.current = [];
    if (layersVisible.zones) {
      for (const z of zones) {
        if (!z.visible) continue;
        const zGeo = new THREE.PlaneGeometry(z.dimensions.length, z.dimensions.width);
        const zMat = new THREE.MeshLambertMaterial({
          color: new THREE.Color(z.color),
          transparent: true,
          opacity: 0.22,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const zMesh = new THREE.Mesh(zGeo, zMat);
        zMesh.rotation.x = -Math.PI / 2;
        zMesh.rotation.z = -(z.rotationDeg * Math.PI) / 180;
        zMesh.position.set(z.position.x, 0.015, z.position.z);
        zMesh.visible = !renderSettings.cleanPhotoMode;
        fg.add(zMesh);
        zoneMeshesRef.current.push(zMesh);
      }
    }
    if (rendererRef.current) rendererRef.current.shadowMap.needsUpdate = true;
  }, [
    project.factory,
    layersVisible.columns,
    layersVisible.zones,
    layersVisible.grid,
    theme,
    factoryEnvironment,
    walkMode3D,
    renderSettings.floorFinish,
  ]);

  // Instant clean-photo toggle (hides/shows grid, floor zones & worker status floor rings without rebuilding geometry)
  useEffect(() => {
    if (gridHelperRef.current) {
      gridHelperRef.current.visible = !renderSettings.cleanPhotoMode;
    }
    for (const zm of zoneMeshesRef.current) {
      zm.visible = !renderSettings.cleanPhotoMode;
    }
    for (const wb of workerBadgesRef.current) {
      wb.visible = !renderSettings.cleanPhotoMode;
    }
  }, [renderSettings.cleanPhotoMode]);

  // Sync Layout Objects (Machines, Conveyors, Workstations, Racks, Forklifts)
  useEffect(() => {
    const og = objectsGroupRef.current;
    if (!og) return;
    while (og.children.length > 0) {
      const c = og.children[0];
      og.remove(c);
      disposeThreeObject(c);
    }
    objectMeshMap.current.clear();

    // Render real CC0 GLB models from EquipmentTemplate.modelManifest.manifestPath (with procedural fallback while loading
    // or when a template has no modelFile). Keep lightweight LOD only for extreme scenes (260+ on Software GL, 300+ on GPU)
    // so 121-object Robeky mega-factory renders real textured GLB equipment everywhere.
    setGlbLoadFailures([]);
    const visibleObjs = project.layoutObjects.filter(
      (obj) => obj.rendering.visible && layersVisible[obj.rendering.layer]
    );
    const glbEnabled = renderSettings.useRealGlbModels && visualVariant !== 'engineering';
    const useLightLod = isSoftwareGl
      ? visibleObjs.length >= 260
      : visibleObjs.length >= 300;
    const sharedUnitBox = useLightLod ? new THREE.BoxGeometry(1, 1, 1) : null;
    const sharedBeaconGeo = useLightLod ? new THREE.SphereGeometry(0.11, 6, 6) : null;
    let cancelled = false;

    for (const obj of visibleObjs) {
      if (useLightLod && sharedUnitBox && sharedBeaconGeo) {
        const group = new THREE.Group();
        const { length: L, width: W, height: H } = obj.geometry.dimensions;
        const bodyMat = new THREE.MeshLambertMaterial({
          color: new THREE.Color(obj.rendering.color || '#334155'),
        });
        const body = new THREE.Mesh(sharedUnitBox, bodyMat);
        body.scale.set(Math.max(0.2, L), Math.max(0.2, H), Math.max(0.2, W));
        body.position.y = Math.max(0.2, H) / 2;
        group.add(body);

        let statusBeacon: THREE.Mesh | undefined;
        if (obj.kind === 'machine' || obj.kind === 'workstation' || obj.kind === 'conveyor') {
          const beaconMat = new THREE.MeshLambertMaterial({ color: 0x64748b, emissive: 0x000000 });
          statusBeacon = new THREE.Mesh(sharedBeaconGeo, beaconMat);
          statusBeacon.position.set(0, Math.max(0.2, H) + 0.16, 0);
          group.add(statusBeacon);
        }

        group.position.set(obj.geometry.position.x, obj.geometry.position.y, obj.geometry.position.z);
        group.rotation.y = (-obj.geometry.rotationDeg * Math.PI) / 180;
        group.userData = { entityKind: 'object', entityId: obj.id };
        og.add(group);
        objectMeshMap.current.set(obj.id, { group, beacon: statusBeacon });
      } else {
        // Outer container holds exact object transform, userData & live status beacon.
        // Inner visual slot renders procedural fallback immediately and upgrades in-place to CC0 GLB.
        const container = new THREE.Group();
        container.position.set(obj.geometry.position.x, obj.geometry.position.y, obj.geometry.position.z);
        container.rotation.y = (-obj.geometry.rotationDeg * Math.PI) / 180;
        container.userData = { entityKind: 'object', entityId: obj.id };

        const { group: procVisual, statusBeacon } = buildEquipmentGroup(obj, visualVariant);
        if (statusBeacon) {
          procVisual.remove(statusBeacon);
          container.add(statusBeacon);
        }
        procVisual.name = '__visual_slot';
        container.add(procVisual);
        og.add(container);
        objectMeshMap.current.set(obj.id, { group: container, beacon: statusBeacon });

        if (glbEnabled) {
          const glbSpec = getGlbSpecForEquipment(obj, customEquipment);
          if (glbSpec) {
            const url = resolveGlbModelUrl(glbSpec.manifestPath);
            void loadCachedGltf(url)
              .then((gltf) => {
                if (cancelled) return;
                const entry = objectMeshMap.current.get(obj.id);
                if (!entry || entry.group !== container) return;
                const oldSlot = container.getObjectByName('__visual_slot');
                if (oldSlot) {
                  container.remove(oldSlot);
                  disposeThreeObject(oldSlot);
                }
                const oldMarker = container.getObjectByName('__glb_fallback_marker');
                if (oldMarker) {
                  container.remove(oldMarker);
                  disposeThreeObject(oldMarker);
                }
                const glbVisual = buildGlbEquipmentVisual(obj, gltf, glbSpec, isSoftwareGl);
                container.add(glbVisual);
                container.userData.glbLoaded = true;
                container.userData.glbUrl = url;
                container.userData.glbMaterialAudit = auditLoadedGlbMaterials(glbVisual);
                if (statusBeacon) {
                  const fittedH = Number(glbVisual.userData.fittedHeightM) || obj.geometry.dimensions.height;
                  statusBeacon.position.y = Math.max(0.4, fittedH) + 0.18;
                }
                if (selectionBoxRef.current) {
                  selectionBoxRef.current.update();
                }
                if (rendererRef.current) {
                  rendererRef.current.shadowMap.needsUpdate = true;
                }
                const win = window as unknown as {
                  __mkLineSimMaterialAudit?: {
                    templateCoverage: ReturnType<typeof getTemplateModelCoverageReport>;
                    loadedObjects: Record<string, { name: string; templateId?: string; glbUrl: string; materials: ReturnType<typeof auditLoadedGlbMaterials> }>;
                    unmappedSceneObjects: Array<{ id: string; name: string; templateId?: string; category: string; reason: string }>;
                  };
                };
                if (!win.__mkLineSimMaterialAudit) {
                  win.__mkLineSimMaterialAudit = {
                    templateCoverage: getTemplateModelCoverageReport(),
                    loadedObjects: {},
                    unmappedSceneObjects: [],
                  };
                }
                win.__mkLineSimMaterialAudit.loadedObjects[obj.id] = {
                  name: obj.name,
                  templateId: obj.templateId,
                  glbUrl: url,
                  materials: container.userData.glbMaterialAudit,
                };
              })
              .catch((err) => {
                console.error(
                  `[MK-LineSim 3D] Failed to load GLB model "${url}" for "${obj.name}" (${obj.id}):`,
                  err
                );
                if (cancelled) return;
                const entry = objectMeshMap.current.get(obj.id);
                if (!entry || entry.group !== container) return;
                if (!container.getObjectByName('__glb_fallback_marker')) {
                  container.add(buildGlbFallbackMarker(obj.geometry.dimensions, url));
                }
                container.userData.glbLoadFailed = true;
                container.userData.glbFailedUrl = url;
                setGlbLoadFailures((prev) =>
                  prev.some((f) => f.id === obj.id) ? prev : [...prev, { id: obj.id, name: obj.name, url }]
                );
              });
          } else {
            // Explicitly record templates/objects with no textured GLB model instead of silent fallback
            const reason = `Template "${obj.templateId || obj.category}" has no textured GLB model in manifest — rendering procedural geometry`;
            container.userData.glbUnmappedReason = reason;
            const win = window as unknown as {
              __mkLineSimMaterialAudit?: {
                templateCoverage: ReturnType<typeof getTemplateModelCoverageReport>;
                loadedObjects: Record<string, { name: string; templateId?: string; glbUrl: string; materials: ReturnType<typeof auditLoadedGlbMaterials> }>;
                unmappedSceneObjects: Array<{ id: string; name: string; templateId?: string; category: string; reason: string }>;
              };
            };
            if (!win.__mkLineSimMaterialAudit) {
              win.__mkLineSimMaterialAudit = {
                templateCoverage: getTemplateModelCoverageReport(),
                loadedObjects: {},
                unmappedSceneObjects: [],
              };
            }
            if (!win.__mkLineSimMaterialAudit.unmappedSceneObjects.some((u) => u.id === obj.id)) {
              win.__mkLineSimMaterialAudit.unmappedSceneObjects.push({
                id: obj.id,
                name: obj.name,
                templateId: obj.templateId,
                category: obj.category,
                reason,
              });
            }
          }
        }
      }
    }
    if (rendererRef.current) rendererRef.current.shadowMap.needsUpdate = true;
    return () => {
      cancelled = true;
    };
  }, [project.layoutObjects, customEquipment, visualVariant, layersVisible, renderSettings.useRealGlbModels]);

  // Sync 3D Product Flow Direction Arrows (Conveyor belts & Stage-to-Stage Routing)
  useEffect(() => {
    const flg = flowGroupRef.current;
    if (!flg) return;
    while (flg.children.length > 0) {
      const c = flg.children[0];
      flg.remove(c);
      disposeThreeObject(c);
    }

    if (layersVisible.flowArrows === false) return;

    const arrowMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0x991b1b,
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.2,
    });
    const entryMat = new THREE.MeshStandardMaterial({
      color: 0x16a34a,
      emissive: 0x15803d,
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.2,
    });
    const lineMat = new THREE.LineBasicMaterial({ color: 0xdc2626 });

    const addDirectedSegment = (
      p1: THREE.Vector3,
      p2: THREE.Vector3,
      mat: THREE.Material
    ) => {
      const dirVec = new THREE.Vector3().subVectors(p2, p1);
      const len = dirVec.length();
      if (len < 0.25) return;
      const pts = [p1, p2];
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
      flg.add(new THREE.Line(lineGeo, lineMat));

      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.36, 10), mat);
      const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
      cone.position.copy(mid);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirVec.normalize());
      flg.add(cone);
    };

    // 1. Directional arrows on every visible conveyor belt surface
    for (const obj of project.layoutObjects) {
      if (!obj.rendering.visible || obj.kind !== 'conveyor') continue;
      const L = obj.geometry.dimensions.length;
      const H = obj.geometry.dimensions.height;
      const dir = obj.operations.direction === -1 ? -1 : 1;
      const rad = (obj.geometry.rotationDeg * Math.PI) / 180;
      const ux = Math.cos(rad) * dir;
      const uz = Math.sin(rad) * dir;
      const count = Math.max(1, Math.min(6, Math.floor(L / 2.2)));

      for (let i = 0; i < count; i++) {
        const offset =
          count === 1 ? 0 : -L / 2 + 0.8 + (i / (count - 1)) * Math.max(0.2, L - 1.6);
        const ax = obj.geometry.position.x + Math.cos(rad) * offset;
        const az = obj.geometry.position.z + Math.sin(rad) * offset;
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.34, 8), i === 0 ? entryMat : arrowMat);
        cone.position.set(ax, H + 0.06, az);
        cone.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(ux, 0, uz).normalize()
        );
        flg.add(cone);
      }
    }

    // 2. Routing arrows along connected objects & active product stages
    const drawnPairs = new Set<string>();
    for (const obj of project.layoutObjects) {
      if (!obj.rendering.visible) continue;
      for (const tid of obj.connectedToIds) {
        const target = project.layoutObjects.find((o) => o.id === tid && o.rendering.visible);
        if (!target) continue;
        const key = `${obj.id}->${tid}`;
        drawnPairs.add(key);
        const y1 = obj.geometry.dimensions.height + 0.14;
        const y2 = target.geometry.dimensions.height + 0.14;
        addDirectedSegment(
          new THREE.Vector3(obj.geometry.position.x, y1, obj.geometry.position.z),
          new THREE.Vector3(target.geometry.position.x, y2, target.geometry.position.z),
          arrowMat
        );
      }
    }

    const activeProd = project.products[0];
    if (activeProd?.routingMode !== 'manual') {
      const routeIds = activeProd?.routeStageIds || [];
      const routeObjs: typeof project.layoutObjects = [];
      for (const sid of routeIds) {
        const st = project.stages.find((s) => s.id === sid);
        const obj = st ? project.layoutObjects.find((o) => o.id === st.assignedObjectIds[0] && o.rendering.visible) : undefined;
        if (obj) routeObjs.push(obj);
      }
      for (let i = 0; i < routeObjs.length - 1; i++) {
        const a = routeObjs[i];
        const b = routeObjs[i + 1];
        const key = `${a.id}->${b.id}`;
        if (drawnPairs.has(key)) continue;
        addDirectedSegment(
          new THREE.Vector3(a.geometry.position.x, a.geometry.dimensions.height + 0.14, a.geometry.position.z),
          new THREE.Vector3(b.geometry.position.x, b.geometry.dimensions.height + 0.14, b.geometry.position.z),
          arrowMat
        );
      }
    }
  }, [project.layoutObjects, project.stages, project.products, layersVisible.flowArrows]);

  // Sync Workers (procedural fallback upgraded in-place to rigged animated CC0 GLB workers)
  useEffect(() => {
    const wg = workersGroupRef.current;
    if (!wg) return;
    for (const entry of workerMixersRef.current.values()) {
      entry.mixer.stopAllAction();
    }
    workerMixersRef.current.clear();
    while (wg.children.length > 0) {
      const c = wg.children[0];
      wg.remove(c);
      disposeThreeObject(c);
    }
    workerMeshMap.current.clear();
    workerBadgesRef.current = [];

    if (!layersVisible.workers) return;
    let cancelled = false;
    const glbWorkersEnabled =
      renderSettings.useRealGlbModels &&
      visualVariant !== 'engineering' &&
      (!isSoftwareGl || project.workers.length < 60);

    project.workers.forEach((w, idx) => {
      const container = new THREE.Group();
      container.position.set(w.position.x, 0, w.position.z);
      container.rotation.y = (-((w.rotation ?? w.rotationDeg ?? 0)) * Math.PI) / 180;
      container.userData = { entityKind: 'worker', entityId: w.id };

      const { group: procVisual, vestMesh } = buildWorkerGroup(w.color);
      procVisual.name = '__visual_slot';
      container.add(procVisual);
      wg.add(container);
      const mapEntry = { group: container, vest: vestMesh };
      workerMeshMap.current.set(w.id, mapEntry);

      if (glbWorkersEnabled) {
        const wSpec = getGlbSpecForWorkerIndex(idx);
        const url = resolveGlbModelUrl(wSpec.manifestPath);
        void loadCachedGltf(url)
          .then((gltf) => {
            if (cancelled) return;
            const current = workerMeshMap.current.get(w.id);
            if (!current || current.group !== container) return;
            const oldSlot = container.getObjectByName('__visual_slot');
            if (oldSlot) {
              container.remove(oldSlot);
              disposeThreeObject(oldSlot);
            }
            const oldMarker = container.getObjectByName('__glb_fallback_marker');
            if (oldMarker) {
              container.remove(oldMarker);
              disposeThreeObject(oldMarker);
            }
            const glbWorker = buildGlbWorkerVisual(gltf, wSpec, 1.75, isSoftwareGl);
            container.add(glbWorker.visual);

            // Subtle floor status ring at y = 0.02 (never a floating halo above the head; hidden in Clean Photo/Video mode)
            const badgeMesh = new THREE.Mesh(
              new THREE.TorusGeometry(0.36, 0.016, 6, 20),
              new THREE.MeshStandardMaterial({
                color: new THREE.Color(w.color || '#1D4ED8'),
                roughness: 0.55,
                metalness: 0.15,
                transparent: true,
                opacity: 0.55,
              })
            );
            badgeMesh.rotation.x = Math.PI / 2;
            badgeMesh.position.y = 0.02;
            badgeMesh.visible = !renderSettingsRef.current.cleanPhotoMode;
            container.add(badgeMesh);
            workerBadgesRef.current.push(badgeMesh);
            current.vest = badgeMesh;

            if (glbWorker.mixer) {
              workerMixersRef.current.set(w.id, {
                mixer: glbWorker.mixer,
                setState: glbWorker.setState,
              });
              const liveSnap = storeRef.current.simSnapshot;
              const liveW = liveSnap.workers[w.id];
              glbWorker.setState(liveW && liveSnap.clockSec > 0 ? liveW.status : 'idle');
            }
            if (rendererRef.current) {
              rendererRef.current.shadowMap.needsUpdate = true;
            }
          })
          .catch((err) => {
            console.error(
              `[MK-LineSim 3D] Failed to load worker GLB "${url}" for "${w.name}" (${w.id}):`,
              err
            );
            if (cancelled) return;
            if (!container.getObjectByName('__glb_fallback_marker')) {
              container.add(
                buildGlbFallbackMarker({ length: 0.7, width: 0.7, height: 1.75 }, url)
              );
            }
            container.userData.glbLoadFailed = true;
            container.userData.glbFailedUrl = url;
          });
      }
    });

    return () => {
      cancelled = true;
      for (const entry of workerMixersRef.current.values()) {
        entry.mixer.stopAllAction();
      }
      workerMixersRef.current.clear();
    };
  }, [project.workers, layersVisible.workers, renderSettings.useRealGlbModels, visualVariant]);

  // Sync Selection Bounding Box Highlight
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (selectionBoxRef.current) {
      scene.remove(selectionBoxRef.current);
      selectionBoxRef.current.dispose();
      selectionBoxRef.current = null;
    }

    if (selection.ids.length > 0) {
      const firstId = selection.ids[0];
      let targetObj: THREE.Object3D | undefined;
      if (selection.kind === 'object') targetObj = objectMeshMap.current.get(firstId)?.group;
      else if (selection.kind === 'worker') targetObj = workerMeshMap.current.get(firstId)?.group;
      if (targetObj) {
        const helper = new THREE.BoxHelper(targetObj, 0xdc2626);
        scene.add(helper);
        selectionBoxRef.current = helper;
      }
    }
  }, [selection, project.layoutObjects, project.workers]);

  // Sync Live Simulation State (status colors, worker movement, product 3D models)
  useEffect(() => {
    // Update machine beacon colors (defensively guard emissive so non-standard materials never throw)
    for (const [objId, entry] of objectMeshMap.current.entries()) {
      if (!entry.beacon) continue;
      const mat = entry.beacon.material as THREE.Material & {
        color?: THREE.Color;
        emissive?: THREE.Color;
      };
      const rt = simSnapshot.objects[objId];
      if (rt && simSnapshot.clockSec > 0) {
        const hex = STATUS_COLORS[rt.status] ?? 0x64748b;
        mat.color?.setHex(hex);
        mat.emissive?.setHex(hex);
      } else {
        mat.color?.setHex(0x64748b);
        mat.emissive?.setHex(0x000000);
      }
    }

    // Update worker positions, vest/badge status colors & skeletal GLB animations
    for (const [wid, entry] of workerMeshMap.current.entries()) {
      const rt = simSnapshot.workers[wid];
      const mat = entry.vest.material as THREE.Material & { color?: THREE.Color };
      const def = project.workers.find((w) => w.id === wid);
      if (def) {
        entry.group.rotation.y = (-((def.rotation ?? def.rotationDeg ?? 0)) * Math.PI) / 180;
      }
      if (rt && simSnapshot.clockSec > 0) {
        entry.group.position.set(rt.position.x, 0, rt.position.z);
        mat.color?.setHex(WORKER_STATUS_COLORS[rt.status] ?? 0x1d4ed8);
        workerMixersRef.current.get(wid)?.setState(rt.status);
      } else if (def) {
        entry.group.position.set(def.position.x, 0, def.position.z);
        mat.color?.set(def.color || '#1D4ED8');
        workerMixersRef.current.get(wid)?.setState('idle');
      }
    }

    // Sync active product entities moving on conveyors / stations
    const pg = productsGroupRef.current;
    if (!pg) return;
    const activeIds = new Set(simSnapshot.products.map((p) => p.id));
    for (const [pid, meshGroup] of productMeshMap.current.entries()) {
      if (!activeIds.has(pid)) {
        pg.remove(meshGroup);
        disposeThreeObject(meshGroup);
        productMeshMap.current.delete(pid);
      }
    }

    const defaultProd = project.products[0];
    for (const ent of simSnapshot.products) {
      let meshGroup = productMeshMap.current.get(ent.id);
      if (!meshGroup) {
        const prodDef = project.products.find((p) => p.id === ent.productId) || defaultProd;
        if (!prodDef) continue;
        const carrierShape = ent.isBatchCarrier
          ? ent.containerKind === 'pallet'
            ? 'wrapped_pallet'
            : ent.containerKind === 'pack'
            ? 'shrink_pack'
            : 'carton_box'
          : undefined;
        meshGroup = buildProductGroup(prodDef, carrierShape);
        pg.add(meshGroup);
        productMeshMap.current.set(ent.id, meshGroup);
      }
      meshGroup.position.set(ent.worldPosition.x, ent.worldPosition.y, ent.worldPosition.z);
      meshGroup.rotation.y = -((ent.rotationDeg ?? 0) * Math.PI) / 180;
    }
  }, [simSnapshot, project.workers, project.products]);

  // Sync 3D Utilization vs. Downtime Heatmap Overlay onto Floor Equipment
  useEffect(() => {
    const activeWindowSec = heatmapOverlayEnabled
      ? resolveHeatmapActiveTimeSec(
          project.simulationConfig,
          project.products[0],
          simSnapshot.clockSec
        )
      : 0;
    const bottleneckStageId = simSnapshot.result?.kpis.bottleneckStageId;

    const visitMaterials = (
      mat: THREE.Material | THREE.Material[],
      cb: (m: THREE.MeshStandardMaterial) => void
    ) => {
      const list = Array.isArray(mat) ? mat : [mat];
      for (const item of list) {
        if (item instanceof THREE.MeshStandardMaterial) {
          cb(item);
        }
      }
    };

    for (const [objId, entry] of objectMeshMap.current.entries()) {
      const obj = project.layoutObjects.find((o) => o.id === objId);
      const isExcluded = !obj || obj.kind === 'storage' || obj.kind === 'vehicle';

      if (!heatmapOverlayEnabled || isExcluded) {
        // Restore exact cached original material colors & hide thermal pad
        entry.group.traverse((child) => {
          if (child === entry.beacon || child.userData?.isHeatmapPad) return;
          if (child instanceof THREE.Mesh) {
            visitMaterials(child.material, (m) => {
              const orig = m.userData?.__origHeatMat as
                | { colorHex: number; emissiveHex: number; emissiveIntensity: number }
                | undefined;
              if (orig) {
                if (m.color) m.color.setHex(orig.colorHex);
                if (m.emissive) m.emissive.setHex(orig.emissiveHex);
                if (typeof m.emissiveIntensity === 'number') m.emissiveIntensity = orig.emissiveIntensity;
              }
            });
          }
        });
        if (entry.heatmapPad) {
          entry.heatmapPad.visible = false;
        }
        continue;
      }

      const stage = project.stages.find(
        (s) => s.assignedObjectIds.includes(obj.id) || s.id === obj.stageId
      );
      const isStageBn = Boolean(stage && bottleneckStageId === stage.id && simSnapshot.clockSec > 0);
      const heat = computeObjectHeatmapMetrics({
        obj,
        runtime: simSnapshot.objects[obj.id],
        clockSec: simSnapshot.clockSec,
        activeSimTimeSec: activeWindowSec,
        simulationConfig: project.simulationConfig,
        isStageBottleneck: isStageBn,
      });

      const heatColor = new THREE.Color(heat.colorNum);
      const tintLerp = heat.tier === 'idle' ? 0.25 : 0.56;
      const emissivePower =
        heat.tier === 'bottleneck' || heat.tier === 'downtime'
          ? 0.45
          : heat.tier === 'idle'
          ? 0.06
          : 0.26;

      entry.group.traverse((child) => {
        if (child === entry.beacon || child.userData?.isHeatmapPad) return;
        if (child instanceof THREE.Mesh) {
          visitMaterials(child.material, (m) => {
            if (!m.userData.__origHeatMat) {
              m.userData.__origHeatMat = {
                colorHex: m.color ? m.color.getHex() : 0x64748b,
                emissiveHex: m.emissive ? m.emissive.getHex() : 0x000000,
                emissiveIntensity: typeof m.emissiveIntensity === 'number' ? m.emissiveIntensity : 0,
              };
            }
            const orig = m.userData.__origHeatMat as {
              colorHex: number;
              emissiveHex: number;
              emissiveIntensity: number;
            };
            if (m.color) m.color.setHex(orig.colorHex).lerp(heatColor, tintLerp);
            if (m.emissive) m.emissive.setHex(heat.colorNum);
            if (typeof m.emissiveIntensity === 'number') m.emissiveIntensity = emissivePower;
          });
        }
      });

      // Create or update thermal floor outline pad beneath each machine
      if (!entry.heatmapPad) {
        const padW = obj.geometry.dimensions.length + 0.45;
        const padD = obj.geometry.dimensions.width + 0.45;
        const padGeo = new THREE.PlaneGeometry(padW, padD);
        const padMat = new THREE.MeshStandardMaterial({
          color: heat.colorNum,
          emissive: heat.colorNum,
          emissiveIntensity: 0.55,
          transparent: true,
          opacity: 0.4,
          roughness: 0.9,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        const padMesh = new THREE.Mesh(padGeo, padMat);
        padMesh.rotation.x = -Math.PI / 2;
        padMesh.position.set(0, 0.025, 0);
        padMesh.userData.isHeatmapPad = true;
        entry.group.add(padMesh);
        entry.heatmapPad = padMesh;
      }

      const padMat = entry.heatmapPad.material as THREE.MeshStandardMaterial;
      padMat.color?.setHex(heat.colorNum);
      padMat.emissive?.setHex(heat.colorNum);
      padMat.emissiveIntensity = heat.tier === 'downtime' || heat.tier === 'bottleneck' ? 0.72 : 0.45;
      padMat.opacity = heat.tier === 'idle' ? 0.16 : heat.tier === 'downtime' || heat.tier === 'bottleneck' ? 0.52 : 0.36;
      entry.heatmapPad.visible = true;
    }
  }, [
    heatmapOverlayEnabled,
    simSnapshot,
    project.layoutObjects,
    project.stages,
    project.products,
    project.simulationConfig,
    visualVariant,
    layersVisible,
  ]);

  const handleTeleport = (
    target:
      | 'start'
      | 'bottleneck'
      | 'supermarket'
      | 'center'
      | 'outdoor'
      | 'admin'
      | 'epoxy'
      | 'injection'
      | 'welding'
      | 'lines'
  ) => {
    const fL = project.factory.lengthM;
    const fW = project.factory.widthM;
    const cx = fL / 2;
    const cz = fW / 2;
    if (target === 'center') {
      placeEngineerAt(cx, cz, cx + 8, cz);
      return;
    }
    if (target === 'outdoor') {
      // Step right outside the main South open hangar gate into sunlight looking back at hangar, utilities & sun!
      const gateX = fL >= 100 ? fL * 0.32 : fL * 0.5;
      placeEngineerAt(gateX, fW + 18, fL * 0.65, fW * 0.35, false, 1);
      walkRef.current.pitch = 0.08;
      return;
    }
    if (target === 'admin') {
      handleGoToFloor(2);
      return;
    }
    if (target === 'epoxy') {
      const obj = project.layoutObjects.find(
        (o) => o.category === 'painting_equipment' || /epoxy|ايبوكسي|إيبوكسي|فرن|oven/i.test(o.name)
      );
      if (obj) {
        placeEngineerAt(obj.geometry.position.x, obj.geometry.position.z + 7, obj.geometry.position.x, obj.geometry.position.z);
        return;
      }
    }
    if (target === 'injection') {
      const obj = project.layoutObjects.find(
        (o) => o.category === 'injection_molding' || /injection|حقن|mc\s*\d+t/i.test(o.name)
      );
      if (obj) {
        placeEngineerAt(obj.geometry.position.x + 3, obj.geometry.position.z - 6, obj.geometry.position.x, obj.geometry.position.z);
        return;
      }
    }
    if (target === 'welding') {
      const obj = project.layoutObjects.find(
        (o) =>
          o.category === 'hydraulic_press' ||
          o.category === 'welding_machine' ||
          /weld|press|مكبس|بنط|تناية|لحام/i.test(o.name)
      );
      if (obj) {
        placeEngineerAt(obj.geometry.position.x, obj.geometry.position.z + 6, obj.geometry.position.x, obj.geometry.position.z);
        return;
      }
    }
    if (target === 'lines') {
      const obj =
        project.layoutObjects.find(
          (o) => o.kind === 'conveyor' && o.geometry.dimensions.length >= 12
        ) || project.layoutObjects.find((o) => o.kind === 'conveyor');
      if (obj) {
        placeEngineerAt(
          Math.max(2, obj.geometry.position.x - obj.geometry.dimensions.length * 0.35),
          obj.geometry.position.z + 5,
          obj.geometry.position.x,
          obj.geometry.position.z
        );
        return;
      }
    }
    if (target === 'supermarket') {
      const smZone = project.factory.zones.find(
        (z) => z.type === 'raw_storage' || /supermarket|raw|سوبرماركت|خامات/i.test(z.name)
      );
      const smRack = project.layoutObjects.find((o) => o.kind === 'storage');
      const px = smZone ? smZone.position.x : smRack ? smRack.geometry.position.x : 2.2;
      const pz = smZone ? smZone.position.z : smRack ? smRack.geometry.position.z : fW * 0.5;
      placeEngineerAt(px + 2.0, pz, px, pz);
      return;
    }
    if (target === 'bottleneck') {
      const res = simSnapshot.result || project.lastSimulationResult;
      const bnStageId = res?.kpis.bottleneckStageId || project.stages[0]?.id;
      const bnStage = project.stages.find((s) => s.id === bnStageId);
      const bnObj =
        (bnStage && project.layoutObjects.find((o) => bnStage.assignedObjectIds.includes(o.id))) ||
        project.layoutObjects.find((o) => o.kind === 'machine');
      if (bnObj) {
        placeEngineerAt(
          bnObj.geometry.position.x,
          bnObj.geometry.position.z + 3.5,
          bnObj.geometry.position.x,
          bnObj.geometry.position.z
        );
        return;
      }
    }
    const firstObj =
      project.layoutObjects.find((o) => o.kind === 'machine' || o.kind === 'workstation') ||
      project.layoutObjects[0];
    const sx = firstObj ? Math.max(1.2, firstObj.geometry.position.x - 2.6) : 2.0;
    const sz = firstObj ? Math.min(fW - 1.2, firstObj.geometry.position.z + 2.6) : fW - 2.0;
    placeEngineerAt(sx, sz, firstObj ? firstObj.geometry.position.x : cx, firstObj ? firstObj.geometry.position.z : cz);
  };

  // True OS/Browser 100% Fullscreen toggle for the 3D viewport
  const toggleNativeFullscreen = () => {
    const el = rootContainerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    } else if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => {});
    } else if (el.webkitRequestFullscreen) {
      void el.webkitRequestFullscreen().catch(() => {});
    }
  };

  const handleSwitchDriveMode = (nextMode: ImmersiveDriveMode) => {
    if (nextMode === 'walk') {
      const curV = vehicleStateRef.current;
      if (curV) {
        const safe = findSafeWalkSpawn(curV.x, curV.z, project.factory, project.layoutObjects);
        walkRef.current.x = safe.x;
        walkRef.current.z = safe.z;
        walkRef.current.yaw = curV.yaw;
      }
      vehicleStateRef.current = null;
      mobileForkDeltaRef.current = 0;
      setDriveMode('walk');
      return;
    }

    const spawn = findSafeVehicleSpawn(
      nextMode,
      project.factory,
      project.layoutObjects,
      walkMode3D ? walkRef.current.x : undefined,
      walkMode3D ? walkRef.current.z : undefined
    );
    vehicleStateRef.current = spawn;
    walkRef.current.x = spawn.x;
    walkRef.current.z = spawn.z;
    walkRef.current.yaw = spawn.yaw;
    walkRef.current.pitch = nextMode === 'semi_trailer' ? -0.04 : -0.08;
    setVehicleCamView(nextMode === 'semi_trailer' ? 'chase' : 'cab');
    setDriveMode(nextMode);
    setVehicleHud({
      speedKmh: 0,
      gear: 'N',
      forkHeightM: spawn.forkHeightM,
      articulationDeg: 0,
      nearestDockDistM: spawn.nearestDockDistM,
      nearestDockLabel: spawn.nearestDockLabel,
    });
    if (walkAudioEnabled) audioRef.current?.start();
    if (!walkMode3D) {
      if (project.layoutObjects.length > MAX_3D_WALKTHROUGH_OBJECTS) {
        setToast(
          isAr
            ? `وضع التجول والقيادة ثلاثي الأبعاد يدعم حتى ${MAX_3D_WALKTHROUGH_OBJECTS} عنصر كحد أقصى.`
            : `3D Walk & Drive supports up to ${MAX_3D_WALKTHROUGH_OBJECTS} objects.`,
          'error'
        );
        return;
      }
      setWalkMode3D(true);
    }
  };

  const handleTriggerHorn = () => {
    if (walkAudioEnabled) audioRef.current?.start();
    if (driveModeRef.current === 'semi_trailer') {
      audioRef.current?.playTruckAirHorn(0.8);
    } else {
      audioRef.current?.playForkliftHorn(0.75);
    }
  };

  const handleEnterOrExitWalk = () => {
    const next = !walkMode3D;
    if (next && project.layoutObjects.length > MAX_3D_WALKTHROUGH_OBJECTS) {
      setToast(
        isAr
          ? `وضع التجول ثلاثي الأبعاد يدعم حتى ${MAX_3D_WALKTHROUGH_OBJECTS} عنصر كحد أقصى (النموذج الحالي يحتوي على ${project.layoutObjects.length} عنصر). استخدم عرض 2D أو قسّم الصالة إلى مناطق أصغر.`
          : `3D Walkthrough supports up to ${MAX_3D_WALKTHROUGH_OBJECTS} objects (this model has ${project.layoutObjects.length}). Use 2D view or split the plant into smaller zones.`,
        'error'
      );
      return;
    }
    if (!next) {
      setDriveMode('walk');
      vehicleStateRef.current = null;
      mobileForkDeltaRef.current = 0;
    }
    setWalkMode3D(next);
    if (next) {
      // Request native 100% browser fullscreen automatically on mobile/touch or user tap for pure 100% screen
      const el = rootContainerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }) | null;
      if (el && window.innerWidth < 1024 && !document.fullscreenElement) {
        if (el.requestFullscreen) void el.requestFullscreen().catch(() => {});
        else if (el.webkitRequestFullscreen) void el.webkitRequestFullscreen().catch(() => {});
      }
    }
  };

  // LEFT Virtual Analog Walk Joystick (supports both immediate press-and-hold on ▲▼◄► arrows AND smooth dragging!)
  const handleJoystickDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.stopPropagation();
    ev.currentTarget.setPointerCapture(ev.pointerId);
    const rect = ev.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    joystickVecRef.current.pointerId = ev.pointerId;
    joystickVecRef.current.active = true;
    joystickVecRef.current.moved = false;
    joystickVecRef.current.centerX = cx;
    joystickVecRef.current.centerY = cy;
    const maxR = 38;
    const dx = ev.clientX - cx;
    const dy = ev.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > 8) {
      const clampedDist = Math.min(maxR, dist);
      const angle = Math.atan2(dy, dx);
      const kx = Math.cos(angle) * clampedDist;
      const ky = Math.sin(angle) * clampedDist;
      joystickVecRef.current.x = kx / maxR;
      joystickVecRef.current.y = ky / maxR;
      joystickVecRef.current.moved = true;
      setJoystickKnob({ x: kx, y: ky });
    }
    if (walkAudioEnabled) audioRef.current?.start();
  };

  const handleJoystickMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (!joystickVecRef.current.active || ev.pointerId !== joystickVecRef.current.pointerId) return;
    ev.stopPropagation();
    const maxR = 38;
    const dx = ev.clientX - joystickVecRef.current.centerX;
    const dy = ev.clientY - joystickVecRef.current.centerY;
    const dist = Math.hypot(dx, dy);
    if (dist > 4) joystickVecRef.current.moved = true;
    const clampedDist = Math.min(maxR, dist);
    const angle = Math.atan2(dy, dx);
    const kx = Math.cos(angle) * clampedDist;
    const ky = Math.sin(angle) * clampedDist;
    joystickVecRef.current.x = kx / maxR;
    joystickVecRef.current.y = ky / maxR;
    setJoystickKnob({ x: kx, y: ky });
  };

  const handleJoystickUp = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.pointerId !== joystickVecRef.current.pointerId) return;
    ev.stopPropagation();
    const wasTap = !joystickVecRef.current.moved;
    joystickVecRef.current.pointerId = -1;
    joystickVecRef.current.active = false;
    joystickVecRef.current.x = 0;
    joystickVecRef.current.y = 0;
    setJoystickKnob({ x: 0, y: 0 });
    // Quick tap on the walk pad nudges 1 step forward so quick taps also feel responsive
    if (wasTap) {
      nudgeWalkStep(1, 0, 0);
    }
  };

  // RIGHT 360° View Rotation / Look Pad (independent pointerId so user can walk & look simultaneously!)
  const handleLookPadDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.stopPropagation();
    ev.currentTarget.setPointerCapture(ev.pointerId);
    const rect = ev.currentTarget.getBoundingClientRect();
    lookPadRef.current.pointerId = ev.pointerId;
    lookPadRef.current.active = true;
    lookPadRef.current.centerX = rect.left + rect.width / 2;
    lookPadRef.current.centerY = rect.top + rect.height / 2;
    lookPadRef.current.lastX = ev.clientX;
    lookPadRef.current.lastY = ev.clientY;
    if (walkAudioEnabled) audioRef.current?.start();
  };

  const handleLookPadMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (!lookPadRef.current.active || ev.pointerId !== lookPadRef.current.pointerId) return;
    ev.stopPropagation();
    const dx = ev.clientX - lookPadRef.current.lastX;
    const dy = ev.clientY - lookPadRef.current.lastY;
    lookPadRef.current.lastX = ev.clientX;
    lookPadRef.current.lastY = ev.clientY;

    // Smooth camera rotation (horizontal yaw + vertical pitch)
    const w = walkRef.current;
    w.yaw -= dx * 0.0085;
    w.pitch = Math.max(-1.15, Math.min(1.15, w.pitch - dy * 0.0065));

    // Visual thumb feedback inside the circular Look Pad
    const maxR = 34;
    const ox = ev.clientX - lookPadRef.current.centerX;
    const oy = ev.clientY - lookPadRef.current.centerY;
    const d = Math.hypot(ox, oy);
    const cd = Math.min(maxR, d);
    const ang = Math.atan2(oy, ox);
    setLookKnob({ x: Math.cos(ang) * cd, y: Math.sin(ang) * cd });
  };

  const handleLookPadUp = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.pointerId !== lookPadRef.current.pointerId) return;
    ev.stopPropagation();
    lookPadRef.current.pointerId = -1;
    lookPadRef.current.active = false;
    setLookKnob({ x: 0, y: 0 });
  };

  const avgLapSec =
    stopwatch.laps.length > 0
      ? stopwatch.laps.reduce((a, b) => a + b, 0) / stopwatch.laps.length
      : null;

  const adminBuildingSpecs = getAdminBuildingsForFactory(
    project.factory.lengthM,
    project.factory.widthM,
    project.factory.heightM,
    project.factory.zones
  );
  const maxAdminFloors = adminBuildingSpecs[0]?.floors || 0;
  const hasEpoxy = project.layoutObjects.some(
    (o) => o.category === 'painting_equipment' || /epoxy|ايبوكسي|إيبوكسي|فرن/i.test(o.name)
  );
  const hasInjection = project.layoutObjects.some(
    (o) => o.category === 'injection_molding' || /injection|حقن|mc\s*\d+t/i.test(o.name)
  );
  const hasWeldingPress = project.layoutObjects.some(
    (o) => o.category === 'hydraulic_press' || o.category === 'welding_machine' || /weld|press|مكبس|بنط/i.test(o.name)
  );

  // ─── Render, Lighting & Cinema Photo/Video Studio Handlers ────────────────
  const handleApplyLightingPreset = (presetId: LightingPresetId) => {
    const preset = LIGHTING_PRESETS[presetId];
    if (!preset) return;
    setRenderSettings((prev) => ({
      ...prev,
      preset: presetId,
      ...preset.settings,
    }));
    if (presetId === 'night_shift_led') {
      setFactoryEnvironment('night_shift');
    } else if (presetId === 'cleanroom_bright') {
      setFactoryEnvironment('modern_cleanroom');
    } else if (factoryEnvironment === 'night_shift') {
      setFactoryEnvironment('industrial_hangar');
    }
  };

  const handleResetRenderSettings = () => {
    setRenderSettings({ ...DEFAULT_RENDER_SETTINGS });
    setFactoryEnvironment('industrial_hangar');
  };

  /**
   * Applies a unified clean Render Studio lighting, tone-mapping, exposure, volumetric-beam,
   * and post-processing setup for BOTH 4K still renders and cinema video recording, returning
   * a restore callback so a video frame and a 4K still from the same camera match identically.
   */
  const applyTemporaryCaptureLighting = (mode: CaptureLightingMode): (() => void) => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const keyLight = keyLightRef.current;
    const hemi = hemiLightRef.current;
    const rim = rimLightRef.current;
    const bloom = bloomPassRef.current;
    const grade = gradePassRef.current;
    const rig = highBayRigRef.current;
    const cur = renderSettingsRef.current;
    const cap = resolveCaptureLightingSettings(cur, mode);
    const L = project.factory.lengthM;
    const W = project.factory.widthM;
    const span = Math.max(L, W);
    const isNight = cap.preset === 'night_shift_led';

    // Snapshot previous state
    const prevToneMapping = renderer?.toneMapping;
    const prevExposure = renderer?.toneMappingExposure;
    const prevEnvIntensity = scene?.environmentIntensity;
    const prevFog = scene?.fog ?? null;
    const prevKeyPos = keyLight?.position.clone();
    const prevKeyColor = keyLight?.color.clone();
    const prevKeyIntensity = keyLight?.intensity;
    const prevHemiIntensity = hemi?.intensity;
    const prevRimColor = rim?.color.clone();
    const prevRimIntensity = rim?.intensity;
    const prevBloomStrength = bloom?.strength;
    const prevBloomThreshold = bloom?.threshold;
    const prevBloomRadius = bloom?.radius;
    const prevGrade = grade
      ? {
          contrast: grade.uniforms.uContrast.value,
          saturation: grade.uniforms.uSaturation.value,
          warmth: grade.uniforms.uWarmth.value,
          vignette: grade.uniforms.uVignette.value,
        }
      : null;
    const prevBeamVis = rig ? rig.beamMeshes.map((m) => m.visible) : [];
    const prevBeamOpacity = rig ? rig.beamMat.opacity : 0;

    // Apply unified capture lighting
    if (renderer) {
      renderer.toneMapping = resolveThreeToneMapping(cap.toneMapping);
      renderer.toneMappingExposure = cap.exposure;
    }
    if (scene) {
      scene.environmentIntensity = cap.ambientIntensity;
      const skyPalette = computeSkyPalette(cap.sunElevationDeg, isNight, theme === 'dark', walkMode3D);
      const baseFogDensity = isNight
        ? Math.min(0.0048, 0.36 / Math.max(45, span))
        : Math.min(0.002, 0.22 / Math.max(45, span));
      const effFog = baseFogDensity * Math.max(0, cap.fogMultiplier);
      scene.fog = effFog > 0.00002 ? new THREE.FogExp2(skyPalette.fogHex, effFog) : null;
    }
    if (keyLight) {
      const sunRadius = Math.max(55, span * 0.95);
      const sunPos = computeSunPosition(L * 0.5, W * 0.5, sunRadius, cap.sunElevationDeg, cap.sunAzimuthDeg);
      keyLight.position.set(sunPos.x, sunPos.y, sunPos.z);
      keyLight.target.position.set(L / 2, 0, W / 2);
      keyLight.target.updateMatrixWorld();
      const sunKelvin = isNight
        ? 7500
        : cap.sunElevationDeg <= 18
        ? 3100
        : cap.sunElevationDeg <= 32
        ? 4400
        : 5600;
      keyLight.color.setHex(kelvinToRgbHex(sunKelvin));
      keyLight.intensity = cap.sunIntensity;
    }
    if (hemi) {
      hemi.intensity = Math.max(0.12, cap.ambientIntensity * (isNight ? 0.45 : 0.85));
    }
    if (rim) {
      rim.color.setHex(kelvinToRgbHex(Math.min(8500, cap.lightTempKelvin + 900)));
      rim.intensity = Math.max(0.1, cap.ambientIntensity * 0.55);
    }
    if (bloom) {
      bloom.strength = cap.bloomStrength;
      bloom.threshold = DEFAULT_BLOOM_THRESHOLD;
      bloom.radius = DEFAULT_BLOOM_RADIUS;
    }
    if (grade) {
      grade.uniforms.uContrast.value = cap.contrast;
      grade.uniforms.uSaturation.value = cap.saturation;
      grade.uniforms.uWarmth.value = Math.max(-0.6, Math.min(0.6, (5200 - cap.lightTempKelvin) / 3000));
      grade.uniforms.uVignette.value = cap.vignette;
    }
    if (rig) {
      const showBeams = Boolean(cap.volumetricBeams && cap.highBayIntensity > 0.05);
      rig.beamMat.opacity = showBeams ? Math.min(0.045, 0.012 + cap.highBayIntensity * 0.015) : 0;
      rig.beamMeshes.forEach((cone) => {
        cone.visible = showBeams;
      });
    }
    if (renderer) {
      renderer.shadowMap.needsUpdate = true;
    }

    return () => {
      if (renderer && prevToneMapping !== undefined && prevExposure !== undefined) {
        renderer.toneMapping = prevToneMapping;
        renderer.toneMappingExposure = prevExposure;
      }
      if (scene) {
        if (prevEnvIntensity !== undefined) scene.environmentIntensity = prevEnvIntensity;
        scene.fog = prevFog;
      }
      if (keyLight && prevKeyPos && prevKeyColor && prevKeyIntensity !== undefined) {
        keyLight.position.copy(prevKeyPos);
        keyLight.color.copy(prevKeyColor);
        keyLight.intensity = prevKeyIntensity;
      }
      if (hemi && prevHemiIntensity !== undefined) {
        hemi.intensity = prevHemiIntensity;
      }
      if (rim && prevRimColor && prevRimIntensity !== undefined) {
        rim.color.copy(prevRimColor);
        rim.intensity = prevRimIntensity;
      }
      if (bloom && prevBloomStrength !== undefined && prevBloomThreshold !== undefined && prevBloomRadius !== undefined) {
        bloom.strength = prevBloomStrength;
        bloom.threshold = prevBloomThreshold;
        bloom.radius = prevBloomRadius;
      }
      if (grade && prevGrade) {
        grade.uniforms.uContrast.value = prevGrade.contrast;
        grade.uniforms.uSaturation.value = prevGrade.saturation;
        grade.uniforms.uWarmth.value = prevGrade.warmth;
        grade.uniforms.uVignette.value = prevGrade.vignette;
      }
      if (rig) {
        rig.beamMat.opacity = prevBeamOpacity;
        rig.beamMeshes.forEach((cone, idx) => {
          cone.visible = prevBeamVis[idx] ?? false;
        });
      }
      if (renderer) {
        renderer.shadowMap.needsUpdate = true;
      }
    };
  };

  const handleRenderPhoto = async () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const container = mountRef.current;
    if (!renderer || !scene || !camera || !container) return;

    setIsRenderingPhoto(true);
    try {
      const gl = renderer.getContext();
      const maxDim = Math.min(
        4096,
        Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096)
      );
      const origW = Math.max(100, container.clientWidth);
      const origH = Math.max(100, container.clientHeight);
      const origPr = renderer.getPixelRatio();
      const origAspect = camera.aspect;
      const prevGridVis = gridHelperRef.current?.visible ?? true;
      const prevZoneVis = zoneMeshesRef.current.map((z) => z.visible);
      const prevBadgeVis = workerBadgesRef.current.map((b) => b.visible);

      const { width: targetW, height: targetH } = resolvePhotoDimensions(
        photoOptions.resolution,
        photoOptions.aspectRatio,
        origW,
        origH,
        maxDim
      );

      if (photoOptions.hideGridAndZones) {
        if (gridHelperRef.current) gridHelperRef.current.visible = false;
        zoneMeshesRef.current.forEach((z) => {
          z.visible = false;
        });
        workerBadgesRef.current.forEach((b) => {
          b.visible = false;
        });
      }

      const restoreLighting = applyTemporaryCaptureLighting(photoOptions.lightingMode);

      try {
        camera.aspect = targetW / targetH;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(1);
        renderer.setSize(targetW, targetH, false);
        if (composerRef.current) {
          composerRef.current.setPixelRatio(1);
          composerRef.current.setSize(targetW, targetH);
        }
        renderer.shadowMap.needsUpdate = true;

        // Render two frames so shadow map & post-processing bloom settle crisply at target resolution
        const useComposer =
          !isSoftwareGl && composerRef.current && renderSettingsRef.current.quality !== 'performance';
        if (useComposer && composerRef.current) {
          composerRef.current.render();
          composerRef.current.render();
        } else {
          renderer.render(scene, camera);
        }

        const outCanvas = document.createElement('canvas');
        outCanvas.width = targetW;
        outCanvas.height = targetH;
        const outCtx = outCanvas.getContext('2d');
        if (!outCtx) throw new Error('2D canvas unavailable');

        const overlayMeta = buildProjectOverlayMeta(project, isAr);
        compositeCinemaFrame(renderer.domElement, outCtx, targetW, targetH, {
          ...overlayMeta,
          cinemaLetterbox: photoOptions.cinemaLetterbox,
          includeWatermark: photoOptions.includeWatermark,
        });

        const mime = photoOptions.format === 'jpeg' ? 'image/jpeg' : 'image/png';
        const dataUrl =
          photoOptions.format === 'jpeg'
            ? outCanvas.toDataURL(mime, 0.95)
            : outCanvas.toDataURL(mime);
        const safeSlug = (project.name || 'mk-linesim')
          .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_')
          .slice(0, 40);
        const filename = `${safeSlug}_render_${targetW}x${targetH}.${photoOptions.format === 'jpeg' ? 'jpg' : 'png'}`;

        downloadMediaFile(dataUrl, filename);
        setLastRenderedPhoto({
          dataUrl,
          filename,
          width: targetW,
          height: targetH,
          format: photoOptions.format,
        });
        setToast(
          isAr
            ? `تم ريندر وتحميل الصورة بدقة ${targetW}×${targetH} بنجاح!`
            : `Rendered & saved ${targetW}×${targetH} studio photograph!`,
          'success'
        );
      } finally {
        restoreLighting();
        // Restore exact viewport state seamlessly
        if (photoOptions.hideGridAndZones) {
          if (gridHelperRef.current) gridHelperRef.current.visible = prevGridVis;
          zoneMeshesRef.current.forEach((z, idx) => {
            z.visible = prevZoneVis[idx] ?? true;
          });
          workerBadgesRef.current.forEach((b, idx) => {
            b.visible = prevBadgeVis[idx] ?? true;
          });
        }
        camera.aspect = origAspect;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(origPr);
        renderer.setSize(origW, origH, false);
        if (composerRef.current) {
          composerRef.current.setPixelRatio(origPr);
          composerRef.current.setSize(origW, origH);
        }
      }
    } catch (err) {
      setToast(
        isAr
          ? `تعذر ريندر الصورة: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`
          : `Photo render failed: ${err instanceof Error ? err.message : 'Unexpected error'}`,
        'error'
      );
    } finally {
      setIsRenderingPhoto(false);
    }
  };

  const handleStopVideoRecording = () => {
    const sess = videoSessionRef.current;
    if (sess && sess.active) {
      sess.stopNow();
    }
  };

  const handleStartVideoRecording = async () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const container = mountRef.current;
    if (!renderer || !scene || !camera || !controls || !container) return;
    if (videoSessionRef.current?.active) return;

    const resMeta = VIDEO_RESOLUTION_BASE[videoOptions.resolution] || VIDEO_RESOLUTION_BASE.fhd_1080p;
    const targetW = resMeta.width;
    const targetH = resMeta.height;
    const targetFps = Math.max(15, Math.min(60, Math.round(videoOptions.fps || 30)));
    const bitrateBps = resolveVideoBitrateBps(videoOptions.resolution, videoOptions.bitrateMbps);
    const shotMode = videoOptions.directorShot;
    const durationSec = Math.max(1, videoOptions.durationSec);
    const cinemaLetterbox = videoOptions.cinemaLetterbox;
    const includeWatermark = videoOptions.includeWatermark;
    const hideGridAndZones = videoOptions.hideGridAndZones;
    const lightingMode = videoOptions.lightingMode;
    const needsOverlayComposite = cinemaLetterbox || includeWatermark;

    const origW = Math.max(100, container.clientWidth);
    const origH = Math.max(100, container.clientHeight);
    const origPr = renderer.getPixelRatio();
    const origAspect = camera.aspect;
    const savedCamPos = camera.position.clone();
    const savedTarget = controls.target.clone();
    const prevGridVis = gridHelperRef.current?.visible ?? true;
    const prevZoneVis = zoneMeshesRef.current.map((z) => z.visible);
    const prevBadgeVis = workerBadgesRef.current.map((b) => b.visible);

    // Auto-start live DES playback so machinery, conveyors & products move dynamically in the video
    if (videoOptions.autoRunSimulation && storeRef.current.simSnapshot.status !== 'running') {
      try {
        storeRef.current.startSimulation();
      } catch {
        // non-fatal if simulation cannot start (e.g. blank factory)
      }
    }

    // Attempt deterministic WebCodecs VideoEncoder + MP4/WebM muxer first (decoupled from live loop)
    let webCodecsExporter: WebCodecsVideoExporter | null = null;
    try {
      webCodecsExporter = await WebCodecsVideoExporter.create(targetW, targetH, targetFps, bitrateBps);
    } catch (err) {
      console.warn('[MK-LineSim Video] WebCodecs initialization failed, falling back to MediaRecorder:', err);
      webCodecsExporter = null;
    }

    const applyHideOverlays = () => {
      if (hideGridAndZones) {
        if (gridHelperRef.current) gridHelperRef.current.visible = false;
        zoneMeshesRef.current.forEach((zm) => {
          zm.visible = false;
        });
        workerBadgesRef.current.forEach((wb) => {
          wb.visible = false;
        });
      }
    };

    const restoreViewportState = (restoreLighting: () => void) => {
      restoreLighting();
      if (hideGridAndZones) {
        if (gridHelperRef.current) gridHelperRef.current.visible = prevGridVis;
        zoneMeshesRef.current.forEach((zm, idx) => {
          zm.visible = prevZoneVis[idx] ?? true;
        });
        workerBadgesRef.current.forEach((wb, idx) => {
          wb.visible = prevBadgeVis[idx] ?? true;
        });
      }
      camera.aspect = origAspect;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(origPr);
      renderer.setSize(origW, origH, false);
      if (composerRef.current) {
        composerRef.current.setPixelRatio(origPr);
        composerRef.current.setSize(origW, origH);
      }
      if (shotMode !== 'manual') {
        camera.position.copy(savedCamPos);
        controls.target.copy(savedTarget);
        controls.update();
      }
    };

    const renderStudioFrame = () => {
      if (!isSoftwareGl && composerRef.current && renderSettingsRef.current.quality !== 'performance') {
        composerRef.current.render();
      } else {
        renderer.render(scene, camera);
      }
    };

    // ─── PRIMARY PATH: Deterministic Fixed-Step WebCodecs VideoEncoder + MP4/WebM Muxer ───
    if (webCodecsExporter) {
      const exporter = webCodecsExporter;
      let stopRequested = false;
      let aborted = false;
      const wallStartMs = performance.now();
      const totalFrames = computeTargetFrameCount(durationSec, targetFps);
      const frameStepDt = 1 / targetFps;
      const autoTickSim = videoOptions.autoRunSimulation;

      // Always render at exact requested native resolution (1920x1080 or 3840x2160)
      const renderW = targetW;
      const renderH = targetH;
      const needsCanvasCopy = needsOverlayComposite;

      let compCanvas: HTMLCanvasElement | null = null;
      let compCtx: CanvasRenderingContext2D | null = null;
      if (needsCanvasCopy) {
        compCanvas = document.createElement('canvas');
        compCanvas.width = targetW;
        compCanvas.height = targetH;
        compCtx = compCanvas.getContext('2d', { alpha: false });
        if (compCtx) {
          compCtx.imageSmoothingEnabled = true;
          compCtx.imageSmoothingQuality = 'high';
        }
      }

      const restoreLighting = applyTemporaryCaptureLighting(lightingMode);
      applyHideOverlays();

      // Resize WebGL renderer to exact target resolution (1920x1080 / 3840x2160)
      camera.aspect = targetW / targetH;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(1);
      renderer.setSize(renderW, renderH, false);
      if (composerRef.current) {
        composerRef.current.setPixelRatio(1);
        composerRef.current.setSize(renderW, renderH);
      }
      renderer.shadowMap.needsUpdate = true;

      if (shotMode !== 'manual') {
        setRenderStudioOpen(false);
      }
      setIsRecordingVideo(true);
      setRecordingElapsedSec(0);
      setRecordingProgressPct(0);
      setRecordingFramesRendered(0);
      setRecordingTargetFrames(totalFrames);

      const finishWebCodecs = async () => {
        try {
          if (aborted) {
            exporter.abort();
            return;
          }
          const result = await exporter.finalize();
          const wallElapsedSec = Math.max(0.05, (performance.now() - wallStartMs) / 1000);
          const { meanIntervalMs, intervalVariancePct } = computeFrameIntervalStats(result.frameTimestampsMs);
          const telemetry: VideoCaptureTelemetry = {
            width: result.width,
            height: result.height,
            targetFps: result.fps,
            bitrateBps,
            framesDrawn: result.framesEncoded,
            durationSec: result.mediaDurationSec,
            effectiveFps: Number((result.framesEncoded / Math.max(0.001, result.mediaDurationSec)).toFixed(2)),
            meanIntervalMs,
            intervalVariancePct,
            encoderBackend: result.backend,
            codec: result.codec,
            actualBitrateMbps: result.actualBitrateMbps,
            fileSizeBytes: result.blob.size,
            wallElapsedSec: Number(wallElapsedSec.toFixed(2)),
            lightingMode,
          };
          const win = window as unknown as {
            __mkLineSimLastVideoStats?: VideoCaptureTelemetry;
            __mkLineSimLastVideoBlob?: Blob;
          };
          win.__mkLineSimLastVideoStats = telemetry;
          win.__mkLineSimLastVideoBlob = result.blob;

          const sizeMb = (result.blob.size / (1024 * 1024)).toFixed(2);
          const safeSlug = (storeRef.current.project.name || 'mk-linesim')
            .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_')
            .slice(0, 40);
          const filename = `${safeSlug}_${shotMode}_${targetW}x${targetH}.${result.ext}`;
          downloadMediaFile(result.blob, filename);

          setLastRenderedVideo((prev) => {
            if (prev?.url) URL.revokeObjectURL(prev.url);
            return {
              url: URL.createObjectURL(result.blob),
              filename,
              durationSec: result.mediaDurationSec,
              sizeMb,
              mimeType: result.mimeType,
            };
          });

          setToast(
            isAr
              ? `تم تصوير وحفظ الفيديو السينمائي (${targetW}×${targetH} · ${result.mediaDurationSec.toFixed(1)}ث · ${result.framesEncoded} إطار · ${result.actualBitrateMbps} Mbps · ${sizeMb} MB)!`
              : `Cinema video saved (${targetW}×${targetH} · ${result.mediaDurationSec.toFixed(1)}s · ${result.framesEncoded} frames · ${result.actualBitrateMbps} Mbps · ${sizeMb} MB)!`,
            'success'
          );
        } catch (err) {
          console.error('[MK-LineSim Video] WebCodecs finalization failed:', err);
          setToast(
            isAr
              ? `تعذر إنهاء تسجيل الفيديو: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`
              : `Video encoding failed: ${err instanceof Error ? err.message : 'Unexpected error'}`,
            'error'
          );
        } finally {
          restoreViewportState(restoreLighting);
          videoSessionRef.current = null;
          setIsRecordingVideo(false);
          setRecordingElapsedSec(0);
          setRecordingProgressPct(0);
          setRecordingFramesRendered(0);
          setRecordingTargetFrames(0);
        }
      };

      // Strict deterministic fixed-step loop for ALL shot modes (director shots & manual):
      // Pause the live rAF loop completely so capture drives every single frame i = 0..N-1 at t = i / fps
      // and auto-stops cleanly when frame counter reaches totalFrames.
      videoSessionRef.current = {
        active: true,
        deterministicMode: true,
        stopNow: () => {
          stopRequested = true;
        },
        abortNow: () => {
          aborted = true;
          stopRequested = true;
          exporter.abort();
        },
      };

      let lastUiYieldMs = performance.now();

      try {
        for (let i = 0; i < totalFrames; i++) {
          if (stopRequested || aborted) break;
          const st = storeRef.current;

          if (shotMode !== 'manual') {
            const progress = totalFrames > 1 ? i / (totalFrames - 1) : 1;
            const pose = evaluateDirectorCameraPose(
              shotMode,
              progress,
              st.project.factory,
              st.project.layoutObjects
            );
            camera.position.set(pose.position.x, pose.position.y, pose.position.z);
            camera.lookAt(pose.lookAt.x, pose.lookAt.y, pose.lookAt.z);
            camera.updateMatrixWorld();
          } else {
            controls.update();
            camera.updateMatrixWorld();
          }

          // Advance DES simulation & worker skeletal animations deterministically at exact t = i / fps
          if (i > 0) {
            if (autoTickSim || st.simSnapshot.status === 'running') {
              st.tickSimulation(frameStepDt);
            }
            if (workerMixersRef.current.size > 0) {
              for (const entry of workerMixersRef.current.values()) {
                entry.mixer.update(frameStepDt);
              }
            }
          }

          // Render frame i synchronously using clean studio lighting (zero UI/HUD/watermark on canvas)
          renderStudioFrame();

          // Encode frame i at explicit timestamp i / fps and strictly await encoder completion
          if (needsCanvasCopy && compCanvas && compCtx) {
            const overlayMeta = buildProjectOverlayMeta(st.project, st.language === 'ar');
            compositeCinemaFrame(renderer.domElement, compCtx, targetW, targetH, {
              ...overlayMeta,
              cinemaLetterbox,
              includeWatermark,
            });
            await exporter.encodeFrame(compCanvas, i);
          } else {
            await exporter.encodeFrame(renderer.domElement, i);
          }

          // Update honest frame-based progress indicator and yield via setTimeout(0) (never rAF)
          const renderedCount = i + 1;
          const nowMs = performance.now();
          if (nowMs - lastUiYieldMs >= 120 || renderedCount === totalFrames || renderedCount === 1) {
            lastUiYieldMs = nowMs;
            setRecordingFramesRendered(renderedCount);
            setRecordingProgressPct(Math.min(100, (renderedCount / totalFrames) * 100));
            setRecordingElapsedSec(renderedCount / targetFps);
            await new Promise<void>((r) => window.setTimeout(r, 0));
          }
        }
      } catch (err) {
        console.error('[MK-LineSim Video] Deterministic frame render error:', err);
        aborted = true;
        setToast(
          isAr
            ? `فشل ريندر إطار الفيديو: ${err instanceof Error ? err.message : 'خطأ'}`
            : `Video frame render failed: ${err instanceof Error ? err.message : 'Error'}`,
          'error'
        );
      }

      await finishWebCodecs();
      return;
    }

    // ─── FALLBACK PATH: MediaRecorder (only for browsers lacking WebCodecs VideoEncoder) ───
    if (typeof MediaRecorder === 'undefined') {
      setToast(
        isAr
          ? 'المتصفح الحالي لا يدعم تسجيل الفيديو (WebCodecs / MediaRecorder).'
          : 'This browser does not support video capture (WebCodecs / MediaRecorder).',
        'error'
      );
      return;
    }

    const compCanvas = document.createElement('canvas');
    compCanvas.width = targetW;
    compCanvas.height = targetH;
    const compCtx = compCanvas.getContext('2d', { alpha: false });
    if (!compCtx || typeof compCanvas.captureStream !== 'function') {
      setToast(
        isAr ? 'ميزة captureStream غير مدعومة في هذا المتصفح.' : 'Canvas captureStream is not supported here.',
        'error'
      );
      return;
    }

    const { mimeType, ext } = pickBestVideoMimeType();
    type TrackWithRequestFrame = MediaStreamTrack & { requestFrame?: () => void };
    let stream = compCanvas.captureStream(0);
    let videoTrack = (stream.getVideoTracks()[0] as TrackWithRequestFrame | undefined) ?? null;
    if (!videoTrack || typeof videoTrack.requestFrame !== 'function') {
      stream.getTracks().forEach((tr) => tr.stop());
      stream = compCanvas.captureStream(targetFps);
      videoTrack = null;
    }

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrateBps });
    } catch {
      recorder = new MediaRecorder(stream);
    }

    const restoreLighting = applyTemporaryCaptureLighting(lightingMode);
    applyHideOverlays();

    camera.aspect = targetW / targetH;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(1);
    renderer.setSize(targetW, targetH, false);
    if (composerRef.current) {
      composerRef.current.setPixelRatio(1);
      composerRef.current.setSize(targetW, targetH);
    }

    const chunks: BlobPart[] = [];
    const frameTimestampsMs: number[] = [];
    const startTimeMs = performance.now();
    let framesDrawn = 0;
    let frameTimer = 0;
    let active = true;

    const pushFallbackFrame = () => {
      if (!active) return;
      const nowMs = performance.now();
      const elapsedSec = Math.max(0, (nowMs - startTimeMs) / 1000);
      const st = storeRef.current;
      if (shotMode !== 'manual') {
        const progress = Math.min(1, elapsedSec / durationSec);
        const pose = evaluateDirectorCameraPose(shotMode, progress, st.project.factory, st.project.layoutObjects);
        camera.position.set(pose.position.x, pose.position.y, pose.position.z);
        camera.lookAt(pose.lookAt.x, pose.lookAt.y, pose.lookAt.z);
        camera.updateMatrixWorld();
      }
      renderStudioFrame();
      const overlayMeta = buildProjectOverlayMeta(st.project, st.language === 'ar');
      compositeCinemaFrame(renderer.domElement, compCtx, targetW, targetH, {
        ...overlayMeta,
        cinemaLetterbox,
        includeWatermark,
      });
      if (videoTrack && typeof videoTrack.requestFrame === 'function') {
        videoTrack.requestFrame();
      }
      framesDrawn++;
      frameTimestampsMs.push(performance.now());
      setRecordingElapsedSec(elapsedSec);
      if (shotMode !== 'manual') {
        setRecordingProgressPct(Math.min(100, (elapsedSec / durationSec) * 100));
        if (elapsedSec >= durationSec && framesDrawn >= 1) {
          stopFallback();
        }
      }
    };

    const stopFallback = () => {
      if (!active) return;
      active = false;
      window.clearInterval(frameTimer);
      window.setTimeout(() => {
        try {
          if (recorder.state === 'recording' && typeof recorder.requestData === 'function') {
            recorder.requestData();
          }
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          // ignore
        }
      }, 40);
    };

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      const elapsedSec = Math.max(0.1, (performance.now() - startTimeMs) / 1000);
      const { meanIntervalMs, intervalVariancePct } = computeFrameIntervalStats(frameTimestampsMs);
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
      const actualBitrateMbps = Number(((blob.size * 8) / elapsedSec / 1_000_000).toFixed(2));
      (window as unknown as { __mkLineSimLastVideoStats?: VideoCaptureTelemetry }).__mkLineSimLastVideoStats = {
        width: targetW,
        height: targetH,
        targetFps,
        bitrateBps,
        framesDrawn,
        durationSec: Number(elapsedSec.toFixed(3)),
        effectiveFps: Number((framesDrawn / elapsedSec).toFixed(2)),
        meanIntervalMs,
        intervalVariancePct,
        encoderBackend: 'mediarecorder',
        codec: mimeType,
        actualBitrateMbps,
        fileSizeBytes: blob.size,
        wallElapsedSec: Number(elapsedSec.toFixed(2)),
        lightingMode,
      };
      stream.getTracks().forEach((tr) => tr.stop());
      restoreViewportState(restoreLighting);
      const sizeMb = (blob.size / (1024 * 1024)).toFixed(2);
      const safeSlug = (storeRef.current.project.name || 'mk-linesim')
        .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_')
        .slice(0, 40);
      const filename = `${safeSlug}_${shotMode}_${targetW}x${targetH}.${ext}`;
      downloadMediaFile(blob, filename);
      setLastRenderedVideo((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return { url: URL.createObjectURL(blob), filename, durationSec: elapsedSec, sizeMb, mimeType };
      });
      videoSessionRef.current = null;
      setIsRecordingVideo(false);
      setRecordingElapsedSec(0);
      setRecordingProgressPct(0);
    };

    videoSessionRef.current = {
      active: true,
      deterministicMode: false,
      stopNow: stopFallback,
      abortNow: stopFallback,
    };
    setIsRecordingVideo(true);
    setRecordingElapsedSec(0);
    setRecordingProgressPct(0);
    recorder.start(250);
    pushFallbackFrame();
    frameTimer = window.setInterval(pushFallbackFrame, 1000 / targetFps);
    if (shotMode !== 'manual') {
      setRenderStudioOpen(false);
    }
  };

  return (
    <div
      ref={rootContainerRef}
      tabIndex={-1}
      data-walk-fullscreen={walkMode3D ? 'true' : 'false'}
      className={
        walkMode3D
          ? 'fixed inset-0 z-[120] w-screen h-[100dvh] overflow-hidden bg-neutral-950 touch-none select-none outline-none'
          : 'relative w-full h-full overflow-hidden bg-slate-200 dark:bg-neutral-950 touch-none outline-none'
      }
    >
      <div
        ref={mountRef}
        className={`w-full h-full touch-none ${walkMode3D ? 'cursor-crosshair' : ''}`}
      />

      {/* FLOATING LIVE RECORDING INDICATOR (honest frame progress — never a wall-clock timer) */}
      {isRecordingVideo && (
        <div
          data-testid="live-recording-pill"
          dir="ltr"
          className="pointer-events-auto absolute top-3 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 rounded-full border border-rose-400/70 bg-neutral-950/90 px-3.5 py-1.5 text-xs font-mono-tabular text-white shadow-2xl backdrop-blur-md"
        >
          <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse" />
          <span className="font-bold text-rose-300">
            {recordingTargetFrames > 0
              ? `Frame ${recordingFramesRendered} / ${recordingTargetFrames} · ${Math.round(recordingProgressPct)}%`
              : `Frame ${recordingFramesRendered}`}
          </span>
          <button
            type="button"
            onClick={handleStopVideoRecording}
            className="flex items-center gap-1 rounded-full bg-rose-600 hover:bg-rose-500 px-2.5 py-1 min-h-[44px] sm:min-h-0 text-[11px] font-bold text-white"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>{isAr ? 'إيقاف' : 'Stop'}</span>
          </button>
        </div>
      )}

      {/* VISIBLE GLB MODEL FALLBACK WARNING (never silently hide missing 3D models) */}
      {glbLoadFailures.length > 0 && !isRecordingVideo && (
        <div
          data-testid="glb-load-failure-badge"
          className="pointer-events-none absolute top-11 left-3 z-30 flex items-center gap-1.5 rounded-lg border border-rose-400/80 bg-rose-950/90 px-2.5 py-1 text-[11px] font-semibold text-rose-100 shadow-lg"
        >
          <span>⚠</span>
          <span>
            {isAr
              ? `تعذر تحميل ${glbLoadFailures.length} نموذج 3D (تم عرض مؤشر احتياطي)`
              : `${glbLoadFailures.length} 3D model(s) failed to load — fallback marker shown`}
          </span>
        </div>
      )}

      {/* NORMAL 3D MODE OVERLAYS (hidden when inside immersive Walk Mode) */}
      {!walkMode3D && (
        <>
          <div className="pointer-events-none absolute top-3 left-3 z-10 flex items-center gap-2 rounded bg-neutral-900/80 px-2.5 py-1 text-[10px] sm:text-[11px] font-mono-tabular text-neutral-100 max-w-[45%] truncate">
            <span>{t.labels.viewport3d}</span>
            <span aria-hidden="true">·</span>
            <span>{t.camera[cameraPreset]}</span>
          </div>

          <div className="absolute top-3 right-3 z-20 flex flex-wrap items-center justify-end gap-1.5 max-w-[65%]">
            <button
              type="button"
              data-testid="toggle-render-studio"
              onClick={() => setRenderStudioOpen((v) => !v)}
              title={isAr ? 'استوديو الريندر والإضاءة وتصوير صور 4K وفيديو' : 'Render, Lighting & Cinema Photo/Video Studio'}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold shadow-md transition-all ${
                renderStudioOpen
                  ? 'bg-amber-500 border-amber-300 text-neutral-950'
                  : 'bg-neutral-900/90 border-amber-400/50 text-amber-300 hover:bg-neutral-800'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'الريندر والتصوير' : 'Render Studio'}</span>
            </button>

            <div className="flex items-center gap-1 rounded-md bg-neutral-900/85 border border-neutral-700 px-2 py-1 text-[11px] text-neutral-100 shadow">
              <Building2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <select
                data-testid="factory-env-select"
                aria-label={isAr ? 'نوع مبنى وبيئة المصنع ثلاثية الأبعاد' : '3D Factory building environment type'}
                value={factoryEnvironment}
                onChange={(e) => setFactoryEnvironment(e.target.value as FactoryEnvironmentTheme)}
                className="bg-transparent text-[11px] font-medium text-neutral-100 outline-none cursor-pointer"
              >
                <option value="industrial_hangar" className="bg-neutral-900 text-neutral-100">
                  {isAr ? 'هانجر صناعي' : 'Steel Hangar'}
                </option>
                <option value="modern_cleanroom" className="bg-neutral-900 text-neutral-100">
                  {isAr ? 'مبنى صناعي حديث' : 'Modern Building'}
                </option>
                <option value="open_daylight" className="bg-neutral-900 text-neutral-100">
                  {isAr ? 'سماء مفتوحة' : 'Open Daylight'}
                </option>
                <option value="night_shift" className="bg-neutral-900 text-neutral-100">
                  {isAr ? 'وردية ليلية' : 'Night Shift'}
                </option>
              </select>
            </div>

            <button
              type="button"
              data-testid="toggle-walk-3d"
              onClick={handleEnterOrExitWalk}
              className="flex items-center gap-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold text-white shadow-md transition-all"
            >
              <Footprints className="w-3.5 h-3.5" />
              <span>{isAr ? 'تجوّل داخل المصنع' : 'Walk Inside Factory'}</span>
            </button>

            <button
              type="button"
              data-testid="drive-forklift-3d"
              onClick={() => handleSwitchDriveMode('forklift')}
              title={isAr ? 'سواقة الكلارك الديزل داخل وخارج الهنجر' : 'Drive Diesel Forklift inside & outside hangar'}
              className="flex items-center gap-1 rounded-md bg-amber-500 hover:bg-amber-600 px-2.5 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold text-neutral-950 shadow-md transition-all"
            >
              <Truck className="w-3.5 h-3.5" />
              <span>{isAr ? 'كلارك' : 'Forklift'}</span>
            </button>

            <button
              type="button"
              data-testid="drive-truck-3d"
              onClick={() => handleSwitchDriveMode('semi_trailer')}
              title={isAr ? 'سواقة المقطورة / التريلا لاختبار رصيف التحميل والتعتيق' : 'Drive Semi-Trailer Truck around compound & loading dock'}
              className="flex items-center gap-1 rounded-md bg-sky-600 hover:bg-sky-700 px-2.5 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold text-white shadow-md transition-all"
            >
              <Truck className="w-3.5 h-3.5" />
              <span>{isAr ? 'تريلا' : 'Semi-Truck'}</span>
            </button>
          </div>
        </>
      )}

      {/* IMMERSIVE 100% FULLSCREEN FIRST-PERSON GAME UI (ZERO CLUTTER — dir="ltr" so Left=Walk/Drive, Right=Look ALWAYS!) */}
      {walkMode3D && (
        <div data-testid="walk-hud-3d" dir="ltr" className="pointer-events-none absolute inset-0 z-20">
          {/* Ultra-Slim Top Floating Bar */}
          <div className="absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-2">
            {/* Top-Left: Minimal 1-line steps OR live vehicle telemetry pill */}
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
              {driveMode === 'walk' ? (
                <div className="flex items-center gap-2 rounded-full bg-black/50 border border-white/15 px-3 py-1 text-[11px] font-mono-tabular text-white backdrop-blur-sm">
                  <span data-testid="walk-steps-counter" className="font-semibold text-amber-300">
                    {walkStats.distanceM.toFixed(1)}m · {walkStats.steps} {isAr ? 'خطوة' : 'st'}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] border-l border-white/20 pl-2 text-sky-200">
                    {walkStats.isOutside ? (
                      <>
                        <Sun className="w-3 h-3 text-amber-300 shrink-0" />
                        <span>{isAr ? 'خارج الهنجر' : 'Outdoor'}</span>
                      </>
                    ) : (
                      <>
                        <Building2 className="w-3 h-3 text-emerald-300 shrink-0" />
                        <span>{isAr ? 'داخل الهنجر' : 'Hangar'}</span>
                      </>
                    )}
                  </span>
                  {walkStats.nearestName && (
                    <span className="hidden md:inline-flex items-center gap-1 text-neutral-200 border-l border-white/20 pl-2 max-w-[180px] truncate">
                      <MapPin className="w-3 h-3 text-emerald-400 shrink-0" />
                      <span className="truncate">{walkStats.nearestName}</span>
                    </span>
                  )}
                </div>
              ) : (
                <div
                  data-testid="vehicle-telemetry-pill"
                  className="flex flex-wrap items-center gap-2 rounded-full bg-black/65 border border-amber-400/35 px-3 py-1 text-[11px] font-mono-tabular text-white backdrop-blur-sm"
                >
                  <span
                    className={`rounded px-1.5 py-0.2 font-bold ${
                      vehicleHud.gear === 'R'
                        ? 'bg-red-600 text-white'
                        : vehicleHud.gear === 'D'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-neutral-600 text-white'
                    }`}
                  >
                    {vehicleHud.gear}
                  </span>
                  <span className="font-bold text-amber-300">{vehicleHud.speedKmh} km/h</span>
                  {driveMode === 'forklift' ? (
                    <span className="border-l border-white/20 pl-2 text-sky-200">
                      {isAr ? 'الشوكة' : 'Fork'}: {vehicleHud.forkHeightM.toFixed(2)}m
                    </span>
                  ) : (
                    <span className="border-l border-white/20 pl-2 text-sky-200">
                      {isAr ? 'زاوية المقطورة' : 'Hitch'}: {vehicleHud.articulationDeg}°
                    </span>
                  )}
                  {vehicleHud.nearestDockDistM !== null && (
                    <span className="hidden sm:inline-flex items-center gap-1 border-l border-white/20 pl-2 text-emerald-300">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span>
                        {vehicleHud.nearestDockLabel}: {vehicleHud.nearestDockDistM}m
                      </span>
                    </span>
                  )}
                </div>
              )}

              {/* Sleek 3-Mode Switcher: Walk / Diesel Forklift / Articulated Semi-Trailer */}
              <div
                data-testid="immersive-mode-switcher"
                className="flex items-center gap-0.5 rounded-full bg-black/55 border border-white/15 p-0.5 text-[10px] text-white backdrop-blur-sm"
              >
                <button
                  type="button"
                  data-testid="mode-pill-walk"
                  onClick={() => handleSwitchDriveMode('walk')}
                  className={`rounded-full px-2.5 py-1 font-bold transition-colors ${
                    driveMode === 'walk' ? 'bg-emerald-600 text-white' : 'text-neutral-200 hover:bg-white/15'
                  }`}
                >
                  {isAr ? '🚶 مشي' : '🚶 Walk'}
                </button>
                <button
                  type="button"
                  data-testid="mode-pill-forklift"
                  onClick={() => handleSwitchDriveMode('forklift')}
                  className={`rounded-full px-2.5 py-1 font-bold transition-colors ${
                    driveMode === 'forklift' ? 'bg-amber-500 text-neutral-950' : 'text-neutral-200 hover:bg-white/15'
                  }`}
                >
                  {isAr ? '🚜 كلارك' : '🚜 Forklift'}
                </button>
                <button
                  type="button"
                  data-testid="mode-pill-truck"
                  onClick={() => handleSwitchDriveMode('semi_trailer')}
                  className={`rounded-full px-2.5 py-1 font-bold transition-colors ${
                    driveMode === 'semi_trailer' ? 'bg-sky-600 text-white' : 'text-neutral-200 hover:bg-white/15'
                  }`}
                >
                  {isAr ? '🚛 تريلا' : '🚛 Semi-Truck'}
                </button>
              </div>

              {driveMode === 'walk' && maxAdminFloors >= 2 && (
                <div
                  data-testid="walk-admin-floors"
                  className="flex items-center gap-1 rounded-full bg-black/50 border border-white/15 px-2 py-0.5 text-[10px] text-white backdrop-blur-sm"
                >
                  <span className="text-neutral-300 hidden sm:inline px-0.5">
                    {isAr ? 'الإداري:' : 'Admin:'}
                  </span>
                  {Array.from({ length: maxAdminFloors }, (_, idx) => idx + 1).map((fl) => (
                    <button
                      key={fl}
                      type="button"
                      onClick={() => handleGoToFloor(fl)}
                      className={`rounded-full px-2 py-0.5 font-bold transition-colors ${
                        walkStats.floor === fl
                          ? 'bg-sky-500 text-white'
                          : 'bg-white/10 text-neutral-200 hover:bg-white/25'
                      }`}
                    >
                      {fl}F
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Top-Right: compact icon buttons (Render Studio, Tools Menu, 100% Fullscreen, Exit) */}
            <div className="pointer-events-auto flex items-center gap-1.5">
              <button
                type="button"
                data-testid="walk-btn-render-studio"
                onClick={() => {
                  setWalkMenuOpen(false);
                  setRenderStudioOpen((v) => !v);
                }}
                title={isAr ? 'استوديو الريندر والإضاءة والتصوير' : 'Render, Lighting & Cinema Studio'}
                className={`flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-sm transition-colors ${
                  renderStudioOpen
                    ? 'bg-amber-500 border-amber-200 text-neutral-950'
                    : 'bg-black/45 border-amber-400/50 text-amber-300 hover:bg-black/70'
                }`}
              >
                <Sparkles className="w-4 h-4" />
              </button>

              <button
                type="button"
                data-testid="walk-btn-tools-menu"
                onClick={() => {
                  setRenderStudioOpen(false);
                  setWalkMenuOpen((v) => !v);
                }}
                title={isAr ? 'إعدادات الجولة والمبنى والأصوات' : 'Walk Settings, Building & Teleports'}
                className={`flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-sm transition-colors ${
                  walkMenuOpen
                    ? 'bg-emerald-600/90 border-emerald-300 text-white'
                    : 'bg-black/45 border-white/20 text-white hover:bg-black/70'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>

              <button
                type="button"
                data-testid="walk-btn-fullscreen"
                onClick={toggleNativeFullscreen}
                title={isAr ? 'ملء الشاشة 100%' : '100% Fullscreen'}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 border border-white/20 text-white hover:bg-black/70 backdrop-blur-sm"
              >
                {nativeFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>

              <button
                type="button"
                data-testid="toggle-walk-3d"
                onClick={handleEnterOrExitWalk}
                title={isAr ? 'خروج من التجول (ESC)' : 'Exit Walk (ESC)'}
                className="flex h-9 items-center gap-1 rounded-full bg-red-600/90 hover:bg-red-700 px-3 text-xs font-bold text-white shadow-lg"
              >
                <X className="w-4 h-4" />
                <span className="hidden sm:inline">{isAr ? 'خروج' : 'Exit'}</span>
              </button>
            </div>
          </div>

          {/* Collapsible Options Drawer (ONLY opens when user taps top-right settings icon!) */}
          {walkMenuOpen && (
            <div
              data-testid="walk-options-popover"
              dir={isAr ? 'rtl' : 'ltr'}
              className="pointer-events-auto absolute top-14 right-3 z-30 w-72 max-w-[85vw] flex flex-col gap-2.5 rounded-xl bg-neutral-950/92 border border-white/15 p-3 text-[11px] text-neutral-100 shadow-2xl backdrop-blur-md"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-amber-300 flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5" />
                  {isAr ? 'خلفية ومبنى المصنع' : 'Factory Environment'}
                </span>
                <select
                  data-testid="factory-env-select"
                  aria-label={isAr ? 'نوع مبنى وبيئة المصنع ثلاثية الأبعاد' : '3D Factory building environment type'}
                  value={factoryEnvironment}
                  onChange={(e) => setFactoryEnvironment(e.target.value as FactoryEnvironmentTheme)}
                  className="rounded bg-neutral-800 border border-neutral-700 px-2 py-1 text-[11px] text-white outline-none"
                >
                  <option value="industrial_hangar">{isAr ? 'هانجر صناعي' : 'Steel Hangar'}</option>
                  <option value="modern_cleanroom">{isAr ? 'مبنى حديث' : 'Modern Building'}</option>
                  <option value="open_daylight">{isAr ? 'سماء مفتوحة' : 'Open Daylight'}</option>
                  <option value="night_shift">{isAr ? 'وردية ليلية' : 'Night Shift'}</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-neutral-400 w-full">
                  {isAr ? 'انتقال سريع للأقسام والخارج:' : 'Quick Teleport:'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    handleTeleport('outdoor');
                    setWalkMenuOpen(false);
                  }}
                  className="rounded bg-amber-600/85 hover:bg-amber-500 px-2 py-1 text-[10px] font-semibold text-white"
                >
                  {isAr ? 'الساحة الخارجية والشمس ☀️' : 'Outdoor Yard & Sun'}
                </button>
                {maxAdminFloors >= 2 && (
                  <button
                    type="button"
                    onClick={() => {
                      handleTeleport('admin');
                      setWalkMenuOpen(false);
                    }}
                    className="rounded bg-sky-600/85 hover:bg-sky-500 px-2 py-1 text-[10px] font-semibold text-white"
                  >
                    {isAr ? 'المبنى الإداري (دور 2)' : 'Admin Building 2F'}
                  </button>
                )}
                {hasEpoxy && (
                  <button
                    type="button"
                    onClick={() => {
                      handleTeleport('epoxy');
                      setWalkMenuOpen(false);
                    }}
                    className="rounded bg-neutral-800 hover:bg-orange-700 px-2 py-1 text-[10px]"
                  >
                    {isAr ? 'فرن الإيبوكسي' : 'Epoxy Oven'}
                  </button>
                )}
                {hasWeldingPress && (
                  <button
                    type="button"
                    onClick={() => {
                      handleTeleport('welding');
                      setWalkMenuOpen(false);
                    }}
                    className="rounded bg-neutral-800 hover:bg-rose-700 px-2 py-1 text-[10px]"
                  >
                    {isAr ? 'المكابس والبناطات' : 'Presses & Welders'}
                  </button>
                )}
                {hasInjection && (
                  <button
                    type="button"
                    onClick={() => {
                      handleTeleport('injection');
                      setWalkMenuOpen(false);
                    }}
                    className="rounded bg-neutral-800 hover:bg-indigo-700 px-2 py-1 text-[10px]"
                  >
                    {isAr ? 'ماكينات الحقن' : 'Injection Hall'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    handleTeleport('lines');
                    setWalkMenuOpen(false);
                  }}
                  className="rounded bg-neutral-800 hover:bg-emerald-700 px-2 py-1 text-[10px]"
                >
                  {isAr ? 'خطوط الإنتاج' : 'Assembly Lines'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleTeleport('start');
                    setWalkMenuOpen(false);
                  }}
                  className="rounded bg-neutral-800 hover:bg-emerald-700 px-2 py-1 text-[10px]"
                >
                  {isAr ? 'بداية الخط' : 'Start'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleTeleport('bottleneck');
                    setWalkMenuOpen(false);
                  }}
                  className="rounded bg-neutral-800 hover:bg-red-700 px-2 py-1 text-[10px]"
                >
                  {isAr ? 'نقطة الخنق' : 'Bottleneck'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleTeleport('supermarket');
                    setWalkMenuOpen(false);
                  }}
                  className="rounded bg-neutral-800 hover:bg-amber-700 px-2 py-1 text-[10px]"
                >
                  {isAr ? 'السوبرماركت' : 'Supermarket'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleTeleport('center');
                    setWalkMenuOpen(false);
                  }}
                  className="rounded bg-neutral-800 hover:bg-sky-700 px-2 py-1 text-[10px]"
                >
                  {isAr ? 'المنتصف' : 'Center'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-2">
                <button
                  type="button"
                  onClick={() => setFreeMouseLook((v) => !v)}
                  className={`flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold ${
                    freeMouseLook ? 'bg-violet-600 text-white' : 'bg-neutral-800 text-neutral-300'
                  }`}
                >
                  <MousePointer2 className="w-3 h-3" />
                  <span>{isAr ? 'ماوس حر (PC)' : 'Free Look (PC)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    audioRef.current?.start();
                    audioRef.current?.playAirScrewdriver(0.8);
                  }}
                  className="rounded bg-neutral-800 hover:bg-sky-700 px-2 py-1 text-[10px] text-sky-300"
                >
                  {isAr ? 'مفك هواء' : 'Air Gun'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    audioRef.current?.start();
                    audioRef.current?.playForkliftHorn(0.8);
                  }}
                  className="rounded bg-neutral-800 hover:bg-amber-700 px-2 py-1 text-[10px] text-amber-300"
                >
                  {isAr ? 'كلارك' : 'Horn'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    audioRef.current?.start();
                    audioRef.current?.playHydraulicPress(0.85);
                  }}
                  className="rounded bg-neutral-800 hover:bg-red-700 px-2 py-1 text-[10px] text-red-300"
                >
                  {isAr ? 'مكبس' : 'Press'}
                </button>
              </div>
            </div>
          )}

          {/* Minimal Center Crosshair (hidden in clean GTA 3rd-person view unless laser/grab active) */}
          {(walkCamView === 'first_person' || driveMode !== 'walk' || walkTool === 'laser' || Boolean(grabbedLabel)) && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <Crosshair
              className={`w-5 h-5 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] ${
                walkTool === 'laser' ? 'text-red-500' : grabbedLabel ? 'text-amber-400' : 'text-white/75'
              }`}
            />
            {walkTool === 'laser' && walkStats.laserLiveDistM !== null && (
              <div className="mt-1 rounded-full bg-red-600/85 px-2 py-0.5 text-[10px] font-mono-tabular font-bold text-white">
                {walkStats.laserLiveDistM.toFixed(2)}m
              </div>
            )}
            {grabbedLabel && (
              <div className="mt-1 rounded-full bg-amber-600/85 px-2 py-0.5 text-[10px] font-semibold text-white">
                {grabbedLabel}
              </div>
            )}
          </div>
          )}

          {/* Compact Floating Laser Meter Readout (ONLY when Laser active) */}
          {walkTool === 'laser' && (
            <div
              data-testid="walk-laser-panel"
              dir={isAr ? 'rtl' : 'ltr'}
              className="pointer-events-auto absolute top-14 left-3 z-20 flex flex-col gap-1.5 rounded-xl bg-black/70 border border-red-500/60 px-2.5 py-2 text-[11px] text-white shadow-xl backdrop-blur-md max-w-[225px]"
            >
              <div className="flex items-center justify-between gap-2 font-semibold text-red-400">
                <span>{isAr ? 'متر الليزر' : 'Laser'}</span>
                <span className="font-mono-tabular text-white">
                  {walkStats.laserLiveDistM !== null ? `${walkStats.laserLiveDistM.toFixed(2)}m` : '--'}
                </span>
                <button
                  type="button"
                  onClick={() => setWalkTool('hands')}
                  className="text-neutral-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="walk-btn-laser-mark"
                  onClick={handleLaserMark}
                  className="flex-1 rounded bg-red-600 hover:bg-red-700 px-2 py-1 text-[10px] font-bold text-white"
                >
                  {!laserMeasure.pointA || laserMeasure.pointB
                    ? isAr ? 'نقطة A' : 'Mark A'
                    : isAr ? 'نقطة B' : 'Mark B'}
                </button>
                <button
                  type="button"
                  onClick={handleClearLaser}
                  className="rounded bg-white/15 hover:bg-white/25 px-2 py-1 text-[10px]"
                >
                  {isAr ? 'مسح' : 'Clear'}
                </button>
              </div>
              {laserMeasure.distM !== null && (
                <div data-testid="walk-laser-result" className="rounded bg-black/50 border border-emerald-400/40 px-2 py-1 font-mono-tabular">
                  <div className="text-sm font-bold text-emerald-400">{laserMeasure.distM.toFixed(2)} m</div>
                  <div className="text-[9px] text-neutral-300">
                    ΔX:{laserMeasure.dx.toFixed(1)} · ΔZ:{laserMeasure.dz.toFixed(1)} · ΔY:{laserMeasure.dy.toFixed(1)}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Compact Floating Stopwatch Panel (ONLY when Timer active) */}
          {walkTool === 'stopwatch' && (
            <div
              data-testid="walk-stopwatch-panel"
              dir={isAr ? 'rtl' : 'ltr'}
              className="pointer-events-auto absolute top-14 left-3 z-20 flex flex-col gap-1.5 rounded-xl bg-black/70 border border-emerald-500/60 px-2.5 py-2 text-[11px] text-white shadow-xl backdrop-blur-md max-w-[235px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-emerald-400 truncate max-w-[165px]">
                  {walkStats.nearestStageName || project.stages[0]?.name || (isAr ? 'المرحلة' : 'Stage')}
                </span>
                <button
                  type="button"
                  onClick={() => setWalkTool('hands')}
                  className="text-neutral-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-baseline justify-between rounded bg-black/50 px-2 py-1 font-mono-tabular">
                <span data-testid="walk-stopwatch-display" className="text-lg font-bold text-emerald-300">
                  {stopwatch.elapsedSec.toFixed(1)}s
                </span>
                {avgLapSec !== null && (
                  <span className="text-[10px] text-amber-300">
                    {avgLapSec.toFixed(1)}s ({stopwatch.laps.length})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="walk-btn-sw-start"
                  onClick={handleStopwatchToggle}
                  className={`flex-1 flex items-center justify-center gap-1 rounded px-2 py-1 text-[10px] font-bold text-white ${
                    stopwatch.running ? 'bg-amber-600' : 'bg-emerald-600'
                  }`}
                >
                  {stopwatch.running ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  <span>{stopwatch.running ? (isAr ? 'إيقاف' : 'Pause') : isAr ? 'ابدأ' : 'Start'}</span>
                </button>
                <button
                  type="button"
                  data-testid="walk-btn-sw-lap"
                  onClick={handleStopwatchLap}
                  className="rounded bg-sky-600 px-2 py-1 text-[10px] font-bold text-white"
                >
                  <Flag className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setStopwatch({ running: false, elapsedSec: 0, laps: [] })}
                  className="rounded bg-white/15 p-1 text-white"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>
              {(stopwatch.laps.length > 0 || stopwatch.elapsedSec > 0.5) && (
                <button
                  type="button"
                  onClick={handleApplyStopwatchToStage}
                  className="flex items-center justify-center gap-1 rounded bg-emerald-600/90 hover:bg-emerald-500 px-2 py-1 text-[10px] font-bold text-white"
                >
                  <Check className="w-3 h-3" />
                  <span>{isAr ? 'اعتماد للمرحلة' : 'Apply to Stage'}</span>
                </button>
              )}
            </div>
          )}

          {/* BOTTOM-LEFT (ALWAYS PHYSICAL LEFT): Virtual Walk Joystick */}
          <div className="pointer-events-auto absolute bottom-5 left-4 flex flex-col items-center gap-1">
            <div
              data-testid="walk-joystick"
              onPointerDown={handleJoystickDown}
              onPointerMove={handleJoystickMove}
              onPointerUp={handleJoystickUp}
              onPointerCancel={handleJoystickUp}
              className="relative flex h-28 w-28 sm:h-24 sm:w-24 items-center justify-center rounded-full bg-black/30 border-2 border-emerald-400/55 shadow-xl backdrop-blur-[2px] select-none touch-none cursor-grab active:cursor-grabbing"
            >
              <span className="pointer-events-none absolute top-1.5 text-[10px] text-white/55">▲</span>
              <span className="pointer-events-none absolute bottom-1.5 text-[10px] text-white/55">▼</span>
              <span className="pointer-events-none absolute left-2 text-[10px] text-white/55">◄</span>
              <span className="pointer-events-none absolute right-2 text-[10px] text-white/55">►</span>
              <div
                style={{ transform: `translate(${joystickKnob.x}px, ${joystickKnob.y}px)` }}
                className="pointer-events-none flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-emerald-500/85 shadow-lg border-2 border-white/70 text-[10px] font-bold text-white"
              >
                {driveMode === 'walk' ? (isAr ? 'مشي' : 'WALK') : isAr ? 'قيادة' : 'DRIVE'}
              </div>
            </div>
          </div>

          {/* BOTTOM-RIGHT (ALWAYS PHYSICAL RIGHT): Compact Icon Tools + 360° View Rotation Pad */}
          <div className="pointer-events-auto absolute bottom-5 right-4 flex flex-col items-end gap-2.5">
            {/* Compact translucent icon-only game action buttons (NO blocking text!) */}
            <div className="flex items-center gap-2">
              {driveMode === 'walk' ? (
                <>
                  <button
                    type="button"
                    data-testid="walk-btn-camera-view"
                    onClick={() =>
                      setWalkCamView((prev) => (prev === 'first_person' ? 'third_person' : 'first_person'))
                    }
                    title={
                      walkCamView === 'first_person'
                        ? isAr
                          ? 'منظور الشخص الثالث مثل GTA [V]'
                          : '3rd-Person GTA Camera [V]'
                        : isAr
                          ? 'منظور الشخص الأول [V]'
                          : '1st-Person View [V]'
                    }
                    className={`flex h-10 items-center gap-1.5 rounded-full border px-3 shadow-lg backdrop-blur-sm transition-all text-[11px] font-bold ${
                      walkCamView === 'third_person'
                        ? 'bg-sky-600/90 border-sky-200 text-white scale-105'
                        : 'bg-black/55 border-white/25 text-white hover:bg-sky-600/80'
                    }`}
                  >
                    <Camera className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">
                      {walkCamView === 'third_person'
                        ? isAr
                          ? 'منظور GTA'
                          : '3rd Person'
                        : isAr
                          ? 'شخص ثالث'
                          : 'GTA View'}
                    </span>
                  </button>

                  {walkCamView === 'third_person' && (
                    <>
                      <button
                        type="button"
                        data-testid="walk-btn-zoom-out"
                        onClick={() =>
                          setWalkCamDistanceM((d) => Math.min(10.5, Number((d + 1.0).toFixed(1))))
                        }
                        title={isAr ? 'إبعاد الكاميرا عن المهندس' : 'Zoom Camera Out'}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-sky-300/45 bg-black/55 text-sky-200 hover:bg-sky-600/85 hover:text-white shadow-lg backdrop-blur-sm"
                      >
                        <ZoomOut className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        data-testid="walk-btn-zoom-in"
                        onClick={() =>
                          setWalkCamDistanceM((d) => Math.max(2.2, Number((d - 1.0).toFixed(1))))
                        }
                        title={isAr ? 'تقريب الكاميرا من المهندس' : 'Zoom Camera In'}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-sky-300/45 bg-black/55 text-sky-200 hover:bg-sky-600/85 hover:text-white shadow-lg backdrop-blur-sm"
                      >
                        <ZoomIn className="w-4 h-4" />
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    data-testid="walk-btn-grab"
                    onClick={handleGrabToggle}
                    title={grabbedLabel ? (isAr ? 'وضع المكون [E]' : 'Drop [E]') : isAr ? 'إمساك مكون [E]' : 'Grab [E]'}
                    className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-sm transition-all ${
                      grabbedLabel
                        ? 'bg-amber-500/90 border-amber-200 text-white scale-105'
                        : 'bg-black/45 border-white/25 text-white hover:bg-amber-600/80'
                    }`}
                  >
                    <Hand className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    data-testid="walk-btn-laser"
                    onClick={() => setWalkTool((p) => (p === 'laser' ? 'hands' : 'laser'))}
                    title={isAr ? 'متر ليزر 3D [L]' : 'Laser Meter [L]'}
                    className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-sm transition-all ${
                      walkTool === 'laser'
                        ? 'bg-red-600/90 border-red-200 text-white scale-105'
                        : 'bg-black/45 border-white/25 text-white hover:bg-red-600/80'
                    }`}
                  >
                    <Crosshair className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    data-testid="walk-btn-stopwatch"
                    onClick={() => setWalkTool((p) => (p === 'stopwatch' ? 'hands' : 'stopwatch'))}
                    title={isAr ? 'قياس الزمن [T]' : 'Stopwatch [T]'}
                    className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-sm transition-all ${
                      walkTool === 'stopwatch'
                        ? 'bg-emerald-600/90 border-emerald-200 text-white scale-105'
                        : 'bg-black/45 border-white/25 text-white hover:bg-emerald-600/80'
                    }`}
                  >
                    <Timer className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <>
                  {driveMode === 'forklift' && (
                    <>
                      <button
                        type="button"
                        data-testid="vehicle-btn-fork-up"
                        onPointerDown={() => { mobileForkDeltaRef.current = 1; }}
                        onPointerUp={() => { mobileForkDeltaRef.current = 0; }}
                        onPointerLeave={() => { mobileForkDeltaRef.current = 0; }}
                        onPointerCancel={() => { mobileForkDeltaRef.current = 0; }}
                        title={isAr ? 'رفع الشوكة [E]' : 'Raise Forks [E]'}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-amber-300/60 bg-amber-500/85 text-neutral-950 shadow-lg backdrop-blur-sm active:scale-95"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        data-testid="vehicle-btn-fork-down"
                        onPointerDown={() => { mobileForkDeltaRef.current = -1; }}
                        onPointerUp={() => { mobileForkDeltaRef.current = 0; }}
                        onPointerLeave={() => { mobileForkDeltaRef.current = 0; }}
                        onPointerCancel={() => { mobileForkDeltaRef.current = 0; }}
                        title={isAr ? 'خفض الشوكة [Q]' : 'Lower Forks [Q]'}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-amber-300/60 bg-amber-500/85 text-neutral-950 shadow-lg backdrop-blur-sm active:scale-95"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    data-testid="vehicle-btn-camera"
                    onClick={() => setVehicleCamView((prev) => (prev === 'cab' ? 'chase' : 'cab'))}
                    title={
                      vehicleCamView === 'cab'
                        ? isAr ? 'منظور خارجي [V]' : '3rd-Person Chase [V]'
                        : isAr ? 'منظور الكابينة [V]' : 'Cab View [V]'
                    }
                    className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-sm transition-all ${
                      vehicleCamView === 'chase'
                        ? 'bg-sky-600/90 border-sky-200 text-white'
                        : 'bg-black/45 border-white/25 text-white hover:bg-sky-600/80'
                    }`}
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    data-testid="vehicle-btn-horn"
                    onClick={handleTriggerHorn}
                    title={isAr ? 'كلاكس [H]' : 'Horn [H]'}
                    className="flex h-10 w-10 items-center justify-center rounded-full border border-amber-300/50 bg-black/55 text-amber-300 hover:bg-amber-500 hover:text-neutral-950 shadow-lg backdrop-blur-sm text-sm font-bold"
                  >
                    📣
                  </button>
                </>
              )}

              <button
                type="button"
                data-testid="walk-btn-audio"
                onClick={toggleWalkAudio}
                title={isAr ? 'أصوات المصنع' : 'Factory Sound'}
                className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-lg backdrop-blur-sm transition-all ${
                  walkAudioEnabled
                    ? 'bg-sky-600/85 border-sky-200 text-white'
                    : 'bg-black/45 border-white/25 text-neutral-400'
                }`}
              >
                {walkAudioEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>
            </div>

            {/* Dedicated 360° Look / Camera Rotation Thumb Pad on the RIGHT */}
            <div
              data-testid="walk-look-pad"
              onPointerDown={handleLookPadDown}
              onPointerMove={handleLookPadMove}
              onPointerUp={handleLookPadUp}
              onPointerCancel={handleLookPadUp}
              className="relative flex h-28 w-28 sm:h-24 sm:w-24 items-center justify-center rounded-full bg-black/30 border-2 border-sky-400/55 shadow-xl backdrop-blur-[2px] select-none touch-none cursor-grab active:cursor-grabbing"
            >
              <span className="pointer-events-none absolute top-1.5 text-[10px] text-white/55">▲</span>
              <span className="pointer-events-none absolute bottom-1.5 text-[10px] text-white/55">▼</span>
              <span className="pointer-events-none absolute left-2 text-[10px] text-white/55">↺</span>
              <span className="pointer-events-none absolute right-2 text-[10px] text-white/55">↻</span>
              <div
                style={{ transform: `translate(${lookKnob.x}px, ${lookKnob.y}px)` }}
                className="pointer-events-none flex h-11 w-11 sm:h-9 sm:w-9 flex-col items-center justify-center rounded-full bg-sky-500/85 shadow-lg border-2 border-white/70 text-[9px] font-bold text-white leading-tight"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{isAr ? 'رؤية' : 'LOOK'}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {heatmapOverlayEnabled && !walkMode3D && (
        <div className="pointer-events-none absolute bottom-3 right-3 z-10 flex flex-wrap items-center gap-2 rounded bg-neutral-900/85 border border-neutral-700 px-2.5 py-1 text-[10px] text-neutral-100 shadow-sm max-w-[65%]">
          <span className="font-semibold text-red-400">{t.simInspector.heatmapOn}</span>
          {HEATMAP_LEGEND_STOPS.map((stop) => (
            <span key={stop.tier} className="inline-flex items-center gap-1">
              <span
                className="h-2 w-2 rounded-sm border border-white/25"
                style={{ backgroundColor: stop.colorHex }}
              />
              {t.simInspector.heatmapLegend[stop.tier]}
            </span>
          ))}
        </div>
      )}
      {/* RENDER, LIGHTING & CINEMA PHOTO/VIDEO STUDIO PANEL */}
      <RenderStudioPanel
        isAr={isAr}
        open={renderStudioOpen}
        onClose={() => setRenderStudioOpen(false)}
        settings={renderSettings}
        onChangeSettings={(patch) => setRenderSettings((prev) => ({ ...prev, ...patch }))}
        onApplyPreset={handleApplyLightingPreset}
        onResetSettings={handleResetRenderSettings}
        photoOptions={photoOptions}
        onChangePhotoOptions={(patch) => setPhotoOptions((prev) => ({ ...prev, ...patch }))}
        isRenderingPhoto={isRenderingPhoto}
        lastPhoto={lastRenderedPhoto}
        onRenderPhoto={() => void handleRenderPhoto()}
        onDownloadLastPhoto={() => {
          if (lastRenderedPhoto) downloadMediaFile(lastRenderedPhoto.dataUrl, lastRenderedPhoto.filename);
        }}
        videoOptions={videoOptions}
        onChangeVideoOptions={(patch) => setVideoOptions((prev) => ({ ...prev, ...patch }))}
        isRecordingVideo={isRecordingVideo}
        recordingElapsedSec={recordingElapsedSec}
        recordingProgressPct={recordingProgressPct}
        recordingFramesRendered={recordingFramesRendered}
        recordingTargetFrames={recordingTargetFrames}
        lastVideo={lastRenderedVideo}
        onStartVideo={handleStartVideoRecording}
        onStopVideo={handleStopVideoRecording}
        onDownloadLastVideo={() => {
          if (lastRenderedVideo) downloadMediaFile(lastRenderedVideo.url, lastRenderedVideo.filename);
        }}
      />
    </div>
  );
};
