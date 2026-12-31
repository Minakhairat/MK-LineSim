import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  DEFAULT_RENDER_SETTINGS,
  LIGHTING_PRESETS,
  buildHighBayLightingRig,
  computeSkyPalette,
  computeSunPosition,
  focalLengthMmToFovDeg,
  kelvinToRgbHex,
  resolveThreeToneMapping,
} from '../src/three/factoryRenderStudio';
import {
  buildProjectOverlayMeta,
  evaluateDirectorCameraPose,
  pickBestVideoMimeType,
  resolvePhotoDimensions,
} from '../src/three/cinemaRecorder';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { createMegaFactoryReferenceProject } from '../src/data/megaFactoryReferenceProject';

test('Render Studio: kelvinToRgbHex produces physically accurate warm-to-cool color ramp', () => {
  const warm = kelvinToRgbHex(2700);
  const neutral = kelvinToRgbHex(5500);
  const cool = kelvinToRgbHex(7800);

  const rgb = (hex: number) => ({ r: (hex >> 16) & 255, g: (hex >> 8) & 255, b: hex & 255 });
  const w = rgb(warm);
  const n = rgb(neutral);
  const c = rgb(cool);

  assert.ok(w.r > w.g && w.g > w.b, `2700K should be warm amber, got ${JSON.stringify(w)}`);
  assert.ok(n.r >= 240 && n.g >= 230 && n.b >= 215, `5500K should be neutral daylight white, got ${JSON.stringify(n)}`);
  assert.ok(c.b === 255 && c.b > c.r, `7800K should be cool blue-white LED, got ${JSON.stringify(c)}`);
  // Clamps NaN / out-of-range safely
  assert.ok(Number.isFinite(kelvinToRgbHex(Number.NaN)));
  assert.equal(kelvinToRgbHex(500), kelvinToRgbHex(2000));
});

test('Render Studio: focalLengthMmToFovDeg follows 35mm full-frame optics monotonically', () => {
  const f24 = focalLengthMmToFovDeg(24);
  const f35 = focalLengthMmToFovDeg(35);
  const f50 = focalLengthMmToFovDeg(50);
  const f85 = focalLengthMmToFovDeg(85);

  assert.ok(f24 > f35 && f35 > f50 && f50 > f85, `Expected monotonic decrease: ${f24}, ${f35}, ${f50}, ${f85}`);
  assert.ok(Math.abs(f35 - 37.8) < 0.5, `35mm vertical FOV should be ~37.8°, got ${f35}`);
  assert.ok(Math.abs(f50 - 27.0) < 0.5, `50mm vertical FOV should be ~27.0°, got ${f50}`);
});

test('Render Studio: all 6 lighting presets have valid bilingual metadata and bounded parameters', () => {
  const keys = Object.keys(LIGHTING_PRESETS);
  assert.equal(keys.length, 6);
  for (const preset of Object.values(LIGHTING_PRESETS)) {
    assert.ok(preset.nameEn.length > 2 && preset.nameAr.length > 2);
    assert.ok(preset.settings.sunElevationDeg >= 5 && preset.settings.sunElevationDeg <= 85);
    assert.ok(preset.settings.lightTempKelvin >= 2700 && preset.settings.lightTempKelvin <= 7500);
    assert.ok(preset.settings.exposure >= 0.5 && preset.settings.exposure <= 2.0);
    assert.ok(preset.settings.bloomStrength >= 0 && preset.settings.bloomStrength <= 1.5);
  }
  assert.equal(resolveThreeToneMapping('aces'), THREE.ACESFilmicToneMapping);
  assert.equal(resolveThreeToneMapping('agx'), THREE.AgXToneMapping);
  assert.equal(resolveThreeToneMapping('neutral'), THREE.NeutralToneMapping);
});

test('Render Studio: computeSunPosition & computeSkyPalette respond to elevation, azimuth & night shift', () => {
  const lowSun = computeSunPosition(15, 10, 100, 12, 45);
  const highSun = computeSunPosition(15, 10, 100, 72, 45);
  assert.ok(highSun.y > lowSun.y * 3, 'High elevation sun must sit much higher than golden-hour sun');

  const goldenSky = computeSkyPalette(14, false, false, false);
  const nightSky = computeSkyPalette(45, true, false, false);
  assert.equal(goldenSky.horizon, '#f59e0b');
  assert.equal(nightSky.zenith, '#030712');
});

test('Render Studio: HighBayLightingRig budgets GPU PointLights to <= 6 on mega-factory and 0 on software GL', () => {
  const gpuRig = buildHighBayLightingRig(247, 151, 11, DEFAULT_RENDER_SETTINGS, false);
  assert.ok(gpuRig.pointLights.length > 0 && gpuRig.pointLights.length <= 6, `Expected 1..6 GPU lights, got ${gpuRig.pointLights.length}`);
  assert.ok(gpuRig.beamMeshes.length > 0, 'Expected volumetric beam meshes when GPU enabled');

  const swRig = buildHighBayLightingRig(247, 151, 11, DEFAULT_RENDER_SETTINGS, true);
  assert.equal(swRig.pointLights.length, 0, 'Software GL must allocate 0 PointLights for peak headless FPS');
  assert.equal(swRig.beamMeshes.length, 0, 'Software GL must skip volumetric cones');
});

test('Cinema Recorder: resolvePhotoDimensions produces even GPU-safe dimensions for HD, 2K, 4K & aspect ratios', () => {
  const d4k = resolvePhotoDimensions('uhd_4k', '16:9', 1200, 800, 4096);
  assert.deepEqual(d4k, { width: 3840, height: 2160 });

  const d21 = resolvePhotoDimensions('qhd_2k', '21:9', 1200, 800, 4096);
  assert.equal(d21.width % 2, 0);
  assert.equal(d21.height % 2, 0);
  assert.ok(Math.abs(d21.width / d21.height - 21 / 9) < 0.02);

  const clamped = resolvePhotoDimensions('uhd_4k', '1:1', 1200, 800, 2048);
  assert.ok(clamped.width <= 2048 && clamped.height <= 2048);
  assert.equal(clamped.width, clamped.height);
});

test('Cinema Director: all 4 automated camera tracks generate smooth, bounded poses on sample & mega-factory', () => {
  const sample = createDesertAirCoolerProject();
  const mega = createMegaFactoryReferenceProject();
  const shots = ['orbit_drone', 'line_dolly', 'interior_walkthrough', 'hero_reveal'] as const;

  for (const proj of [sample, mega]) {
    for (const shot of shots) {
      const p0 = evaluateDirectorCameraPose(shot, 0, proj.factory, proj.layoutObjects);
      const pMid = evaluateDirectorCameraPose(shot, 0.5, proj.factory, proj.layoutObjects);
      const p1 = evaluateDirectorCameraPose(shot, 1, proj.factory, proj.layoutObjects);

      for (const p of [p0, pMid, p1]) {
        assert.ok(
          Number.isFinite(p.position.x) && Number.isFinite(p.position.y) && Number.isFinite(p.position.z),
          `${shot} produced non-finite position`
        );
        assert.ok(p.position.y > 0.5, `${shot} camera went underground: y=${p.position.y}`);
      }
      const travel = Math.hypot(pMid.position.x - p0.position.x, pMid.position.z - p0.position.z);
      assert.ok(travel > 1.0, `${shot} on ${proj.name} must visibly move camera (travel=${travel})`);

      if (shot === 'interior_walkthrough') {
        assert.ok(
          pMid.position.x > 0 &&
            pMid.position.x < proj.factory.lengthM &&
            pMid.position.z > 0 &&
            pMid.position.z < proj.factory.widthM,
          `Interior walkthrough must stay inside factory walls`
        );
      }
    }
  }

  const metaEn = buildProjectOverlayMeta(sample, false);
  assert.ok(metaEn.hallText.includes('30m × 20m'));
  const mime = pickBestVideoMimeType();
  assert.ok(mime.ext === 'mp4' || mime.ext === 'webm');
});
