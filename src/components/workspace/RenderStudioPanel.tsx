import React, { useState } from 'react';
import {
  Camera,
  Check,
  Download,
  Film,
  Image as ImageIcon,
  RotateCcw,
  Sparkles,
  Square,
  Sun,
  Video,
  X,
} from 'lucide-react';
import {
  CaptureLightingMode,
  DEFAULT_RENDER_SETTINGS,
  FactoryRenderSettings,
  FloorFinishMode,
  LIGHTING_PRESETS,
  LightingPresetId,
  RenderQualityMode,
  ToneMappingPreset,
} from '../../three/factoryRenderStudio';
import {
  PHOTO_RESOLUTION_BASE,
  PhotoAspectRatioId,
  PhotoExportOptions,
  PhotoFormatId,
  PhotoResolutionId,
  VIDEO_RESOLUTION_BASE,
  VideoDirectorShotId,
  VideoExportOptions,
  VideoFpsOption,
  VideoResolutionId,
} from '../../three/cinemaRecorder';

export interface RenderedPhotoPreview {
  dataUrl: string;
  filename: string;
  width: number;
  height: number;
  format: PhotoFormatId;
}

export interface RenderedVideoPreview {
  url: string;
  filename: string;
  durationSec: number;
  sizeMb: string;
  mimeType: string;
}

interface RenderStudioPanelProps {
  isAr: boolean;
  open: boolean;
  onClose: () => void;
  settings: FactoryRenderSettings;
  onChangeSettings: (patch: Partial<FactoryRenderSettings>) => void;
  onApplyPreset: (presetId: LightingPresetId) => void;
  onResetSettings: () => void;
  photoOptions: PhotoExportOptions;
  onChangePhotoOptions: (patch: Partial<PhotoExportOptions>) => void;
  isRenderingPhoto: boolean;
  lastPhoto: RenderedPhotoPreview | null;
  onRenderPhoto: () => void;
  onDownloadLastPhoto: () => void;
  videoOptions: VideoExportOptions;
  onChangeVideoOptions: (patch: Partial<VideoExportOptions>) => void;
  isRecordingVideo: boolean;
  recordingElapsedSec: number;
  recordingProgressPct: number;
  recordingFramesRendered: number;
  recordingTargetFrames: number;
  lastVideo: RenderedVideoPreview | null;
  onStartVideo: () => void;
  onStopVideo: () => void;
  onDownloadLastVideo: () => void;
}

type StudioTab = 'lighting' | 'photo' | 'video';

export const RenderStudioPanel: React.FC<RenderStudioPanelProps> = ({
  isAr,
  open,
  onClose,
  settings,
  onChangeSettings,
  onApplyPreset,
  onResetSettings,
  photoOptions,
  onChangePhotoOptions,
  isRenderingPhoto,
  lastPhoto,
  onRenderPhoto,
  onDownloadLastPhoto,
  videoOptions,
  onChangeVideoOptions,
  isRecordingVideo,
  recordingProgressPct,
  recordingFramesRendered,
  recordingTargetFrames,
  lastVideo,
  onStartVideo,
  onStopVideo,
  onDownloadLastVideo,
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>('lighting');

  if (!open) return null;

  const presetList = Object.values(LIGHTING_PRESETS);

  const sliderRow = (
    label: string,
    valueText: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (val: number) => void,
    testId?: string
  ) => (
    <label className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-neutral-200 font-medium">{label}</span>
        <span className="font-mono-tabular text-amber-300 font-semibold">{valueText}</span>
      </div>
      <input
        type="range"
        data-testid={testId}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-2 accent-amber-500 cursor-pointer"
      />
    </label>
  );

  return (
    <div
      data-testid="render-studio-panel"
      dir={isAr ? 'rtl' : 'ltr'}
      className="pointer-events-auto absolute top-14 right-3 z-30 w-[340px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100%-4.5rem)] flex flex-col rounded-xl border border-white/15 bg-neutral-950/94 text-neutral-100 shadow-2xl backdrop-blur-md overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2.5 bg-gradient-to-r from-amber-500/15 via-neutral-900/60 to-sky-500/15">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-bold truncate text-white">
              {isAr ? 'استوديو الريندر والإضاءة والتصوير' : 'Render, Lighting & Cinema Studio'}
            </div>
            <div className="text-[10px] text-neutral-400 truncate">
              {isAr ? 'إخراج واقعي 4K · تحكم كامل في إضاءة المصنع' : 'Photorealistic PBR · 4K Photo & Cinema Video'}
            </div>
          </div>
        </div>
        <button
          type="button"
          data-testid="close-render-studio"
          onClick={onClose}
          aria-label={isAr ? 'إغلاق استوديو الريندر' : 'Close Render Studio'}
          className="flex items-center justify-center min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-7 sm:w-7 rounded-lg text-neutral-300 hover:bg-white/10 hover:text-white shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 3 Studio Tabs */}
      <div className="grid grid-cols-3 gap-1 p-1.5 bg-neutral-900/90 border-b border-white/10 text-[11px]">
        <button
          type="button"
          data-testid="studio-tab-lighting"
          onClick={() => setActiveTab('lighting')}
          className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 min-h-[44px] sm:min-h-0 font-semibold transition-colors ${
            activeTab === 'lighting'
              ? 'bg-amber-500 text-neutral-950 shadow'
              : 'text-neutral-300 hover:bg-white/10'
          }`}
        >
          <Sun className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{isAr ? 'الإضاءة' : 'Lighting'}</span>
        </button>
        <button
          type="button"
          data-testid="studio-tab-photo"
          onClick={() => setActiveTab('photo')}
          className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 min-h-[44px] sm:min-h-0 font-semibold transition-colors ${
            activeTab === 'photo'
              ? 'bg-sky-500 text-neutral-950 shadow'
              : 'text-neutral-300 hover:bg-white/10'
          }`}
        >
          <Camera className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{isAr ? 'صورة 4K' : '4K Photo'}</span>
        </button>
        <button
          type="button"
          data-testid="studio-tab-video"
          onClick={() => setActiveTab('video')}
          className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 min-h-[44px] sm:min-h-0 font-semibold transition-colors ${
            activeTab === 'video'
              ? 'bg-rose-500 text-white shadow'
              : 'text-neutral-300 hover:bg-white/10'
          }`}
        >
          <Film className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{isAr ? 'فيديو' : 'Video'}</span>
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3.5 text-xs">
        {/* ─── TAB 1: LIGHTING & PHOTOREALISM ─── */}
        {activeTab === 'lighting' && (
          <>
            {/* Quick Lighting Presets */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-amber-300">
                  {isAr ? 'مشاهد إضاءة جاهزة (Presets)' : 'Factory Lighting Presets'}
                </span>
                <button
                  type="button"
                  onClick={onResetSettings}
                  className="flex items-center gap-1 rounded px-2 py-1 min-h-[44px] sm:min-h-0 text-[10px] text-neutral-300 hover:bg-white/10"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isAr ? 'افتراضي' : 'Reset'}</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {presetList.map((p) => {
                  const active = settings.preset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`lighting-preset-${p.id}`}
                      onClick={() => onApplyPreset(p.id)}
                      className={`text-start rounded-lg border px-2.5 py-2 min-h-[44px] sm:min-h-0 transition-all ${
                        active
                          ? 'border-amber-400 bg-amber-500/20 text-white shadow-sm'
                          : 'border-white/10 bg-white/5 text-neutral-300 hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px] font-bold">
                        <span className="truncate">{isAr ? p.nameAr : p.nameEn}</span>
                        {active && <Check className="w-3 h-3 text-amber-400 shrink-0" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Render Quality & Floor Material */}
            <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-neutral-400 font-semibold">
                  {isAr ? 'جودة الريندر' : 'Render Quality'}
                </span>
                <select
                  data-testid="render-quality-select"
                  value={settings.quality}
                  onChange={(e) => onChangeSettings({ quality: e.target.value as RenderQualityMode })}
                  className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none"
                >
                  <option value="performance">{isAr ? 'سريع (Performance)' : 'Performance (Fast)'}</option>
                  <option value="realistic">{isAr ? 'واقعي (Realistic PBR)' : 'Realistic PBR'}</option>
                  <option value="ultra_cinema">{isAr ? 'سينمائي فائق (Ultra)' : 'Ultra Cinema (4K Shadows)'}</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-neutral-400 font-semibold">
                  {isAr ? 'خامة أرضية المصنع' : 'Factory Floor Finish'}
                </span>
                <select
                  data-testid="floor-finish-select"
                  value={settings.floorFinish}
                  onChange={(e) => onChangeSettings({ floorFinish: e.target.value as FloorFinishMode })}
                  className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none"
                >
                  <option value="polished_epoxy">{isAr ? 'إيبوكسي صناعي لامع' : 'Polished Epoxy'}</option>
                  <option value="raw_concrete">{isAr ? 'خرسانة مصنع مطفية' : 'Brushed Concrete'}</option>
                  <option value="cleanroom_white">{isAr ? 'إيبوكسي أبيض ESD' : 'Cleanroom ESD White'}</option>
                </select>
              </label>
            </div>

            {/* Sun & High-Bay Lighting Sliders */}
            <div className="space-y-2.5 border-t border-white/10 pt-3">
              <div className="text-[11px] font-bold text-sky-300">
                {isAr ? 'التحكم في الشمس وكشافات الهانجر' : 'Sun & High-Bay LED Controls'}
              </div>
              {sliderRow(
                isAr ? 'ارتفاع الشمس (الوقت)' : 'Sun Elevation (Time of Day)',
                `${Math.round(settings.sunElevationDeg)}°`,
                settings.sunElevationDeg,
                5,
                85,
                1,
                (v) => onChangeSettings({ sunElevationDeg: v }),
                'slider-sun-elevation'
              )}
              {sliderRow(
                isAr ? 'اتجاه الشمس والظلال' : 'Sun Direction (Azimuth)',
                `${Math.round(settings.sunAzimuthDeg)}°`,
                settings.sunAzimuthDeg,
                0,
                360,
                5,
                (v) => onChangeSettings({ sunAzimuthDeg: v }),
                'slider-sun-azimuth'
              )}
              {sliderRow(
                isAr ? 'قوة ضوء الشمس' : 'Sunlight Intensity',
                settings.sunIntensity.toFixed(2),
                settings.sunIntensity,
                0,
                3,
                0.05,
                (v) => onChangeSettings({ sunIntensity: v }),
                'slider-sun-intensity'
              )}
              {sliderRow(
                isAr ? 'إضاءة كشافات السقف (High-Bay LED)' : 'Interior High-Bay LED Intensity',
                settings.highBayIntensity.toFixed(2),
                settings.highBayIntensity,
                0,
                3,
                0.05,
                (v) => onChangeSettings({ highBayIntensity: v }),
                'slider-highbay-intensity'
              )}
              {sliderRow(
                isAr ? 'حرارة اللون (كلفن)' : 'Color Temperature (Kelvin)',
                `${Math.round(settings.lightTempKelvin)}K`,
                settings.lightTempKelvin,
                2700,
                7500,
                100,
                (v) => onChangeSettings({ lightTempKelvin: v }),
                'slider-kelvin'
              )}
              {sliderRow(
                isAr ? 'الإضاءة المحيطة والانعكاسات' : 'Ambient & Reflections (IBL)',
                settings.ambientIntensity.toFixed(2),
                settings.ambientIntensity,
                0.1,
                2.2,
                0.05,
                (v) => onChangeSettings({ ambientIntensity: v })
              )}
            </div>

            {/* Camera Optics & Post-Processing */}
            <div className="space-y-2.5 border-t border-white/10 pt-3">
              <div className="text-[11px] font-bold text-violet-300">
                {isAr ? 'العدسة والمعالجة السينمائية (Post-FX)' : 'Camera Lens & Cinema Grading'}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-neutral-400 font-semibold">
                    {isAr ? 'العدسة (Focal Length)' : 'Cinema Lens'}
                  </span>
                  <select
                    value={settings.focalLengthMm}
                    onChange={(e) => onChangeSettings({ focalLengthMm: Number(e.target.value) })}
                    className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none"
                  >
                    <option value={24}>{isAr ? '24mm واسع (Wide)' : '24mm Wide Angle'}</option>
                    <option value={35}>{isAr ? '35mm سينمائي' : '35mm Cinema'}</option>
                    <option value={50}>{isAr ? '50mm طبيعي' : '50mm Natural Eye'}</option>
                    <option value={85}>{isAr ? '85mm تيلي فوتو' : '85mm Telephoto'}</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-neutral-400 font-semibold">
                    {isAr ? 'منحنى الألوان (Tone Map)' : 'Tone Mapping'}
                  </span>
                  <select
                    value={settings.toneMapping}
                    onChange={(e) => onChangeSettings({ toneMapping: e.target.value as ToneMappingPreset })}
                    className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none"
                  >
                    <option value="aces">ACES Filmic</option>
                    <option value="agx">AgX Studio</option>
                    <option value="neutral">Neutral PBR</option>
                  </select>
                </label>
              </div>

              {sliderRow(
                isAr ? 'التعرض الضوئي (Exposure)' : 'Exposure',
                settings.exposure.toFixed(2),
                settings.exposure,
                0.5,
                2.0,
                0.04,
                (v) => onChangeSettings({ exposure: v })
              )}
              {sliderRow(
                isAr ? 'توهج الإضاءة (Bloom Glow)' : 'Light Bloom Glow',
                settings.bloomStrength.toFixed(2),
                settings.bloomStrength,
                0,
                1.2,
                0.02,
                (v) => onChangeSettings({ bloomStrength: v })
              )}
              {sliderRow(
                isAr ? 'التباين (Contrast)' : 'Contrast',
                settings.contrast.toFixed(2),
                settings.contrast,
                0.75,
                1.35,
                0.02,
                (v) => onChangeSettings({ contrast: v })
              )}
              {sliderRow(
                isAr ? 'تشبع الألوان (Saturation)' : 'Saturation',
                settings.saturation.toFixed(2),
                settings.saturation,
                0.5,
                1.5,
                0.02,
                (v) => onChangeSettings({ saturation: v })
              )}
              {sliderRow(
                isAr ? 'الضباب الجوي والعمق (Haze)' : 'Atmospheric Depth Haze',
                `${Math.round(settings.fogMultiplier * 100)}%`,
                settings.fogMultiplier,
                0,
                1.5,
                0.05,
                (v) => onChangeSettings({ fogMultiplier: v })
              )}

              {/* Toggles */}
              <div className="flex flex-col gap-1.5 pt-1">
                <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                  <span className="text-[11px] text-neutral-200">
                    {isAr
                      ? 'موديلات الماكينات والعمال الواقعية (GLB 3D)'
                      : 'Real 3D Machine & Worker Models (GLB)'}
                  </span>
                  <input
                    type="checkbox"
                    data-testid="toggle-real-glb-models"
                    checked={settings.useRealGlbModels}
                    onChange={(e) => onChangeSettings({ useRealGlbModels: e.target.checked })}
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                  <span className="text-[11px] text-neutral-200">
                    {isAr ? 'حزم إضاءة هوائية (God-Rays)' : 'Volumetric High-Bay Light Shafts'}
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.volumetricBeams}
                    onChange={(e) => onChangeSettings({ volumetricBeams: e.target.checked })}
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                  <span className="text-[11px] text-neutral-200">
                    {isAr ? 'وضع تصوير نظيف (إخفاء الشبكة والمناطق)' : 'Clean Factory Look (Hide Grid & Zones)'}
                  </span>
                  <input
                    type="checkbox"
                    data-testid="toggle-clean-photo-mode"
                    checked={settings.cleanPhotoMode}
                    onChange={(e) => onChangeSettings({ cleanPhotoMode: e.target.checked })}
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>
              </div>
            </div>
          </>
        )}

        {/* ─── TAB 2: ULTRA-HD PHOTO RENDER ─── */}
        {activeTab === 'photo' && (
          <div className="space-y-3">
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-2.5 text-[11px] text-sky-100 leading-relaxed">
              {isAr
                ? 'يصوّر لقطة ريندر فائقة الدقة (حتى 4K) بظلال محسّنة ومعالجة ألوان سينمائية جاهزة للعرض على العملاء.'
                : 'Renders a crisp high-resolution studio photograph (up to 4K UHD) with enhanced shadows, bloom, and optional engineering title plate.'}
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-neutral-400 font-semibold">
                {isAr ? 'دقة الصورة (Resolution)' : 'Output Resolution'}
              </span>
              <select
                data-testid="photo-resolution-select"
                value={photoOptions.resolution}
                onChange={(e) => onChangePhotoOptions({ resolution: e.target.value as PhotoResolutionId })}
                className="rounded-lg bg-neutral-900 border border-white/15 px-2.5 py-2 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none"
              >
                {Object.entries(PHOTO_RESOLUTION_BASE).map(([id, meta]) => (
                  <option key={id} value={id}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-neutral-400 font-semibold">
                  {isAr ? 'نسبة الإطار (Aspect)' : 'Aspect Ratio'}
                </span>
                <select
                  value={photoOptions.aspectRatio}
                  onChange={(e) => onChangePhotoOptions({ aspectRatio: e.target.value as PhotoAspectRatioId })}
                  className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none"
                >
                  <option value="16:9">16:9 Widescreen</option>
                  <option value="21:9">21:9 Cinema</option>
                  <option value="4:3">4:3 Presentation</option>
                  <option value="1:1">1:1 Square</option>
                  <option value="viewport">{isAr ? 'نفس الشاشة' : 'Current Viewport'}</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-neutral-400 font-semibold">
                  {isAr ? 'صيغة الملف' : 'File Format'}
                </span>
                <select
                  value={photoOptions.format}
                  onChange={(e) => onChangePhotoOptions({ format: e.target.value as PhotoFormatId })}
                  className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none"
                >
                  <option value="png">PNG (Lossless HQ)</option>
                  <option value="jpeg">JPEG (95% Print)</option>
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-neutral-400 font-semibold">
                {isAr ? 'إضاءة الريندر (تطابق 4K والفيديو)' : 'Render Lighting Preset (Matches Video)'}
              </span>
              <select
                data-testid="photo-lighting-select"
                value={photoOptions.lightingMode}
                onChange={(e) =>
                  onChangePhotoOptions({ lightingMode: e.target.value as CaptureLightingMode })
                }
                className="rounded-lg bg-neutral-900 border border-white/15 px-2.5 py-2 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none"
              >
                <option value="clean_studio">
                  {isAr ? '✨ ستوديو 4K نظيف (بدون توهّج أبيض)' : '✨ Clean Studio 4K Preset (Recommended)'}
                </option>
                <option value="current_viewport">
                  {isAr ? 'نفس إضاءة العرض الحالية' : 'Current Viewport Lighting'}
                </option>
                {presetList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {isAr ? p.nameAr : p.nameEn}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1.5">
              <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                <span className="text-[11px] text-neutral-200">
                  {isAr ? 'إخفاء الشبكة والمناطق في الصورة' : 'Hide Grid & Zones in Photo'}
                </span>
                <input
                  type="checkbox"
                  checked={photoOptions.hideGridAndZones}
                  onChange={(e) => onChangePhotoOptions({ hideGridAndZones: e.target.checked })}
                  className="h-4 w-4 accent-sky-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                <span className="text-[11px] text-neutral-200">
                  {isAr ? 'إطار سينمائي أسود (Letterbox)' : 'Cinema Letterbox Matte Bars'}
                </span>
                <input
                  type="checkbox"
                  checked={photoOptions.cinemaLetterbox}
                  onChange={(e) => onChangePhotoOptions({ cinemaLetterbox: e.target.checked })}
                  className="h-4 w-4 accent-sky-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                <span className="text-[11px] text-neutral-200">
                  {isAr ? 'لوحة بيانات المصنع والـ KPIs أسفل الصورة' : 'Engineering Title Plate & KPIs'}
                </span>
                <input
                  type="checkbox"
                  checked={photoOptions.includeWatermark}
                  onChange={(e) => onChangePhotoOptions({ includeWatermark: e.target.checked })}
                  className="h-4 w-4 accent-sky-500"
                />
              </label>
            </div>

            <button
              type="button"
              data-testid="btn-render-hd-photo"
              disabled={isRenderingPhoto}
              onClick={onRenderPhoto}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 px-3 py-2.5 min-h-[44px] text-xs font-bold text-neutral-950 shadow-lg transition-colors"
            >
              <Camera className="w-4 h-4" />
              <span>
                {isRenderingPhoto
                  ? isAr
                    ? 'جاري عمل الريندر الفائق...'
                    : 'Rendering Ultra-HD Photo...'
                  : isAr
                  ? 'ريندر وتصوير صورة عالية الجودة'
                  : 'Render & Download HD/4K Photo'}
              </span>
            </button>

            {lastPhoto && (
              <div
                data-testid="rendered-photo-preview"
                className="rounded-lg border border-white/15 bg-black/50 p-2 space-y-2"
              >
                <img
                  src={lastPhoto.dataUrl}
                  alt={lastPhoto.filename}
                  className="w-full rounded border border-white/10 object-contain max-h-44 bg-black"
                />
                <div className="flex items-center justify-between gap-2 text-[10px] text-neutral-300">
                  <span className="font-mono-tabular flex items-center gap-1">
                    <ImageIcon className="w-3 h-3 text-sky-400" />
                    {lastPhoto.width}×{lastPhoto.height} · {lastPhoto.format.toUpperCase()}
                  </span>
                  <button
                    type="button"
                    onClick={onDownloadLastPhoto}
                    className="flex items-center gap-1 rounded bg-white/15 hover:bg-white/25 px-2.5 py-1.5 min-h-[44px] sm:min-h-0 font-bold text-white"
                  >
                    <Download className="w-3 h-3" />
                    <span>{isAr ? 'تحميل مرة أخرى' : 'Save Again'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ─── TAB 3: CINEMA VIDEO DIRECTOR & RECORDER ─── */}
        {activeTab === 'video' && (
          <div className="space-y-3">
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-100 leading-relaxed">
              {isAr
                ? 'سجّل فيديو سينمائي عالي الجودة للمصنع أثناء التشغيل الفعلي — إما بحركة كاميرا أوتوماتيكية (درون / دوللي / جولة) أو بالتصوير الحر أثناء التجول أو سواقة الكلارك!'
                : 'Record high-bitrate factory showcase videos with automated Cinema Director camera tracks (Drone Orbit, Line Dolly, Walkthrough, Crane Reveal) or free live recording.'}
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-neutral-400 font-semibold">
                {isAr ? 'حركة الكاميرا والإخراج (Camera Director)' : 'Camera Director Shot'}
              </span>
              <select
                data-testid="video-director-select"
                disabled={isRecordingVideo}
                value={videoOptions.directorShot}
                onChange={(e) => onChangeVideoOptions({ directorShot: e.target.value as VideoDirectorShotId })}
                className="rounded-lg bg-neutral-900 border border-white/15 px-2.5 py-2 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none disabled:opacity-50"
              >
                <option value="orbit_drone">
                  {isAr ? '🚁 دوران درون 360° حول المصنع' : '🚁 360° Aerial Drone Orbit'}
                </option>
                <option value="line_dolly">
                  {isAr ? '🎥 تتبع سينمائي بطول خط الإنتاج (Dolly)' : '🎥 Production Line Tracking Dolly'}
                </option>
                <option value="interior_walkthrough">
                  {isAr ? '🚶 جولة أوتوماتيكية داخل الصالة' : '🚶 Automated Interior Walkthrough'}
                </option>
                <option value="hero_reveal">
                  {isAr ? '🎬 لقطة كرين صاعدة (Hero Reveal)' : '🎬 Architectural Crane Hero Reveal'}
                </option>
                <option value="manual">
                  {isAr ? '🕹️ تصوير حر مباشر (تجوّل / كلارك / تريلا)' : '🕹️ Free Live Recording (Walk / Drive / Orbit)'}
                </option>
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-neutral-400 font-semibold">
                  {isAr ? 'دقة الفيديو' : 'Video Resolution'}
                </span>
                <select
                  data-testid="video-resolution-select"
                  disabled={isRecordingVideo}
                  value={videoOptions.resolution}
                  onChange={(e) => {
                    const nextRes = e.target.value as VideoResolutionId;
                    const recMbps =
                      nextRes === 'uhd_4k' ? 70 : nextRes === 'qhd_2k' ? 48 : nextRes === 'fhd_1080p' ? 30 : 18;
                    onChangeVideoOptions({ resolution: nextRes, bitrateMbps: recMbps });
                  }}
                  className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none disabled:opacity-50"
                >
                  {Object.entries(VIDEO_RESOLUTION_BASE).map(([id, meta]) => (
                    <option key={id} value={id}>
                      {meta.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-neutral-400 font-semibold">
                  {isAr ? 'معدل الإطارات (FPS)' : 'Frame Rate'}
                </span>
                <select
                  disabled={isRecordingVideo}
                  value={videoOptions.fps}
                  onChange={(e) => onChangeVideoOptions({ fps: Number(e.target.value) as VideoFpsOption })}
                  className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none disabled:opacity-50"
                >
                  <option value={30}>30 FPS (Cinema Smooth)</option>
                  <option value={60}>60 FPS (Ultra Fluid)</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-neutral-400 font-semibold">
                  {isAr
                    ? `مدة اللقطة (${Math.round(videoOptions.durationSec * videoOptions.fps)} إطار)`
                    : `Take Length (${Math.round(videoOptions.durationSec * videoOptions.fps)} frames)`}
                </span>
                <select
                  data-testid="video-duration-select"
                  disabled={isRecordingVideo}
                  value={videoOptions.durationSec}
                  onChange={(e) => onChangeVideoOptions({ durationSec: Number(e.target.value) })}
                  className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none disabled:opacity-50"
                >
                  <option value={6}>6s · {6 * videoOptions.fps} {isAr ? 'إطار' : 'frames'}</option>
                  <option value={10}>10s · {10 * videoOptions.fps} {isAr ? 'إطار' : 'frames'}</option>
                  <option value={15}>15s · {15 * videoOptions.fps} {isAr ? 'إطار' : 'frames'}</option>
                  <option value={20}>20s · {20 * videoOptions.fps} {isAr ? 'إطار' : 'frames'}</option>
                  <option value={30}>30s · {30 * videoOptions.fps} {isAr ? 'إطار' : 'frames'}</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] text-neutral-400 font-semibold">
                  {isAr ? 'جودة البت ريت (Bitrate)' : 'Video Quality (Bitrate)'}
                </span>
                <select
                  data-testid="video-bitrate-select"
                  disabled={isRecordingVideo}
                  value={videoOptions.bitrateMbps}
                  onChange={(e) => onChangeVideoOptions({ bitrateMbps: Number(e.target.value) })}
                  className="rounded-lg bg-neutral-900 border border-white/15 px-2 py-1.5 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none disabled:opacity-50"
                >
                  <option value={18}>18 Mbps (720p HD)</option>
                  <option value={30}>30 Mbps (1080p Broadcast)</option>
                  <option value={48}>48 Mbps (2K QHD Master)</option>
                  <option value={60}>60 Mbps (4K Cinema)</option>
                  <option value={70}>70 Mbps (4K Studio)</option>
                  <option value={80}>80 Mbps (4K Max Master)</option>
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-neutral-400 font-semibold">
                {isAr ? 'إضاءة التصوير (نفس إعداد صور 4K)' : 'Video Render Lighting (Matches 4K Still)'}
              </span>
              <select
                data-testid="video-lighting-select"
                disabled={isRecordingVideo}
                value={videoOptions.lightingMode}
                onChange={(e) =>
                  onChangeVideoOptions({ lightingMode: e.target.value as CaptureLightingMode })
                }
                className="rounded-lg bg-neutral-900 border border-white/15 px-2.5 py-2 min-h-[44px] sm:min-h-0 text-[11px] text-white outline-none disabled:opacity-50"
              >
                <option value="clean_studio">
                  {isAr ? '✨ ستوديو 4K نظيف (نفس لقطات 4K)' : '✨ Clean Studio 4K Preset (Matches 4K Still)'}
                </option>
                <option value="current_viewport">
                  {isAr ? 'نفس إضاءة العرض الحالية' : 'Current Viewport Lighting'}
                </option>
                {presetList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {isAr ? p.nameAr : p.nameEn}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1.5">
              <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                <span className="text-[11px] text-neutral-200">
                  {isAr ? 'تشغيل خطوط الإنتاج والعمال تلقائياً أثناء التصوير' : 'Auto-Animate Production Line During Shot'}
                </span>
                <input
                  type="checkbox"
                  disabled={isRecordingVideo}
                  checked={videoOptions.autoRunSimulation}
                  onChange={(e) => onChangeVideoOptions({ autoRunSimulation: e.target.checked })}
                  className="h-4 w-4 accent-rose-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                <span className="text-[11px] text-neutral-200">
                  {isAr ? 'إخفاء الشبكة والمناطق لظهور مصنع حقيقي' : 'Hide Grid & Zones for Clean Footage'}
                </span>
                <input
                  type="checkbox"
                  disabled={isRecordingVideo}
                  checked={videoOptions.hideGridAndZones}
                  onChange={(e) => onChangeVideoOptions({ hideGridAndZones: e.target.checked })}
                  className="h-4 w-4 accent-rose-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                <span className="text-[11px] text-neutral-200">
                  {isAr ? 'أشرطة سينمائية (Letterbox 2.39:1)' : 'Cinema Letterbox Bars'}
                </span>
                <input
                  type="checkbox"
                  disabled={isRecordingVideo}
                  checked={videoOptions.cinemaLetterbox}
                  onChange={(e) => onChangeVideoOptions({ cinemaLetterbox: e.target.checked })}
                  className="h-4 w-4 accent-rose-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2 min-h-[44px] sm:min-h-0 cursor-pointer">
                <span className="text-[11px] text-neutral-200">
                  {isAr ? 'شريط بيانات المصنع أسفل الفيديو' : 'Engineering Lower-Third Plate'}
                </span>
                <input
                  type="checkbox"
                  disabled={isRecordingVideo}
                  checked={videoOptions.includeWatermark}
                  onChange={(e) => onChangeVideoOptions({ includeWatermark: e.target.checked })}
                  className="h-4 w-4 accent-rose-500"
                />
              </label>
            </div>

            {!isRecordingVideo ? (
              <button
                type="button"
                data-testid="btn-start-cinema-video"
                onClick={onStartVideo}
                className="w-full flex items-center justify-center gap-2 rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-2.5 min-h-[44px] text-xs font-bold text-white shadow-lg transition-colors"
              >
                <Video className="w-4 h-4" />
                <span>{isAr ? 'بدء تصوير الفيديو السينمائي' : 'Start Cinema Video Recording'}</span>
              </button>
            ) : (
              <div className="space-y-2 rounded-lg border border-rose-500/50 bg-rose-950/50 p-2.5">
                <div className="flex items-center justify-between text-xs font-mono-tabular">
                  <span
                    data-testid="recording-frame-counter"
                    className="flex items-center gap-1.5 font-bold text-rose-300"
                  >
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse" />
                    {isAr
                      ? `إطار ${recordingFramesRendered} / ${recordingTargetFrames}`
                      : `Frame ${recordingFramesRendered} / ${recordingTargetFrames}`}
                  </span>
                  <span className="text-amber-300 font-bold">{Math.round(recordingProgressPct)}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-rose-500 transition-all duration-150"
                    style={{ width: `${Math.min(100, Math.max(0, recordingProgressPct))}%` }}
                  />
                </div>
                <button
                  type="button"
                  data-testid="btn-stop-cinema-video"
                  onClick={onStopVideo}
                  className="w-full flex items-center justify-center gap-2 rounded-lg bg-white text-rose-700 hover:bg-neutral-100 px-3 py-2 min-h-[44px] text-xs font-bold shadow"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>{isAr ? 'إيقاف وحفظ مبكر' : 'Stop Early & Save'}</span>
                </button>
              </div>
            )}

            {lastVideo && !isRecordingVideo && (
              <div
                data-testid="rendered-video-preview"
                className="rounded-lg border border-white/15 bg-black/50 p-2 space-y-2"
              >
                <video
                  src={lastVideo.url}
                  controls
                  playsInline
                  className="w-full rounded border border-white/10 max-h-44 bg-black"
                />
                <div className="flex items-center justify-between gap-2 text-[10px] text-neutral-300">
                  <span className="font-mono-tabular">
                    {lastVideo.durationSec.toFixed(1)}s · {lastVideo.sizeMb} MB
                  </span>
                  <button
                    type="button"
                    onClick={onDownloadLastVideo}
                    className="flex items-center gap-1 rounded bg-white/15 hover:bg-white/25 px-2.5 py-1.5 min-h-[44px] sm:min-h-0 font-bold text-white"
                  >
                    <Download className="w-3 h-3" />
                    <span>{isAr ? 'تحميل الفيديو' : 'Save Video'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quick Footer Summary */}
      <div className="flex items-center justify-between border-t border-white/10 bg-black/50 px-3 py-1.5 text-[10px] text-neutral-400 font-mono-tabular">
        <span>
          {settings.quality === 'ultra_cinema'
            ? 'ULTRA PBR'
            : settings.quality === 'realistic'
            ? 'REALISTIC PBR'
            : 'FAST'}
        </span>
        <span>
          {settings.focalLengthMm}mm · {Math.round(settings.lightTempKelvin)}K · EV {settings.exposure.toFixed(2)}
        </span>
      </div>
    </div>
  );
};

export { DEFAULT_RENDER_SETTINGS };
