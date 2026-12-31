import * as THREE from 'three';

export type RenderQualityMode = 'performance' | 'realistic' | 'ultra_cinema';
export type FloorFinishMode = 'polished_epoxy' | 'raw_concrete' | 'cleanroom_white';
export type ToneMappingPreset = 'aces' | 'agx' | 'neutral';
export type LightingPresetId =
  | 'daylight_factory'
  | 'golden_hour'
  | 'night_shift_led'
  | 'studio_showroom'
  | 'dramatic_cinema'
  | 'cleanroom_bright';

export interface FactoryRenderSettings {
  preset: LightingPresetId;
  quality: RenderQualityMode;
  floorFinish: FloorFinishMode;
  /** Sun elevation angle above horizon in degrees (5..85) */
  sunElevationDeg: number;
  /** Sun compass azimuth in degrees (0..360) */
  sunAzimuthDeg: number;
  /** Primary directional sun intensity (0..3.0) */
  sunIntensity: number;
  /** Interior ceiling high-bay LED intensity (0..3.0) */
  highBayIntensity: number;
  /** Interior light color temperature in Kelvin (2700..7500) */
  lightTempKelvin: number;
  /** Environment IBL & skylight ambient fill intensity (0.1..2.2) */
  ambientIntensity: number;
  /** Volumetric god-ray light cones under high-bay fixtures & skylights */
  volumetricBeams: boolean;
  /** Renderer tone mapping exposure (0.5..2.0) */
  exposure: number;
  /** Tone mapping curve */
  toneMapping: ToneMappingPreset;
  /** Post-processing bloom glow intensity for LEDs, beacons & skylights (0..1.5) */
  bloomStrength: number;
  /** Color grading contrast multiplier (0.75..1.35) */
  contrast: number;
  /** Color grading saturation multiplier (0.5..1.5) */
  saturation: number;
  /** Subtle cinematic edge vignette (0..0.65) */
  vignette: number;
  /** Atmospheric depth fog/haze multiplier (0..1.5) */
  fogMultiplier: number;
  /** Camera lens focal length in 35mm full-frame equivalent (24..85mm) */
  focalLengthMm: number;
  /** Hide floor metric grid & translucent zone tinting for pure photorealistic shots */
  cleanPhotoMode: boolean;
  /** Render real CC0 1.0 GLB 3D machine & animated worker models (pure visual layer) */
  useRealGlbModels: boolean;
}

export interface LightingPresetMeta {
  id: LightingPresetId;
  nameEn: string;
  nameAr: string;
  descEn: string;
  descAr: string;
  settings: Omit<FactoryRenderSettings, 'preset' | 'quality' | 'cleanPhotoMode' | 'useRealGlbModels'>;
}

/** HDR-only bloom threshold (>1.0) so white floors & painted walls never blow out into white patches */
export const DEFAULT_BLOOM_THRESHOLD = 1.08;
export const DEFAULT_BLOOM_RADIUS = 0.28;

export const LIGHTING_PRESETS: Record<LightingPresetId, LightingPresetMeta> = {
  daylight_factory: {
    id: 'daylight_factory',
    nameEn: 'Daylight Factory',
    nameAr: 'مصنع نهاري طبيعي',
    descEn: 'Balanced natural sunlight through skylights + crisp 5400K high-bay LEDs',
    descAr: 'إضاءة نهارية واقعية مع كشافات سقف LED بدرجة 5400K وأرضية إيبوكسي لامعة',
    settings: {
      floorFinish: 'polished_epoxy',
      sunElevationDeg: 46,
      sunAzimuthDeg: 38,
      sunIntensity: 1.32,
      highBayIntensity: 1.02,
      lightTempKelvin: 5400,
      ambientIntensity: 0.76,
      volumetricBeams: false,
      exposure: 0.94,
      toneMapping: 'agx',
      bloomStrength: 0.06,
      contrast: 1.03,
      saturation: 1.04,
      vignette: 0.08,
      fogMultiplier: 0.35,
      focalLengthMm: 35,
    },
  },
  golden_hour: {
    id: 'golden_hour',
    nameEn: 'Golden Hour',
    nameAr: 'الساعة الذهبية (غروب)',
    descEn: 'Low warm 3300K sun raking across machinery with rich dramatic shadows',
    descAr: 'أشعة شمس دافئة مائلة بظلال طويلة سينمائية وسماء غروب ذهبية',
    settings: {
      floorFinish: 'polished_epoxy',
      sunElevationDeg: 14,
      sunAzimuthDeg: 68,
      sunIntensity: 1.85,
      highBayIntensity: 0.85,
      lightTempKelvin: 3300,
      ambientIntensity: 0.65,
      volumetricBeams: true,
      exposure: 0.96,
      toneMapping: 'aces',
      bloomStrength: 0.14,
      contrast: 1.1,
      saturation: 1.12,
      vignette: 0.2,
      fogMultiplier: 0.85,
      focalLengthMm: 35,
    },
  },
  night_shift_led: {
    id: 'night_shift_led',
    nameEn: 'Night Shift LED',
    nameAr: 'وردية ليلية بكشافات LED',
    descEn: 'Midnight sky with powerful overhead high-bay LED pools & glowing beacons',
    descAr: 'سماء ليلية مع إضاءة كشافات الهانجر العلوية وتوهج لمبات الماكينات',
    settings: {
      floorFinish: 'polished_epoxy',
      sunElevationDeg: 22,
      sunAzimuthDeg: 215,
      sunIntensity: 0.22,
      highBayIntensity: 1.9,
      lightTempKelvin: 6100,
      ambientIntensity: 0.36,
      volumetricBeams: true,
      exposure: 0.98,
      toneMapping: 'aces',
      bloomStrength: 0.24,
      contrast: 1.12,
      saturation: 1.06,
      vignette: 0.24,
      fogMultiplier: 0.9,
      focalLengthMm: 35,
    },
  },
  studio_showroom: {
    id: 'studio_showroom',
    nameEn: 'Client Showroom',
    nameAr: 'عرض عملاء (ستوديو)',
    descEn: 'Bright architectural presentation look with glossy epoxy reflections',
    descAr: 'إضاءة عرض معماري ساطعة ومثالية للعروض التقديمية للعملاء والإدارة',
    settings: {
      floorFinish: 'polished_epoxy',
      sunElevationDeg: 58,
      sunAzimuthDeg: 32,
      sunIntensity: 1.35,
      highBayIntensity: 1.1,
      lightTempKelvin: 5200,
      ambientIntensity: 0.84,
      volumetricBeams: false,
      exposure: 0.94,
      toneMapping: 'agx',
      bloomStrength: 0.05,
      contrast: 1.03,
      saturation: 1.04,
      vignette: 0.06,
      fogMultiplier: 0.28,
      focalLengthMm: 40,
    },
  },
  dramatic_cinema: {
    id: 'dramatic_cinema',
    nameEn: 'Cinema Industrial',
    nameAr: 'سينمائي درامي',
    descEn: 'High-contrast documentary film look with visible overhead light shafts',
    descAr: 'طابع أفلام وثائقية صناعية بتباين قوي وحزم ضوء هوائية سينمائية',
    settings: {
      floorFinish: 'raw_concrete',
      sunElevationDeg: 24,
      sunAzimuthDeg: 112,
      sunIntensity: 1.75,
      highBayIntensity: 1.35,
      lightTempKelvin: 4200,
      ambientIntensity: 0.48,
      volumetricBeams: true,
      exposure: 0.95,
      toneMapping: 'aces',
      bloomStrength: 0.18,
      contrast: 1.15,
      saturation: 0.98,
      vignette: 0.26,
      fogMultiplier: 1.0,
      focalLengthMm: 50,
    },
  },
  cleanroom_bright: {
    id: 'cleanroom_bright',
    nameEn: 'Cleanroom Bright',
    nameAr: 'غرفة نظيفة (كلين روم)',
    descEn: 'Ultra-clean 6500K high-key industrial laboratory & electronics illumination',
    descAr: 'إضاءة فائقة النقاء 6500K وأرضية ESD بيضاء لمصانع الإلكترونيات والأدوية',
    settings: {
      floorFinish: 'cleanroom_white',
      sunElevationDeg: 66,
      sunAzimuthDeg: 25,
      sunIntensity: 1.35,
      highBayIntensity: 1.45,
      lightTempKelvin: 6500,
      ambientIntensity: 0.95,
      volumetricBeams: false,
      exposure: 0.95,
      toneMapping: 'neutral',
      bloomStrength: 0.06,
      contrast: 1.02,
      saturation: 1.0,
      vignette: 0.04,
      fogMultiplier: 0.25,
      focalLengthMm: 35,
    },
  },
};

export const DEFAULT_RENDER_SETTINGS: FactoryRenderSettings = {
  preset: 'daylight_factory',
  quality: 'realistic',
  cleanPhotoMode: false,
  useRealGlbModels: true,
  ...LIGHTING_PRESETS.daylight_factory.settings,
};

export type CaptureLightingMode = 'clean_studio' | 'current_viewport' | LightingPresetId;

/**
 * Shared clean Render Studio lighting baseline used by BOTH 4K still renders and cinema video
 * capture by default: AgX tone mapping, balanced 0.94 exposure, zero volumetric white cones,
 * and subtle HDR-only bloom so a recorded video frame and a 4K still from the same camera match.
 */
export const CLEAN_STUDIO_CAPTURE_LIGHTING: Omit<
  FactoryRenderSettings,
  'preset' | 'quality' | 'cleanPhotoMode' | 'useRealGlbModels'
> = {
  ...LIGHTING_PRESETS.studio_showroom.settings,
  volumetricBeams: false,
};

/**
 * Resolves the exact `FactoryRenderSettings` to apply during 4K still photo or cinema video
 * capture so both pipelines share one unified lighting, tone mapping, and exposure model.
 */
export function resolveCaptureLightingSettings(
  current: FactoryRenderSettings,
  mode: CaptureLightingMode = 'clean_studio'
): FactoryRenderSettings {
  if (mode === 'current_viewport') {
    return { ...current };
  }
  if (mode === 'clean_studio') {
    return {
      ...current,
      preset: 'studio_showroom',
      ...CLEAN_STUDIO_CAPTURE_LIGHTING,
      focalLengthMm: current.focalLengthMm,
      floorFinish: current.floorFinish,
    };
  }
  const preset = LIGHTING_PRESETS[mode];
  if (!preset) return { ...current };
  return {
    ...current,
    preset: mode,
    ...preset.settings,
    focalLengthMm: current.focalLengthMm,
  };
}

/**
 * Physically-based Tanner Helland approximation converting color temperature (Kelvin 2000–10000K)
 * to an sRGB hex color for industrial LEDs, warm sodium vapor lamps, and sunlight.
 */
export function kelvinToRgbHex(kelvin: number): number {
  const k = Math.max(2000, Math.min(10000, Number.isFinite(kelvin) ? kelvin : 5400)) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (k <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(k) - 161.1195681661;
    b = k <= 19 ? 0 : 138.5177312231 * Math.log(k - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(k - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(k - 60, -0.0755148492);
    b = 255;
  }

  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return (cr << 16) | (cg << 8) | cb;
}

/**
 * Converts a 35mm full-frame lens focal length (e.g. 24mm wide, 35mm cinema, 50mm natural, 85mm tele)
 * into vertical camera FOV in degrees (using standard 24mm vertical sensor height).
 */
export function focalLengthMmToFovDeg(focalLengthMm: number): number {
  const fl = Math.max(16, Math.min(120, Number.isFinite(focalLengthMm) ? focalLengthMm : 35));
  const fovRad = 2 * Math.atan(24 / (2 * fl));
  return Number(((fovRad * 180) / Math.PI).toFixed(1));
}

/**
 * Computes sun 3D world position around factory center (cx, cz) from elevation & azimuth degrees.
 */
export function computeSunPosition(
  cx: number,
  cz: number,
  radius: number,
  elevationDeg: number,
  azimuthDeg: number
): { x: number; y: number; z: number } {
  const el = (Math.max(4, Math.min(86, elevationDeg)) * Math.PI) / 180;
  const az = ((azimuthDeg % 360) * Math.PI) / 180;
  const horiz = Math.cos(el) * radius;
  return {
    x: cx + Math.sin(az) * horiz,
    y: Math.sin(el) * radius,
    z: cz - Math.cos(az) * horiz,
  };
}

/**
 * Returns sky zenith, horizon, and fog colors matching sun elevation & night-shift mode.
 */
export function computeSkyPalette(
  elevationDeg: number,
  isNightMode: boolean,
  isDarkUi: boolean,
  isWalkMode: boolean
): { zenith: string; horizon: string; ground: string; fogHex: number } {
  if (isNightMode) {
    return {
      zenith: '#030712',
      horizon: '#0f172a',
      ground: '#070b14',
      fogHex: 0x070c18,
    };
  }
  if (elevationDeg <= 18) {
    // Warm Golden Hour / Sunrise-Sunset atmosphere
    return {
      zenith: '#1e3a5f',
      horizon: '#f59e0b',
      ground: '#451a03',
      fogHex: 0xd99b66,
    };
  }
  if (elevationDeg <= 30) {
    // Early morning / late afternoon crisp warm sky
    return {
      zenith: '#2563eb',
      horizon: '#fde68a',
      ground: '#64748b',
      fogHex: 0xcbd5e1,
    };
  }
  if (isDarkUi && !isWalkMode) {
    return {
      zenith: '#0b1220',
      horizon: '#1e293b',
      ground: '#0f172a',
      fogHex: 0x111827,
    };
  }
  return {
    zenith: '#1d4ed8',
    horizon: '#dbeafe',
    ground: '#94a3b8',
    fogHex: 0xbcd7f5,
  };
}

/**
 * Custom post-processing Color Grading + Cinematic Vignette shader for Three.js ShaderPass.
 */
export const CINEMA_GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.05 },
    uWarmth: { value: 0.0 },
    uVignette: { value: 0.14 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uWarmth;
    uniform float uVignette;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;

      // Subtle filmic warmth/coolness balance
      col.r *= (1.0 + uWarmth * 0.08);
      col.b *= (1.0 - uWarmth * 0.08);

      // Contrast around perceptual mid-gray
      col = (col - 0.5) * uContrast + 0.5;

      // Luminance-preserving saturation
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // Natural lens vignette
      vec2 centered = vUv - 0.5;
      float dist = dot(centered, centered) * 2.2;
      float vig = clamp(1.0 - dist * uVignette, 0.35, 1.0);
      col *= vig;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), tex.a);
    }
  `,
};

export interface FloorPbrTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * Generates seamless procedural PBR textures (albedo, roughness, bump) for the factory floor:
 * - Polished Industrial Epoxy (satin reflections, expansion joints, subtle forklift sheen tracks)
 * - Raw Brushed Concrete (aggregate grain, expansion joints, subtle oil/wear variation)
 * - Cleanroom ESD Epoxy (bright sterile tile joints, glossy low-roughness reflection)
 */
export function createFactoryFloorPbrTextures(
  finish: FloorFinishMode,
  isDark: boolean,
  lengthM: number,
  widthM: number
): FloorPbrTextureSet | null {
  if (typeof document === 'undefined') return null;

  const size = 512;
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = bumpCanvas.width = size;
  colorCanvas.height = roughCanvas.height = bumpCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  if (!cCtx || !rCtx || !bCtx) return null;

  // Deterministic pseudo-random generator for reproducible industrial aggregate
  let seed = finish === 'polished_epoxy' ? 1337 : finish === 'cleanroom_white' ? 4242 : 7919;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Base tones
  const baseFill =
    finish === 'cleanroom_white'
      ? isDark
        ? '#cbd5e1'
        : '#eef2f6'
      : finish === 'polished_epoxy'
      ? isDark
        ? '#2a3444'
        : '#94a3b8'
      : isDark
      ? '#333b48'
      : '#a8b0ba';

  const baseRoughVal =
    finish === 'cleanroom_white' ? 52 : finish === 'polished_epoxy' ? 68 : 196;

  cCtx.fillStyle = baseFill;
  cCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = `rgb(${baseRoughVal},${baseRoughVal},${baseRoughVal})`;
  rCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, size, size);

  // Subtle multi-scale clouding / trowel variation (makes flat concrete/epoxy look genuinely photographed!)
  for (let i = 0; i < 95; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 28 + rand() * 88;
    const dark = rand() > 0.5;
    const alpha = finish === 'cleanroom_white' ? 0.025 : finish === 'polished_epoxy' ? 0.045 : 0.075;
    const grad = cCtx.createRadialGradient(x, y, 2, x, y, rad);
    grad.addColorStop(0, dark ? `rgba(15,23,42,${alpha})` : `rgba(255,255,255,${alpha})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, size, size);

    // Matching specular roughness breakup (realistic worn epoxy/concrete sheen pools)
    const rDelta = dark ? 26 : -24;
    const rv = Math.max(25, Math.min(245, baseRoughVal + rDelta));
    const rGrad = rCtx.createRadialGradient(x, y, 2, x, y, rad);
    rGrad.addColorStop(0, `rgba(${rv},${rv},${rv},0.45)`);
    rGrad.addColorStop(1, 'rgba(0,0,0,0)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(0, 0, size, size);
  }

  // Fine mineral / epoxy flake speckles
  const speckCount = finish === 'raw_concrete' ? 2400 : 900;
  for (let i = 0; i < speckCount; i++) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const sz = rand() > 0.85 ? 2 : 1;
    const bright = rand() > 0.5;
    cCtx.fillStyle = bright ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.09)';
    cCtx.fillRect(x, y, sz, sz);
    const bv = bright ? 148 : 108;
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, sz, sz);
  }

  // Expansion slab control joints (2x2 slabs per tile)
  const jointStep = finish === 'cleanroom_white' ? size / 4 : size / 2;
  cCtx.strokeStyle =
    finish === 'cleanroom_white'
      ? 'rgba(100,116,139,0.28)'
      : isDark
      ? 'rgba(15,23,42,0.52)'
      : 'rgba(51,65,85,0.34)';
  cCtx.lineWidth = finish === 'cleanroom_white' ? 1.5 : 2.5;
  bCtx.strokeStyle = 'rgb(42,42,42)';
  bCtx.lineWidth = 3;
  rCtx.strokeStyle = 'rgb(235,235,235)';
  rCtx.lineWidth = 3;

  for (let p = 0; p < size; p += jointStep) {
    cCtx.beginPath();
    cCtx.moveTo(p + 0.5, 0);
    cCtx.lineTo(p + 0.5, size);
    cCtx.moveTo(0, p + 0.5);
    cCtx.lineTo(size, p + 0.5);
    cCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(p + 0.5, 0);
    bCtx.lineTo(p + 0.5, size);
    bCtx.moveTo(0, p + 0.5);
    bCtx.lineTo(size, p + 0.5);
    bCtx.stroke();

    rCtx.beginPath();
    rCtx.moveTo(p + 0.5, 0);
    rCtx.lineTo(p + 0.5, size);
    rCtx.moveTo(0, p + 0.5);
    rCtx.lineTo(size, p + 0.5);
    rCtx.stroke();
  }

  const tileMeters = finish === 'cleanroom_white' ? 4 : 8;
  const repeatX = Math.max(1, Math.round(lengthM / tileMeters));
  const repeatZ = Math.max(1, Math.round(widthM / tileMeters));

  const setupTex = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatZ);
    tex.anisotropy = 8;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const map = setupTex(colorCanvas, true);
  const roughnessMap = setupTex(roughCanvas, false);
  const bumpMap = setupTex(bumpCanvas, false);

  return {
    map,
    roughnessMap,
    bumpMap,
    dispose: () => {
      map.dispose();
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

/**
 * Generates a procedural sky dome mesh with smooth atmospheric zenith-to-horizon gradient
 * and a realistic soft solar scatter glow aligned with sun elevation/azimuth.
 */
export function buildProceduralSkyDome(
  radius: number,
  elevationDeg: number,
  azimuthDeg: number,
  isNightMode: boolean,
  isDarkUi: boolean,
  isWalkMode: boolean
): THREE.Mesh {
  const palette = computeSkyPalette(elevationDeg, isNightMode, isDarkUi, isWalkMode);
  const geo = new THREE.SphereGeometry(radius, 32, 20);

  if (typeof document === 'undefined') {
    return new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color: palette.fogHex, side: THREE.BackSide, fog: false, depthWrite: false })
    );
  }

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0.0, palette.zenith);
    grad.addColorStop(0.46, palette.horizon);
    grad.addColorStop(0.53, palette.horizon);
    grad.addColorStop(1.0, palette.ground);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (isNightMode) {
      // Crisp night-sky stars in upper hemisphere
      let s = 9001;
      const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
      for (let i = 0; i < 240; i++) {
        const sx = r() * canvas.width;
        const sy = r() * canvas.height * 0.44;
        const alpha = 0.25 + r() * 0.7;
        ctx.fillStyle = `rgba(226,232,240,${alpha.toFixed(2)})`;
        ctx.fillRect(sx, sy, r() > 0.85 ? 2 : 1, r() > 0.85 ? 2 : 1);
      }
    } else {
      // Soft atmospheric sun glow on the dome aligned with sun elevation
      const u = (((azimuthDeg % 360) + 360) % 360) / 360;
      const v = Math.max(0.05, Math.min(0.49, 0.5 - (elevationDeg / 90) * 0.5));
      const gx = u * canvas.width;
      const gy = v * canvas.height;
      const glow = ctx.createRadialGradient(gx, gy, 3, gx, gy, 72);
      glow.addColorStop(0, elevationDeg <= 20 ? 'rgba(255,237,213,0.92)' : 'rgba(255,253,240,0.85)');
      glow.addColorStop(0.35, elevationDeg <= 20 ? 'rgba(251,146,60,0.38)' : 'rgba(254,243,199,0.28)');
      glow.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.name = 'mk_procedural_sky_dome';
  return dome;
}

export interface HighBayLightingRig {
  group: THREE.Group;
  pointLights: THREE.PointLight[];
  emissiveMat: THREE.MeshStandardMaterial;
  beamMat: THREE.MeshBasicMaterial;
  beamMeshes: THREE.Mesh[];
}

/**
 * Builds realistic industrial overhead High-Bay LED light fixtures with real GPU-budgeted PointLights
 * (max 6 lights so FPS stays silky smooth even on 250m mega-factories) plus glowing LED panels
 * and optional subtle volumetric god-ray light shafts.
 */
export function buildHighBayLightingRig(
  lengthM: number,
  widthM: number,
  heightM: number,
  settings: FactoryRenderSettings,
  isSoftwareGl: boolean
): HighBayLightingRig {
  const group = new THREE.Group();
  group.name = 'mk_highbay_lighting_rig';

  const lightHex = kelvinToRgbHex(settings.lightTempKelvin);
  const fixtureY = Math.max(4.4, heightM - 0.35);
  const isMega = Math.max(lengthM, widthM) >= 90;

  // Compute clean grid of visible LED bays (up to 4x3 = 12 fixtures) and GPU PointLights (max 6)
  const cols = Math.max(2, Math.min(4, Math.round(lengthM / (isMega ? 55 : 12))));
  const rows = Math.max(1, Math.min(3, Math.round(widthM / (isMega ? 48 : 12))));

  const housingMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.42,
    metalness: 0.75,
  });
  const emissiveMat = new THREE.MeshStandardMaterial({
    color: lightHex,
    emissive: new THREE.Color(lightHex),
    emissiveIntensity: Math.max(0.15, settings.highBayIntensity * 1.45),
    roughness: 0.18,
    metalness: 0.05,
  });
  const beamMat = new THREE.MeshBasicMaterial({
    color: lightHex,
    transparent: true,
    opacity: settings.volumetricBeams ? Math.min(0.045, 0.012 + settings.highBayIntensity * 0.015) : 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const fixtureGeo = new THREE.BoxGeometry(isMega ? 2.4 : 1.1, 0.14, isMega ? 1.1 : 0.48);
  const lensGeo = new THREE.BoxGeometry(isMega ? 2.1 : 0.96, 0.04, isMega ? 0.88 : 0.38);
  const beamHeight = Math.max(3.2, fixtureY - 0.35);
  const beamRadiusBottom = Math.min(isMega ? 9.5 : 4.2, Math.max(2.2, Math.min(lengthM, widthM) * 0.22));
  const beamGeo = new THREE.CylinderGeometry(isMega ? 0.65 : 0.32, beamRadiusBottom, beamHeight, 16, 1, true);

  const pointLights: THREE.PointLight[] = [];
  const beamMeshes: THREE.Mesh[] = [];

  const totalFixtures = cols * rows;
  const maxPointLights = isSoftwareGl ? 0 : 6;
  const lightStride = Math.max(1, Math.ceil(totalFixtures / Math.max(1, maxPointLights)));
  const span = Math.max(lengthM, widthM);
  const pointRange = Math.max(22, span * 0.55);

  let idx = 0;
  for (let c = 0; c < cols; c++) {
    const x = ((c + 0.5) / cols) * lengthM;
    for (let r = 0; r < rows; r++) {
      const z = ((r + 0.5) / rows) * widthM;

      const body = new THREE.Mesh(fixtureGeo, housingMat);
      body.position.set(x, fixtureY + 0.06, z);
      group.add(body);

      const lens = new THREE.Mesh(lensGeo, emissiveMat);
      lens.position.set(x, fixtureY - 0.02, z);
      group.add(lens);

      if (!isSoftwareGl) {
        const cone = new THREE.Mesh(beamGeo, beamMat);
        cone.position.set(x, fixtureY - beamHeight * 0.5 - 0.05, z);
        cone.visible = settings.volumetricBeams && settings.highBayIntensity > 0.05;
        group.add(cone);
        beamMeshes.push(cone);
      }

      if (maxPointLights > 0 && idx % lightStride === 0 && pointLights.length < maxPointLights) {
        // Use physically gentle decay (decay=1) so industrial halls of 30m–250m illuminate evenly
        const pl = new THREE.PointLight(
          lightHex,
          settings.highBayIntensity * (isMega ? 24 : 9.5),
          pointRange,
          1.0
        );
        pl.position.set(x, fixtureY - 0.3, z);
        group.add(pl);
        pointLights.push(pl);
      }
      idx++;
    }
  }

  return { group, pointLights, emissiveMat, beamMat, beamMeshes };
}

/**
 * Maps a ToneMappingPreset string to the corresponding Three.js ToneMapping constant.
 */
export function resolveThreeToneMapping(preset: ToneMappingPreset): THREE.ToneMapping {
  if (preset === 'agx') return THREE.AgXToneMapping;
  if (preset === 'neutral') return THREE.NeutralToneMapping;
  return THREE.ACESFilmicToneMapping;
}
