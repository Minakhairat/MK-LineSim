import {
  CustomMachineModelSpec,
  CustomMeshPartSpec,
  EquipmentCategory,
  LayoutObject,
} from '../types/project';
import { uid } from '../utils/units';

export interface PhotoMachineSpecResult {
  machineName: string;
  category: EquipmentCategory;
  dimensions: { length: number; width: number; height: number };
  customModel: CustomMachineModelSpec;
  engineUsed: 'gemini_vision' | 'offline_photo_analyzer';
  summaryAr: string;
  summaryEn: string;
}

export interface BrowserImageFeatures {
  photoDataUrl: string;
  base64Data: string;
  mimeType: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  aspectRatio: number;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g).toString(16).padStart(2, '0')}${clamp(b)
    .toString(16)
    .padStart(2, '0')}`;
}

/**
 * Browser-side HTML5 Canvas analyzer: compresses an uploaded machine photo into a
 * lightweight JPEG data URL (~20KB) for 3D panel texturing + extracts dominant body & accent colors.
 */
export async function extractImageFeaturesInBrowser(file: File): Promise<BrowserImageFeatures> {
  const dataUrl: string = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  const img: HTMLImageElement = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to decode uploaded image'));
    el.src = dataUrl;
  });

  const maxDim = 320;
  const ratio = img.width > 0 && img.height > 0 ? img.width / img.height : 1.25;
  const targetW = ratio >= 1 ? Math.min(maxDim, img.width) : Math.max(64, Math.round(maxDim * ratio));
  const targetH = ratio >= 1 ? Math.max(64, Math.round(maxDim / ratio)) : Math.min(maxDim, img.height);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');

  let primaryColor = '#2563EB';
  let secondaryColor = '#334155';
  let accentColor = '#F59E0B';
  let compressedDataUrl = dataUrl;

  if (ctx) {
    ctx.drawImage(img, 0, 0, targetW, targetH);
    compressedDataUrl = canvas.toDataURL('image/jpeg', 0.78);
    // Sample central 60% of the image (where the machine sits) for dominant body & vibrant accent color
    const sx = Math.floor(targetW * 0.2);
    const sy = Math.floor(targetH * 0.2);
    const sw = Math.max(8, Math.floor(targetW * 0.6));
    const sh = Math.max(8, Math.floor(targetH * 0.6));
    const pixels = ctx.getImageData(sx, sy, sw, sh).data;

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    let bestSat = -1;
    let accR = 234;
    let accG = 88;
    let accB = 12;

    for (let i = 0; i < pixels.length; i += 16) {
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      // Skip near-white studio background and pure black shadows
      if (lum > 238 || lum < 18) continue;
      rSum += r;
      gSum += g;
      bSum += b;
      count++;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      if (sat > bestSat && lum > 45 && lum < 215) {
        bestSat = sat;
        accR = r;
        accG = g;
        accB = b;
      }
    }
    if (count > 0) {
      primaryColor = rgbToHex(rSum / count, gSum / count, bSum / count);
      secondaryColor = rgbToHex((rSum / count) * 0.58, (gSum / count) * 0.58, (bSum / count) * 0.62);
    }
    if (bestSat > 0.25) {
      accentColor = rgbToHex(accR, accG, accB);
    }
  }

  const base64Data = compressedDataUrl.split(',')[1] || '';
  return {
    photoDataUrl: compressedDataUrl,
    base64Data,
    mimeType: 'image/jpeg',
    primaryColor,
    secondaryColor,
    accentColor,
    aspectRatio: ratio,
  };
}

export function buildArchetypeParts(
  archetype: CustomMachineModelSpec['archetype'],
  primary: string,
  secondary: string,
  accent: string
): CustomMeshPartSpec[] {
  if (archetype === 'press') {
    return [
      // Heavy cast steel base bed
      { shape: 'box', x: 0, y: 0.1, z: 0, w: 0.96, h: 0.2, d: 0.94, color: secondary, metalness: 0.78, roughness: 0.38 },
      // Left & Right H-frame heavy columns
      { shape: 'box', x: -0.36, y: 0.52, z: 0, w: 0.2, h: 0.7, d: 0.76, color: primary, metalness: 0.62, roughness: 0.38 },
      { shape: 'box', x: 0.36, y: 0.52, z: 0, w: 0.2, h: 0.7, d: 0.76, color: primary, metalness: 0.62, roughness: 0.38 },
      // Upper heavy press crown
      { shape: 'box', x: 0, y: 0.9, z: 0, w: 0.96, h: 0.2, d: 0.82, color: primary, metalness: 0.65, roughness: 0.35 },
      // Hydraulic main cylinder on top
      { shape: 'cylinder', x: 0, y: 0.95, z: 0, w: 0.28, h: 0.22, d: 0.28, color: '#cbd5e1', metalness: 0.88, roughness: 0.2 },
      // Press ram & die bolster
      { shape: 'box', x: 0, y: 0.64, z: 0, w: 0.46, h: 0.16, d: 0.56, color: accent, metalness: 0.5, roughness: 0.35 },
      { shape: 'box', x: 0, y: 0.34, z: 0, w: 0.52, h: 0.1, d: 0.64, color: '#94a3b8', metalness: 0.85, roughness: 0.26 },
      // Safety light curtains (yellow)
      { shape: 'box', x: -0.26, y: 0.48, z: 0.42, w: 0.04, h: 0.42, d: 0.04, color: '#F59E0B', metalness: 0.3, roughness: 0.4 },
      { shape: 'box', x: 0.26, y: 0.48, z: 0.42, w: 0.04, h: 0.42, d: 0.04, color: '#F59E0B', metalness: 0.3, roughness: 0.4 },
    ];
  }
  if (archetype === 'welder') {
    return [
      { shape: 'box', x: 0, y: 0.08, z: 0, w: 0.9, h: 0.16, d: 0.9, color: secondary, metalness: 0.75, roughness: 0.4 },
      { shape: 'box', x: -0.14, y: 0.5, z: 0, w: 0.52, h: 0.72, d: 0.62, color: primary, metalness: 0.58, roughness: 0.4 },
      // Upper & lower red copper welding arms
      { shape: 'box', x: 0.24, y: 0.68, z: 0, w: 0.38, h: 0.08, d: 0.12, color: '#B45309', metalness: 0.9, roughness: 0.22 },
      { shape: 'box', x: 0.24, y: 0.46, z: 0, w: 0.38, h: 0.08, d: 0.12, color: '#B45309', metalness: 0.9, roughness: 0.22 },
      // Top pneumatic cylinder
      { shape: 'cylinder', x: 0.28, y: 0.84, z: 0, w: 0.14, h: 0.24, d: 0.14, color: '#cbd5e1', metalness: 0.88, roughness: 0.2 },
      // Copper electrodes
      { shape: 'cylinder', x: 0.34, y: 0.57, z: 0, w: 0.05, h: 0.18, d: 0.05, color: '#D97706', metalness: 0.92, roughness: 0.18 },
      // Control panel accent
      { shape: 'box', x: -0.14, y: 0.62, z: 0.33, w: 0.32, h: 0.22, d: 0.05, color: accent, metalness: 0.3, roughness: 0.35 },
    ];
  }
  if (archetype === 'cnc') {
    return [
      { shape: 'box', x: 0, y: 0.1, z: 0, w: 0.96, h: 0.2, d: 0.92, color: secondary, metalness: 0.75, roughness: 0.4 },
      { shape: 'box', x: 0, y: 0.55, z: -0.05, w: 0.92, h: 0.74, d: 0.8, color: primary, metalness: 0.55, roughness: 0.35 },
      // Dark tinted viewing window
      { shape: 'box', x: -0.08, y: 0.58, z: 0.36, w: 0.46, h: 0.36, d: 0.04, color: '#0F172A', metalness: 0.2, roughness: 0.12 },
      // Accent stripe
      { shape: 'box', x: 0, y: 0.86, z: 0.37, w: 0.9, h: 0.08, d: 0.04, color: accent, metalness: 0.4, roughness: 0.35 },
      // Right CNC HMI controller
      { shape: 'box', x: 0.32, y: 0.56, z: 0.4, w: 0.22, h: 0.38, d: 0.1, color: '#1E293B', metalness: 0.4, roughness: 0.35 },
    ];
  }
  if (archetype === 'robot') {
    return [
      { shape: 'cylinder', x: 0, y: 0.15, z: 0, w: 0.46, h: 0.3, d: 0.46, color: secondary, metalness: 0.78, roughness: 0.36 },
      { shape: 'cylinder', x: 0, y: 0.38, z: 0, w: 0.32, h: 0.2, d: 0.32, color: primary, metalness: 0.55, roughness: 0.32 },
      { shape: 'box', x: 0.08, y: 0.62, z: 0, w: 0.14, h: 0.42, d: 0.16, color: primary, metalness: 0.55, roughness: 0.32, rz: -0.35 },
      { shape: 'sphere', x: 0.16, y: 0.8, z: 0, w: 0.18, h: 0.18, d: 0.18, color: accent, metalness: 0.6, roughness: 0.3 },
      { shape: 'box', x: 0.34, y: 0.74, z: 0, w: 0.38, h: 0.11, d: 0.12, color: primary, metalness: 0.55, roughness: 0.32, rz: -0.15 },
    ];
  }
  if (archetype === 'injection') {
    return [
      { shape: 'box', x: 0, y: 0.15, z: 0, w: 0.96, h: 0.3, d: 0.86, color: secondary, metalness: 0.75, roughness: 0.4 },
      { shape: 'box', x: -0.22, y: 0.54, z: 0, w: 0.44, h: 0.52, d: 0.72, color: primary, metalness: 0.55, roughness: 0.35 },
      { shape: 'cylinder', x: 0.22, y: 0.48, z: 0, w: 0.14, h: 0.44, d: 0.14, color: '#cbd5e1', metalness: 0.88, roughness: 0.2, rz: Math.PI / 2 },
      { shape: 'cone', x: 0.26, y: 0.76, z: 0, w: 0.22, h: 0.28, d: 0.22, color: '#e2e8f0', metalness: 0.85, roughness: 0.22, rz: Math.PI },
      { shape: 'box', x: 0, y: 0.6, z: 0.39, w: 0.28, h: 0.24, d: 0.06, color: accent, metalness: 0.35, roughness: 0.35 },
    ];
  }
  if (archetype === 'oven') {
    return [
      { shape: 'box', x: 0, y: 0.46, z: 0, w: 0.95, h: 0.78, d: 0.88, color: primary, metalness: 0.55, roughness: 0.42 },
      { shape: 'cylinder', x: -0.24, y: 0.92, z: 0, w: 0.14, h: 0.2, d: 0.14, color: secondary, metalness: 0.8, roughness: 0.35 },
      { shape: 'cylinder', x: 0.24, y: 0.92, z: 0, w: 0.14, h: 0.2, d: 0.14, color: secondary, metalness: 0.8, roughness: 0.35 },
      { shape: 'box', x: 0, y: 0.52, z: 0.45, w: 0.35, h: 0.24, d: 0.05, color: accent, metalness: 0.3, roughness: 0.35 },
    ];
  }
  return [
    { shape: 'box', x: 0, y: 0.1, z: 0, w: 0.95, h: 0.2, d: 0.9, color: secondary, metalness: 0.74, roughness: 0.4 },
    { shape: 'box', x: 0, y: 0.52, z: 0, w: 0.88, h: 0.68, d: 0.82, color: primary, metalness: 0.55, roughness: 0.38 },
    { shape: 'box', x: 0, y: 0.82, z: 0.42, w: 0.7, h: 0.08, d: 0.04, color: accent, metalness: 0.35, roughness: 0.35 },
  ];
}

function detectArchetypeFromText(text: string): {
  archetype: CustomMachineModelSpec['archetype'];
  category: EquipmentCategory;
  defaultName: string;
  dims: { length: number; width: number; height: number };
} {
  const lower = text.toLowerCase();
  if (/مكبس|تناي|ثني|مقص|press|stamp|punch|bend|hydraulic/i.test(lower)) {
    return {
      archetype: 'press',
      category: 'hydraulic_press',
      defaultName: 'Hydraulic Press (Photo 3D)',
      dims: { length: 2.2, width: 1.7, height: 2.7 },
    };
  }
  if (/لحام|weld|spot/i.test(lower)) {
    return {
      archetype: 'welder',
      category: 'welding_machine',
      defaultName: 'Spot Welder (Photo 3D)',
      dims: { length: 1.8, width: 1.5, height: 2.15 },
    };
  }
  if (/مخرط|فريز|ليزر|cnc|mill|lathe|laser/i.test(lower)) {
    return {
      archetype: 'cnc',
      category: 'cnc_machine',
      defaultName: 'CNC Machine (Photo 3D)',
      dims: { length: 2.4, width: 1.8, height: 2.3 },
    };
  }
  if (/روبوت|robot|arm/i.test(lower)) {
    return {
      archetype: 'robot',
      category: 'palletizer_robot',
      defaultName: 'Industrial Robot (Photo 3D)',
      dims: { length: 1.8, width: 1.8, height: 2.2 },
    };
  }
  if (/حقن|بلاستيك|injection|mold/i.test(lower)) {
    return {
      archetype: 'injection',
      category: 'injection_molding',
      defaultName: 'Injection Molding Machine (Photo 3D)',
      dims: { length: 3.4, width: 1.5, height: 2.2 },
    };
  }
  if (/فرن|دهان|تجفيف|oven|dryer|furnace|paint/i.test(lower)) {
    return {
      archetype: 'oven',
      category: 'painting_equipment',
      defaultName: 'Industrial Oven (Photo 3D)',
      dims: { length: 3.0, width: 1.9, height: 2.4 },
    };
  }
  if (/تغليف|تعبئ|pack|wrap|carton/i.test(lower)) {
    return {
      archetype: 'packaging',
      category: 'packaging_machine',
      defaultName: 'Packaging Machine (Photo 3D)',
      dims: { length: 2.2, width: 1.5, height: 1.95 },
    };
  }
  return {
    archetype: 'assembly',
    category: 'assembly_table',
    defaultName: 'Custom Machine (Photo 3D)',
    dims: { length: 2.0, width: 1.6, height: 2.1 },
  };
}

/**
 * Generates a realistic parametric 3D machine model from an uploaded machine photo
 * (works offline using color/aspect/keyword analysis, OR via Gemini Vision when API key is connected).
 */
export async function generateCustomMachineFromPhoto(params: {
  fileName: string;
  userNote?: string;
  imageFeatures?: Partial<BrowserImageFeatures>;
  apiKey?: string;
  model?: string;
}): Promise<PhotoMachineSpecResult> {
  const combinedHint = `${params.userNote || ''} ${params.fileName || ''}`.trim();
  const fallback = detectArchetypeFromText(combinedHint);
  const primary = params.imageFeatures?.primaryColor || '#2563EB';
  const secondary = params.imageFeatures?.secondaryColor || '#1E293B';
  const accent = params.imageFeatures?.accentColor || '#F59E0B';

  // Try Gemini Vision if user provided an API key + base64 image
  if (params.apiKey?.trim() && params.model?.trim() && params.imageFeatures?.base64Data) {
    try {
      const cleanModel = params.model.trim().replace(/^models\//, '');
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        cleanModel
      )}:generateContent?key=${encodeURIComponent(params.apiKey.trim())}`;
      const prompt = `Inspect this real industrial machine photo carefully and return STRICT raw JSON (no markdown) to reconstruct it as a realistic 3D CAD machine model:
{
  "machineName": "concise name in user's language or English",
  "archetype": "press"|"welder"|"cnc"|"robot"|"oven"|"injection"|"assembly"|"packaging"|"custom_box",
  "lengthM": 1.2..4.5,
  "widthM": 1.0..3.0,
  "heightM": 1.2..3.6,
  "primaryColor": "#hex",
  "secondaryColor": "#hex",
  "accentColor": "#hex",
  "parts": [
    { "shape": "box"|"cylinder"|"cone"|"sphere", "x": -0.45..0.45, "y": 0.05..0.95, "z": -0.45..0.45, "w": 0.05..0.98, "h": 0.05..0.95, "d": 0.05..0.98, "color": "#hex", "metalness": 0.2..0.9, "roughness": 0.15..0.7 }
  ]
}
User context: ${params.userNote || params.fileName}`;

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: params.imageFeatures.mimeType || 'image/jpeg',
                    data: params.imageFeatures.base64Data,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
      });

      if (resp.ok) {
        const data = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const parsed = JSON.parse(rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim()) as {
          machineName?: string;
          archetype?: CustomMachineModelSpec['archetype'];
          lengthM?: number;
          widthM?: number;
          heightM?: number;
          primaryColor?: string;
          secondaryColor?: string;
          accentColor?: string;
          parts?: CustomMeshPartSpec[];
        };
        const arch = parsed.archetype || fallback.archetype;
        const pCol = parsed.primaryColor || primary;
        const sCol = parsed.secondaryColor || secondary;
        const aCol = parsed.accentColor || accent;
        const validParts =
          Array.isArray(parsed.parts) && parsed.parts.length >= 2
            ? parsed.parts.slice(0, 14)
            : buildArchetypeParts(arch, pCol, sCol, aCol);

        const dims = {
          length: Math.max(0.8, Math.min(5.0, Number(parsed.lengthM) || fallback.dims.length)),
          width: Math.max(0.8, Math.min(3.5, Number(parsed.widthM) || fallback.dims.width)),
          height: Math.max(0.9, Math.min(4.0, Number(parsed.heightM) || fallback.dims.height)),
        };
        const mName = (parsed.machineName || fallback.defaultName).trim();
        return {
          machineName: mName,
          category: detectArchetypeFromText(arch).category,
          dimensions: dims,
          customModel: {
            archetype: arch,
            primaryColor: pCol,
            secondaryColor: sCol,
            accentColor: aCol,
            referencePhotoDataUrl: params.imageFeatures.photoDataUrl,
            sourceCaption: params.userNote || params.fileName,
            parts: validParts,
          },
          engineUsed: 'gemini_vision',
          summaryAr: `تم تحليل صورة الماكينة بـ Gemini Vision وتحويلها إلى نموذج 3D حقيقي "${mName}" (${dims.length.toFixed(1)}×${dims.width.toFixed(1)}×${dims.height.toFixed(1)} م) بألوانها وتفاصيلها وإضافتها للخط!`,
          summaryEn: `Analyzed machine photo via Gemini Vision and built custom 3D model "${mName}" (${dims.length.toFixed(1)}×${dims.width.toFixed(1)}×${dims.height.toFixed(1)}m) onto the production line!`,
        };
      }
    } catch {
      // Fall back cleanly to offline photo analyzer
    }
  }

  // Offline / fallback photo-to-3D reconstruction (uses real extracted photo colors + aspect + anatomy parts + photo texture)
  const aspect = params.imageFeatures?.aspectRatio || 1.2;
  const dims = {
    length: Number(Math.max(1.2, Math.min(4.0, fallback.dims.length * (aspect > 1.45 ? 1.15 : 1))).toFixed(2)),
    width: fallback.dims.width,
    height: Number(Math.max(1.4, Math.min(3.4, fallback.dims.height * (aspect < 0.85 ? 1.15 : 1))).toFixed(2)),
  };
  const customName =
    params.userNote && params.userNote.trim().length <= 42
      ? params.userNote.trim()
      : fallback.defaultName;

  return {
    machineName: customName,
    category: fallback.category,
    dimensions: dims,
    customModel: {
      archetype: fallback.archetype,
      primaryColor: primary,
      secondaryColor: secondary,
      accentColor: accent,
      referencePhotoDataUrl: params.imageFeatures?.photoDataUrl,
      sourceCaption: params.userNote || params.fileName,
      parts: buildArchetypeParts(fallback.archetype, primary, secondary, accent),
    },
    engineUsed: 'offline_photo_analyzer',
    summaryAr: `تم تحليل الصورة واستخراج ألوانها ونسبها وبناء نموذج 3D مخصص "${customName}" (${dims.length}×${dims.width}×${dims.height} م) مع لصق مرجع الصورة على جسم الماكينة وإضافتها للمصنع!`,
    summaryEn: `Analyzed photo colors/proportions and built custom 3D machine "${customName}" (${dims.length}×${dims.width}×${dims.height}m) with textured reference panel directly in the factory!`,
  };
}

export function createLayoutObjectFromPhotoSpec(
  spec: PhotoMachineSpecResult,
  position: { x: number; z: number },
  stageId?: string
): LayoutObject {
  return {
    id: uid('obj'),
    name: spec.machineName,
    kind: 'machine',
    category: spec.category,
    templateId: `photo_3d_${spec.customModel.archetype}`,
    stageId,
    connectedToIds: [],
    geometry: {
      position: { x: position.x, y: 0, z: position.z },
      dimensions: { ...spec.dimensions },
      rotationDeg: 0,
      clearanceM: 0.45,
    },
    operations: {
      processingTimeSec: 40,
      setupTimeSec: 0,
      loadingTimeSec: 3,
      unloadingTimeSec: 3,
      capacity: 1,
      availability: 0.97,
      requiredOperators: 1,
      mtbfSec: 18000,
      mttrSec: 360,
    },
    rendering: {
      color: spec.customModel.primaryColor,
      visible: true,
      locked: false,
      layer: 'equipment',
    },
    customModel: spec.customModel,
  };
}
