import * as THREE from 'three';
import {
  EquipmentCategory,
  FactoryEnvironmentTheme,
  FactoryStructure,
  LayoutObject,
  ProductDefinition,
  VisualVariant,
  WallOpening,
} from '../types/project';
import { getResolvedWallOpenings, getSiteCompoundBounds } from './walkCollision';

// Shared geometry helpers with bottom-center pivot (y = 0 at floor)

function createBoxPart(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  px: number,
  py: number,
  pz: number,
  castShadow = true
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(Math.max(0.02, w), Math.max(0.02, h), Math.max(0.02, d));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(px, py, pz);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

function createCylinderPart(
  rt: number,
  rb: number,
  h: number,
  mat: THREE.Material,
  px: number,
  py: number,
  pz: number,
  rx = 0,
  rz = 0,
  segs = 14
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(rt, rb, h, segs);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(px, py, pz);
  mesh.rotation.set(rx, 0, rz);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildEquipmentGroup(
  obj: LayoutObject,
  variant: VisualVariant
): { group: THREE.Group; statusBeacon?: THREE.Mesh; rollerMeshes?: THREE.Mesh[] } {
  const group = new THREE.Group();
  const { length: L, width: W, height: H } = obj.geometry.dimensions;
  const baseColor = new THREE.Color(obj.rendering.color || '#334155');
  const isEng = variant === 'engineering';

  const frameMat = new THREE.MeshPhysicalMaterial({
    color: isEng ? 0x94a3b8 : baseColor,
    roughness: isEng ? 0.58 : 0.34,
    metalness: isEng ? 0.18 : 0.62,
    clearcoat: isEng ? 0.0 : 0.38,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.15,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: isEng ? 0x475569 : 0x1e293b,
    roughness: 0.32,
    metalness: 0.84,
    envMapIntensity: 1.2,
  });
  const stainlessMat = new THREE.MeshPhysicalMaterial({
    color: isEng ? 0xcbd5e1 : 0xe2e8f0,
    roughness: 0.2,
    metalness: 0.88,
    clearcoat: 0.22,
    clearcoatRoughness: 0.18,
    envMapIntensity: 1.35,
  });
  const accentMat = new THREE.MeshPhysicalMaterial({
    color: 0xdc2626,
    roughness: 0.32,
    metalness: 0.28,
    clearcoat: 0.45,
    clearcoatRoughness: 0.2,
  });
  const safetyYellowMat = new THREE.MeshPhysicalMaterial({
    color: 0xf59e0b,
    roughness: 0.38,
    metalness: 0.22,
    clearcoat: 0.3,
    clearcoatRoughness: 0.28,
  });
  const deckMat = new THREE.MeshStandardMaterial({
    color: isEng ? 0xe2e8f0 : 0x64748b,
    roughness: 0.68,
    metalness: 0.18,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x7dd3fc,
    roughness: 0.08,
    metalness: 0.05,
    clearcoat: 0.85,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: 0.34,
    envMapIntensity: 1.4,
  });

  const beaconGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.18, 12);
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    emissive: 0x000000,
    emissiveIntensity: 0.7,
    roughness: 0.25,
    metalness: 0.1,
  });
  let statusBeacon: THREE.Mesh | undefined;
  const rollerMeshes: THREE.Mesh[] = [];

  const cat: EquipmentCategory = obj.category;

  // ─── 0. Photo-to-3D / Custom Parametric Machine Model ───────────────────
  if (obj.customModel && Array.isArray(obj.customModel.parts) && obj.customModel.parts.length > 0) {
    for (const part of obj.customModel.parts) {
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(part.color || obj.customModel.primaryColor || '#334155'),
        roughness: part.roughness ?? 0.38,
        metalness: part.metalness ?? 0.58,
      });
      const pw = Math.max(0.03, part.w * L);
      const ph = Math.max(0.03, part.h * H);
      const pd = Math.max(0.03, part.d * W);
      const px = part.x * L;
      const py = part.y * H;
      const pz = part.z * W;
      let mesh: THREE.Mesh;
      if (part.shape === 'cylinder') {
        const r = Math.min(pw, pd) * 0.5;
        mesh = createCylinderPart(r, r, ph, mat, px, py, pz, part.rx || 0, part.rz || 0, 18);
      } else if (part.shape === 'cone') {
        const r = Math.min(pw, pd) * 0.5;
        const geo = new THREE.ConeGeometry(r, ph, 16);
        mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(px, py, pz);
        mesh.rotation.set(part.rx || 0, 0, part.rz || 0);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      } else if (part.shape === 'sphere') {
        const r = Math.min(pw, ph, pd) * 0.5;
        const geo = new THREE.SphereGeometry(r, 16, 12);
        mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(px, py, pz);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      } else {
        mesh = createBoxPart(pw, ph, pd, mat, px, py, pz);
        if (part.rx || part.rz) mesh.rotation.set(part.rx || 0, 0, part.rz || 0);
      }
      group.add(mesh);
    }

    // Apply user's uploaded machine photo onto a crisp front & rear display plate so their real machine is visibly recognizable in 3D!
    if (obj.customModel.referencePhotoDataUrl && typeof Image !== 'undefined') {
      const loader = new THREE.TextureLoader();
      const tex = loader.load(obj.customModel.referencePhotoDataUrl);
      tex.colorSpace = THREE.SRGBColorSpace;
      const photoMat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.35,
        metalness: 0.12,
      });
      const plateW = Math.max(0.45, L * 0.62);
      const plateH = Math.max(0.45, H * 0.52);
      const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(plateW, plateH), photoMat);
      frontPlate.position.set(0, H * 0.52, W * 0.48 + 0.015);
      group.add(frontPlate);
      const backPlate = new THREE.Mesh(new THREE.PlaneGeometry(plateW, plateH), photoMat);
      backPlate.position.set(0, H * 0.52, -(W * 0.48 + 0.015));
      backPlate.rotation.y = Math.PI;
      group.add(backPlate);
    }

    // Industrial status beacon tower on top
    group.add(createCylinderPart(0.025, 0.025, 0.25, darkSteelMat, L * 0.34, H + 0.12, -W * 0.3));
    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(L * 0.34, H + 0.32, -W * 0.3);
    group.add(statusBeacon);
    return { group, statusBeacon, rollerMeshes };
  }

  // ─── 1. Conveyors (Belt, Roller, Heavy Pallet, Incline) ─────────────────
  if (
    cat === 'conveyor_belt' ||
    cat === 'roller_conveyor' ||
    cat === 'pallet_conveyor' ||
    cat === 'incline_conveyor'
  ) {
    const legH = Math.max(0.18, H - 0.14);
    const frameH = cat === 'pallet_conveyor' ? 0.16 : 0.12;
    const beltMat = new THREE.MeshStandardMaterial({
      color: isEng ? 0x334155 : 0x18181b,
      roughness: 0.85,
      metalness: 0.05,
    });

    if (cat === 'incline_conveyor') {
      const lowY = 0.42;
      const highY = Math.max(0.9, H);
      const midY = (lowY + highY) / 2;
      const rise = highY - lowY;
      const slopeLen = Math.hypot(L, rise);
      const tilt = Math.atan2(rise, L);

      const bedGroup = new THREE.Group();
      bedGroup.position.set(0, midY, 0);
      bedGroup.rotation.z = tilt;
      bedGroup.add(createBoxPart(slopeLen, frameH, 0.06, frameMat, 0, -0.02, -W / 2 + 0.03));
      bedGroup.add(createBoxPart(slopeLen, frameH, 0.06, frameMat, 0, -0.02, W / 2 - 0.03));
      bedGroup.add(createBoxPart(slopeLen - 0.06, 0.04, W - 0.12, beltMat, 0, 0.02, 0));
      const cleatCount = Math.max(5, Math.floor(slopeLen / 0.45));
      for (let i = 0; i < cleatCount; i++) {
        const cx = -slopeLen / 2 + 0.2 + (i / Math.max(1, cleatCount - 1)) * (slopeLen - 0.4);
        bedGroup.add(createBoxPart(0.03, 0.045, W - 0.16, safetyYellowMat, cx, 0.055, 0));
      }
      group.add(bedGroup);

      // End & middle support leg pairs reaching floor y=0
      for (const frac of [-0.42, 0, 0.42]) {
        const lx = L * frac;
        const topY = midY + Math.tan(tilt) * lx - 0.04;
        const lh = Math.max(0.25, topY);
        group.add(createBoxPart(0.06, lh, 0.06, darkSteelMat, lx, lh / 2, -W / 2 + 0.06));
        group.add(createBoxPart(0.06, lh, 0.06, darkSteelMat, lx, lh / 2, W / 2 - 0.06));
        group.add(createBoxPart(0.04, 0.04, W - 0.1, darkSteelMat, lx, 0.2, 0));
      }
      statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
      statusBeacon.position.set(L / 2 - 0.2, highY + 0.12, W / 2 - 0.06);
      group.add(statusBeacon);
    } else {
      // Flat Belt, Roller, or Heavy Pallet Roller Conveyor
      group.add(createBoxPart(L, frameH, 0.07, frameMat, 0, H - frameH / 2, -W / 2 + 0.035));
      group.add(createBoxPart(L, frameH, 0.07, frameMat, 0, H - frameH / 2, W / 2 - 0.035));

      if (cat === 'conveyor_belt') {
        group.add(createBoxPart(L - 0.08, 0.04, W - 0.14, beltMat, 0, H - 0.02, 0));
        group.add(createCylinderPart(0.06, 0.06, W - 0.06, darkSteelMat, -L / 2 + 0.05, H - 0.06, 0, Math.PI / 2));
        group.add(createCylinderPart(0.06, 0.06, W - 0.06, darkSteelMat, L / 2 - 0.05, H - 0.06, 0, Math.PI / 2));
      } else {
        const pitchTarget = cat === 'pallet_conveyor' ? 0.34 : 0.24;
        const rRadius = cat === 'pallet_conveyor' ? 0.048 : 0.032;
        const rollerMat = cat === 'pallet_conveyor' ? stainlessMat : deckMat;
        const rollerCount = Math.max(4, Math.min(48, Math.floor(L / pitchTarget)));
        const pitch = (L - 0.18) / rollerCount;
        for (let i = 0; i < rollerCount; i++) {
          const rx = -L / 2 + 0.09 + (i + 0.5) * pitch;
          const roller = createCylinderPart(rRadius, rRadius, W - 0.15, rollerMat, rx, H - rRadius, 0, Math.PI / 2, 0, 12);
          group.add(roller);
          rollerMeshes.push(roller);
        }
        if (cat === 'pallet_conveyor') {
          // Chain guard strip along front rail
          group.add(createBoxPart(L - 0.1, 0.09, 0.05, safetyYellowMat, 0, H - frameH / 2, W / 2 + 0.025));
        }
      }

      group.add(createBoxPart(0.32, 0.22, 0.24, accentMat, L / 2 - 0.35, Math.max(0.18, H - 0.18), W / 2 + 0.11));

      const legPairs = Math.max(2, Math.min(12, Math.ceil(L / 2.4) + 1));
      for (let i = 0; i < legPairs; i++) {
        const lx = -L / 2 + 0.22 + (i / (legPairs - 1)) * (L - 0.44);
        group.add(createBoxPart(0.07, legH, 0.07, darkSteelMat, lx, legH / 2, -W / 2 + 0.06));
        group.add(createBoxPart(0.07, legH, 0.07, darkSteelMat, lx, legH / 2, W / 2 - 0.06));
        group.add(createBoxPart(0.045, 0.045, W - 0.1, darkSteelMat, lx, Math.min(0.22, legH * 0.45), 0));
      }

      statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
      statusBeacon.position.set(L / 2 - 0.25, H + 0.14, W / 2 - 0.08);
      group.add(statusBeacon);
    }

  // ─── 2. Wooden Pallets (Euro 1.2x0.8, Std 1.2x1.0, Heavy 1.2x1.2) ───────
  } else if (
    cat === 'pallet_wood_euro' ||
    cat === 'pallet_wood_std' ||
    cat === 'pallet_wood_heavy'
  ) {
    const woodMain = new THREE.MeshStandardMaterial({
      color: isEng ? 0xd6b48a : new THREE.Color(obj.rendering.color || '#B45309'),
      roughness: 0.88,
      metalness: 0.02,
    });
    const woodDark = new THREE.MeshStandardMaterial({
      color: 0x78350f,
      roughness: 0.92,
      metalness: 0.02,
    });
    const botH = H * 0.18;
    const blockH = H * 0.48;
    const stringerH = H * 0.15;
    const slatH = H * 0.19;

    // 3 bottom runner boards along length
    for (const bz of [-W * 0.42, 0, W * 0.42]) {
      group.add(createBoxPart(L, botH, W * 0.13, woodDark, 0, botH / 2, bz));
    }
    // 9 spacer blocks (3 x 3 grid)
    const bxCoords = [-L * 0.41, 0, L * 0.41];
    const bzCoords = [-W * 0.42, 0, W * 0.42];
    for (const bx of bxCoords) {
      for (const bz of bzCoords) {
        group.add(createBoxPart(L * 0.14, blockH, W * 0.13, woodDark, bx, botH + blockH / 2, bz));
      }
    }
    // 3 transverse stringer boards along width
    const stringerY = botH + blockH + stringerH / 2;
    for (const bx of bxCoords) {
      group.add(createBoxPart(L * 0.13, stringerH, W, woodMain, bx, stringerY, 0));
    }
    // Top slatted deck boards along length
    const slatCount = cat === 'pallet_wood_heavy' ? 7 : cat === 'pallet_wood_std' ? 6 : 5;
    const slatY = botH + blockH + stringerH + slatH / 2;
    for (let i = 0; i < slatCount; i++) {
      const sz = -W * 0.42 + (i / (slatCount - 1)) * (W * 0.84);
      group.add(createBoxPart(L, slatH, (W / slatCount) * 0.68, woodMain, 0, slatY, sz));
    }

  // ─── 3. Plastic HDPE Pallets (Euro, Heavy Rackable, Compact) ─────────────
  } else if (
    cat === 'pallet_plastic_euro' ||
    cat === 'pallet_plastic_heavy' ||
    cat === 'pallet_plastic_compact'
  ) {
    const hdpeMat = new THREE.MeshStandardMaterial({
      color: isEng ? 0x60a5fa : new THREE.Color(obj.rendering.color || '#1D4ED8'),
      roughness: 0.36,
      metalness: 0.08,
    });
    const hdpeTrimMat = new THREE.MeshStandardMaterial({
      color: 0x1e3a8a,
      roughness: 0.42,
      metalness: 0.1,
    });
    const runnerH = H * 0.18;
    const legH = H * 0.5;
    const deckH = H * 0.32;

    // Molded perimeter bottom skids
    for (const bz of [-W * 0.42, 0, W * 0.42]) {
      group.add(createBoxPart(L, runnerH, W * 0.14, hdpeTrimMat, 0, runnerH / 2, bz));
    }
    // 9 ribbed hollow columns
    for (const bx of [-L * 0.41, 0, L * 0.41]) {
      for (const bz of [-W * 0.42, 0, W * 0.42]) {
        group.add(createBoxPart(L * 0.14, legH, W * 0.14, hdpeTrimMat, bx, runnerH + legH / 2, bz));
      }
    }
    // Molded perimeter top rim + internal grid ribs
    const topY = runnerH + legH + deckH / 2;
    group.add(createBoxPart(L, deckH, 0.07, hdpeMat, 0, topY, -W / 2 + 0.035));
    group.add(createBoxPart(L, deckH, 0.07, hdpeMat, 0, topY, W / 2 - 0.035));
    group.add(createBoxPart(0.07, deckH, W, hdpeMat, -L / 2 + 0.035, topY, 0));
    group.add(createBoxPart(0.07, deckH, W, hdpeMat, L / 2 - 0.035, topY, 0));
    const ribsX = cat === 'pallet_plastic_compact' ? 4 : 6;
    for (let i = 1; i < ribsX; i++) {
      const rx = -L / 2 + (i / ribsX) * L;
      group.add(createBoxPart(0.045, deckH * 0.85, W - 0.08, hdpeMat, rx, topY, 0));
    }
    for (let j = 1; j < 4; j++) {
      const rz = -W / 2 + (j / 4) * W;
      group.add(createBoxPart(L - 0.08, deckH * 0.85, 0.045, hdpeMat, 0, topY, rz));
    }
    if (cat === 'pallet_plastic_heavy') {
      // Visible galvanized steel reinforcement channel
      group.add(createBoxPart(L * 0.92, 0.025, 0.05, stainlessMat, 0, runnerH + legH * 0.9, 0));
    }

  // ─── 4. Stretch Wrappers (Turntable & Overhead Rotary Arm) ───────────────
  } else if (cat === 'stretch_wrapper_turntable') {
    const filmMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.15,
      metalness: 0.1,
      transparent: true,
      opacity: 0.55,
    });
    // Heavy floor base plate + ramp apron
    group.add(createBoxPart(L * 0.92, 0.06, W * 0.92, darkSteelMat, 0, 0.03, 0));
    // Rotating circular turntable platter
    const platterR = Math.min(L * 0.34, W * 0.44);
    group.add(createCylinderPart(platterR, platterR + 0.02, 0.09, frameMat, -L * 0.12, 0.095, 0, 0, 0, 28));
    group.add(createCylinderPart(platterR * 0.92, platterR * 0.92, 0.015, safetyYellowMat, -L * 0.12, 0.145, 0, 0, 0, 28));
    // Vertical pre-stretch mast column
    const mastX = L * 0.34;
    group.add(createBoxPart(0.32, H - 0.08, 0.36, frameMat, mastX, H / 2, 0));
    group.add(createBoxPart(0.36, 0.08, 0.4, accentMat, mastX, H - 0.04, 0));
    // Film roll carriage & LLDPE translucent film spool
    group.add(createBoxPart(0.28, 0.68, 0.44, darkSteelMat, mastX - 0.24, H * 0.46, 0));
    group.add(createCylinderPart(0.11, 0.11, 0.52, filmMat, mastX - 0.32, H * 0.46, 0.12));
    // Control HMI panel on mast side
    const screenMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x0284c7, emissiveIntensity: 0.4 });
    group.add(createBoxPart(0.14, 0.38, 0.28, screenMat, mastX, H * 0.58, W * 0.24));

    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(mastX, H + 0.1, 0);
    group.add(statusBeacon);
  } else if (cat === 'stretch_wrapper_arm') {
    const filmMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.15,
      metalness: 0.1,
      transparent: true,
      opacity: 0.55,
    });
    // 4-post gantry tower
    const postX = L * 0.44;
    const postZ = W * 0.44;
    for (const px of [-postX, postX]) {
      for (const pz of [-postZ, postZ]) {
        group.add(createBoxPart(0.14, H - 0.12, 0.14, frameMat, px, (H - 0.12) / 2, pz));
      }
    }
    // Top gantry frame beams
    group.add(createBoxPart(L * 0.96, 0.16, 0.18, safetyYellowMat, 0, H - 0.08, -postZ));
    group.add(createBoxPart(L * 0.96, 0.16, 0.18, safetyYellowMat, 0, H - 0.08, postZ));
    group.add(createBoxPart(0.22, 0.18, W * 0.96, darkSteelMat, 0, H - 0.08, 0));
    // Central rotary swivel + L-shaped sweeping arm + hanging film carriage
    group.add(createCylinderPart(0.24, 0.24, 0.22, accentMat, 0, H - 0.22, 0, 0, 0, 18));
    group.add(createBoxPart(L * 0.56, 0.1, 0.12, frameMat, L * 0.14, H - 0.34, 0));
    group.add(createBoxPart(0.14, H * 0.56, 0.14, darkSteelMat, L * 0.36, H * 0.58, 0));
    group.add(createCylinderPart(0.11, 0.11, 0.52, filmMat, L * 0.36, H * 0.44, 0.12));
    // Floor roller conveyor bed under rotary arm
    group.add(createBoxPart(L * 0.88, 0.34, W * 0.52, darkSteelMat, 0, 0.17, 0));

    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(postX, H + 0.1, postZ);
    group.add(statusBeacon);

  // ─── 5. Shrink Tunnel, Carton Sealer, Strapping Arch, Palletizer Robot ──
  } else if (cat === 'shrink_tunnel') {
    group.add(createBoxPart(L, 0.42, W * 0.82, darkSteelMat, 0, 0.48, 0));
    group.add(createBoxPart(0.12, 0.42, W * 0.78, darkSteelMat, -L * 0.42, 0.21, 0));
    group.add(createBoxPart(0.12, 0.42, W * 0.78, darkSteelMat, L * 0.42, 0.21, 0));
    // Thermal oven chamber housing
    group.add(createBoxPart(L * 0.62, H * 0.52, W * 0.92, stainlessMat, 0, 0.68 + H * 0.26, 0));
    // Top heater blower stack
    group.add(createCylinderPart(0.22, 0.26, 0.32, accentMat, 0, 0.68 + H * 0.52 + 0.16, 0));
    // Heat curtains at entry & exit
    group.add(createBoxPart(0.03, H * 0.34, W * 0.62, safetyYellowMat, -L * 0.31, 0.86, 0));
    group.add(createBoxPart(0.03, H * 0.34, W * 0.62, safetyYellowMat, L * 0.31, 0.86, 0));
    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(L * 0.28, H, W * 0.42);
    group.add(statusBeacon);
  } else if (cat === 'carton_sealer') {
    group.add(createBoxPart(L, 0.14, W * 0.78, darkSteelMat, 0, 0.68, 0));
    for (const lx of [-L * 0.4, L * 0.4]) {
      group.add(createBoxPart(0.08, 0.66, 0.08, darkSteelMat, lx, 0.33, -W * 0.35));
      group.add(createBoxPart(0.08, 0.66, 0.08, darkSteelMat, lx, 0.33, W * 0.35));
    }
    // Side drive belts
    group.add(createBoxPart(L * 0.65, 0.2, 0.1, safetyYellowMat, 0, 0.84, -W * 0.26));
    group.add(createBoxPart(L * 0.65, 0.2, 0.1, safetyYellowMat, 0, 0.84, W * 0.26));
    // Twin mast & top tape dispenser head
    group.add(createBoxPart(0.1, H - 0.65, 0.09, frameMat, 0, 0.65 + (H - 0.65) / 2, -W * 0.42));
    group.add(createBoxPart(0.1, H - 0.65, 0.09, frameMat, 0, 0.65 + (H - 0.65) / 2, W * 0.42));
    group.add(createBoxPart(0.32, 0.16, W * 0.9, accentMat, 0, H - 0.12, 0));
    const tapeMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.5 });
    group.add(createCylinderPart(0.13, 0.13, 0.08, tapeMat, 0, H + 0.04, 0, Math.PI / 2));
    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(0, H + 0.14, W * 0.42);
    group.add(statusBeacon);
  } else if (cat === 'strapping_machine') {
    group.add(createBoxPart(L * 0.86, 0.72, W * 0.74, frameMat, 0, 0.36, 0));
    // Strapping arch frame
    group.add(createBoxPart(0.12, H - 0.72, 0.1, safetyYellowMat, 0, 0.72 + (H - 0.72) / 2, -W * 0.42));
    group.add(createBoxPart(0.12, H - 0.72, 0.1, safetyYellowMat, 0, 0.72 + (H - 0.72) / 2, W * 0.42));
    group.add(createBoxPart(0.14, 0.12, W * 0.92, safetyYellowMat, 0, H - 0.06, 0));
    // Strap coil reel on side
    group.add(createCylinderPart(0.24, 0.24, 0.14, accentMat, -L * 0.45, 0.4, W * 0.34, Math.PI / 2));
    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(0, H + 0.1, W * 0.42);
    group.add(statusBeacon);
  } else if (cat === 'palletizer_robot') {
    const robotMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.35, metalness: 0.45 });
    // Bolted steel floor plinth
    group.add(createCylinderPart(0.55, 0.62, 0.26, darkSteelMat, -L * 0.15, 0.13, 0, 0, 0, 20));
    // Rotating turret
    group.add(createCylinderPart(0.36, 0.42, 0.55, robotMat, -L * 0.15, 0.54, 0, 0, 0, 18));
    // Lower arm (angled up/back)
    const lowerArm = createBoxPart(0.24, H * 0.48, 0.24, robotMat, -L * 0.22, H * 0.48, 0);
    lowerArm.rotation.z = 0.24;
    group.add(lowerArm);
    // Upper boom reaching toward pallet station
    const boom = createBoxPart(L * 0.52, 0.2, 0.2, robotMat, L * 0.05, H * 0.76, 0);
    boom.rotation.z = -0.15;
    group.add(boom);
    // Wrist & vacuum/fork gripper head
    group.add(createCylinderPart(0.09, 0.09, 0.4, darkSteelMat, L * 0.28, H * 0.58, 0));
    group.add(createBoxPart(0.68, 0.08, 0.56, darkSteelMat, L * 0.28, H * 0.4, 0));
    // Safety perimeter corner posts
    for (const pz of [-W * 0.46, W * 0.46]) {
      group.add(createBoxPart(0.08, 1.4, 0.08, safetyYellowMat, -L * 0.46, 0.7, pz));
      group.add(createBoxPart(0.08, 1.4, 0.08, safetyYellowMat, L * 0.46, 0.7, pz));
    }
    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(L * 0.46, 1.49, W * 0.46);
    group.add(statusBeacon);

  // ─── 6. Assembly Table & Workstation ────────────────────────────────────
  } else if (cat === 'assembly_table' || cat === 'workstation') {
    const topH = 0.06;
    const tableY = Math.min(H, 0.92);
    const legH = tableY - topH;

    group.add(createBoxPart(L, topH, W, deckMat, 0, tableY - topH / 2, 0));
    group.add(createBoxPart(L - 0.14, 0.03, W - 0.14, frameMat, 0, 0.22, 0));
    for (const lx of [-L / 2 + 0.06, L / 2 - 0.06]) {
      for (const lz of [-W / 2 + 0.06, W / 2 - 0.06]) {
        group.add(createBoxPart(0.06, legH, 0.06, darkSteelMat, lx, legH / 2, lz));
      }
    }
    const gantryH = 0.72;
    group.add(createBoxPart(0.05, gantryH, 0.05, darkSteelMat, -L / 2 + 0.08, tableY + gantryH / 2, -W / 2 + 0.08));
    group.add(createBoxPart(0.05, gantryH, 0.05, darkSteelMat, L / 2 - 0.08, tableY + gantryH / 2, -W / 2 + 0.08));
    group.add(createBoxPart(L - 0.1, 0.08, 0.14, frameMat, 0, tableY + gantryH, -W / 2 + 0.08));
    group.add(createBoxPart(L * 0.45, 0.08, 0.18, accentMat, 0, tableY + 0.28, -W / 2 + 0.14));

    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(L / 2 - 0.1, tableY + gantryH + 0.13, -W / 2 + 0.08);
    group.add(statusBeacon);

  // ─── 7. Heavy Storage Rack ──────────────────────────────────────────────
  } else if (cat === 'storage_rack') {
    const postMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.45, metalness: 0.6 });
    const beamMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.4, metalness: 0.4 });
    const palletMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.85, metalness: 0.05 });

    for (const lx of [-L / 2 + 0.05, 0, L / 2 - 0.05]) {
      for (const lz of [-W / 2 + 0.05, W / 2 - 0.05]) {
        group.add(createBoxPart(0.08, H, 0.08, postMat, lx, H / 2, lz));
      }
    }
    const levels = 3;
    for (let lv = 0; lv < levels; lv++) {
      const ly = 0.25 + lv * ((H - 0.6) / levels);
      group.add(createBoxPart(L, 0.07, 0.05, beamMat, 0, ly, -W / 2 + 0.05));
      group.add(createBoxPart(L, 0.07, 0.05, beamMat, 0, ly, W / 2 - 0.05));
      group.add(createBoxPart(L * 0.42, 0.1, W - 0.16, palletMat, -L * 0.24, ly + 0.08, 0));
      group.add(createBoxPart(L * 0.42, 0.1, W - 0.16, palletMat, L * 0.24, ly + 0.08, 0));
      group.add(createBoxPart(L * 0.36, 0.55, W * 0.72, deckMat, -L * 0.24, ly + 0.4, 0));
      group.add(createBoxPart(L * 0.36, 0.48, W * 0.72, deckMat, L * 0.24, ly + 0.36, 0));
    }

  // ─── 8. Vehicles (Forklift, Electric Pallet Jack, Autonomous AGV) ──────
  } else if (cat === 'forklift') {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.38, metalness: 0.35 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9, metalness: 0.05 });

    group.add(createBoxPart(L * 0.58, H * 0.36, W * 0.88, bodyMat, -L * 0.15, 0.22 + H * 0.18, 0));
    group.add(createBoxPart(0.1, H * 0.95, 0.1, darkSteelMat, L * 0.2, H * 0.48, -W * 0.28));
    group.add(createBoxPart(0.1, H * 0.95, 0.1, darkSteelMat, L * 0.2, H * 0.48, W * 0.28));
    group.add(createBoxPart(L * 0.44, 0.05, 0.12, darkSteelMat, L * 0.42, 0.14, -W * 0.22));
    group.add(createBoxPart(L * 0.44, 0.05, 0.12, darkSteelMat, L * 0.42, 0.14, W * 0.22));
    group.add(createBoxPart(L * 0.45, 0.06, W * 0.78, darkSteelMat, -L * 0.12, H * 0.92, 0));
    group.add(createCylinderPart(0.24, 0.24, 0.16, tireMat, L * 0.06, 0.24, -W * 0.42, Math.PI / 2));
    group.add(createCylinderPart(0.24, 0.24, 0.16, tireMat, L * 0.06, 0.24, W * 0.42, Math.PI / 2));
    group.add(createCylinderPart(0.2, 0.2, 0.14, tireMat, -L * 0.34, 0.2, -W * 0.4, Math.PI / 2));
    group.add(createCylinderPart(0.2, 0.2, 0.14, tireMat, -L * 0.34, 0.2, W * 0.4, Math.PI / 2));
  } else if (cat === 'pallet_jack') {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.4, metalness: 0.3 });
    group.add(createBoxPart(L * 0.34, 0.52, W * 0.9, bodyMat, -L * 0.32, 0.32, 0));
    group.add(createBoxPart(L * 0.68, 0.08, W * 0.22, darkSteelMat, L * 0.14, 0.1, -W * 0.28));
    group.add(createBoxPart(L * 0.68, 0.08, W * 0.22, darkSteelMat, L * 0.14, 0.1, W * 0.28));
    const tiller = createCylinderPart(0.03, 0.03, H * 0.7, darkSteelMat, -L * 0.38, H * 0.68, 0, 0, 0.35);
    group.add(tiller);
    group.add(createBoxPart(0.06, 0.08, 0.28, darkSteelMat, -L * 0.48, H * 0.95, 0));
  } else if (cat === 'agv_cart') {
    const agvMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.35, metalness: 0.35 });
    const lidarMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0x0284c7, emissiveIntensity: 0.35 });
    group.add(createBoxPart(L, H * 0.68, W, darkSteelMat, 0, H * 0.38, 0));
    group.add(createBoxPart(L * 0.94, H * 0.28, W * 0.94, agvMat, 0, H * 0.72, 0));
    group.add(createCylinderPart(W * 0.34, W * 0.34, 0.08, stainlessMat, 0, H * 0.94, 0, 0, 0, 20));
    group.add(createBoxPart(0.14, 0.09, 0.14, lidarMat, L * 0.45, H * 0.28, 0));

  // ─── 9. Buffer ──────────────────────────────────────────────────────────
  } else if (cat === 'buffer') {
    group.add(createBoxPart(L, 0.08, W, darkSteelMat, 0, 0.04, 0));
    group.add(createBoxPart(L - 0.1, H - 0.12, W - 0.1, deckMat, 0, (H - 0.04) / 2, 0));
    group.add(createBoxPart(L, 0.06, 0.06, accentMat, 0, H, -W / 2 + 0.04));
    group.add(createBoxPart(L, 0.06, 0.06, accentMat, 0, H, W / 2 - 0.04));

  // ─── 10. Detailed Hero Industrial Machines & Default Fallback ───────────
  } else if (cat === 'injection_molding') {
    const hopperMat = stainlessMat;
    const clampMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.32, metalness: 0.85 });
    const moldMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.78 });
    const heaterBandMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.35, metalness: 0.65 });
    const hmiMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x0284c7, emissiveIntensity: 0.55 });

    // Heavy cast-steel machine bed base
    group.add(createBoxPart(L, H * 0.24, W * 0.92, darkSteelMat, 0, H * 0.12, 0));
    // Left side: hydraulic clamping unit & fixed/moving platens
    group.add(createBoxPart(L * 0.48, H * 0.56, W * 0.86, frameMat, -L * 0.22, H * 0.24 + H * 0.28, 0));
    // Transparent polycarbonate safety gate on clamping bay showing internal mold & 4 chrome tie-bars
    group.add(createBoxPart(L * 0.26, H * 0.38, 0.04, glassMat, -L * 0.22, H * 0.56, W * 0.44));
    group.add(createBoxPart(L * 0.26, H * 0.38, 0.04, glassMat, -L * 0.22, H * 0.56, -W * 0.44));
    group.add(createBoxPart(L * 0.14, H * 0.32, W * 0.46, moldMat, -L * 0.22, H * 0.54, 0));
    for (const ty of [H * 0.42, H * 0.68]) {
      for (const tz of [-W * 0.26, W * 0.26]) {
        group.add(createCylinderPart(0.035, 0.035, L * 0.42, stainlessMat, -L * 0.22, ty, tz, 0, Math.PI / 2, 10));
      }
    }
    // Right side: heated plasticizing barrel with ceramic heater bands & hydraulic drive cylinder
    group.add(createBoxPart(L * 0.4, H * 0.22, W * 0.62, clampMat, L * 0.24, H * 0.35, 0));
    group.add(createCylinderPart(Math.min(0.18, W * 0.14), Math.min(0.18, W * 0.14), L * 0.42, darkSteelMat, L * 0.2, H * 0.58, 0, 0, Math.PI / 2, 16));
    for (const hx of [L * 0.06, L * 0.16, L * 0.26]) {
      group.add(createCylinderPart(Math.min(0.21, W * 0.16), Math.min(0.21, W * 0.16), L * 0.055, heaterBandMat, hx, H * 0.58, 0, 0, Math.PI / 2, 14));
    }
    // Top stainless conical resin hopper + auto-loader pipe
    group.add(createCylinderPart(Math.min(0.32, W * 0.24), Math.min(0.11, W * 0.09), H * 0.34, hopperMat, L * 0.26, H * 0.86, 0, 0, 0, 16));
    group.add(createCylinderPart(Math.min(0.34, W * 0.26), Math.min(0.34, W * 0.26), 0.08, safetyYellowMat, L * 0.26, H * 1.04, 0, 0, 0, 16));
    // Front HMI control cabinet & touchscreen
    group.add(createBoxPart(L * 0.14, H * 0.58, W * 0.24, stainlessMat, L * 0.02, H * 0.52, W * 0.42));
    group.add(createBoxPart(L * 0.11, H * 0.22, 0.04, hmiMat, L * 0.02, H * 0.66, W * 0.55));
    // Overhead mold-change safety top beam
    group.add(createBoxPart(L * 0.5, 0.08, W * 0.88, accentMat, -L * 0.22, H * 0.84, 0));

    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(L * 0.02, H * 0.88 + 0.12, W * 0.42);
    group.add(statusBeacon);

  } else if (cat === 'painting_equipment') {
    // Epoxy Powder Coating Booth & Thermal Curing Oven Tunnel (فرن الإيبوكسي)
    const ovenWallMat = new THREE.MeshStandardMaterial({ color: isEng ? 0xdbeafe : 0xe2e8f0, roughness: 0.45, metalness: 0.52 });
    const thermalGlowMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 0.75,
      roughness: 0.3,
    });
    const ductMat = stainlessMat;
    // Heavy steel skid base
    group.add(createBoxPart(L, H * 0.12, W, darkSteelMat, 0, H * 0.06, 0));
    // Main insulated thermal oven chamber
    group.add(createBoxPart(L * 0.88, H * 0.78, W * 0.9, ovenWallMat, 0, H * 0.12 + H * 0.39, 0));
    // Structural exterior reinforcement ribs along the oven length
    const ribCount = Math.max(3, Math.min(10, Math.round(L / 2.2)));
    for (let i = 0; i < ribCount; i++) {
      const rx = -L * 0.4 + (i / Math.max(1, ribCount - 1)) * (L * 0.8);
      group.add(createBoxPart(0.12, H * 0.8, W * 0.94, frameMat, rx, H * 0.52, 0));
    }
    // Warm glowing thermal oven entry & exit tunnel portals + overhead hanging monorail track
    group.add(createBoxPart(0.14, H * 0.56, W * 0.52, thermalGlowMat, -L * 0.445, H * 0.44, 0));
    group.add(createBoxPart(0.14, H * 0.56, W * 0.52, thermalGlowMat, L * 0.445, H * 0.44, 0));
    group.add(createBoxPart(L * 1.06, 0.12, 0.16, safetyYellowMat, 0, H * 0.74, 0));
    // Side powder-spray booth panoramic glass inspection window
    group.add(createBoxPart(L * 0.34, H * 0.36, 0.05, glassMat, -L * 0.2, H * 0.54, W * 0.46));
    // Twin stainless thermal exhaust stacks & cyclone filter collector on roof
    const stackCount = L > 10 ? 3 : 2;
    for (let i = 0; i < stackCount; i++) {
      const sx = -L * 0.28 + (i / Math.max(1, stackCount - 1)) * (L * 0.56);
      group.add(createCylinderPart(0.24, 0.28, H * 0.42, ductMat, sx, H * 0.92 + H * 0.21, 0, 0, 0, 16));
      group.add(createCylinderPart(0.36, 0.24, 0.16, accentMat, sx, H * 1.15 + H * 0.18, 0, 0, 0, 16));
    }
    // Side gas burner & temperature control cabinet
    group.add(createBoxPart(L * 0.14, H * 0.55, W * 0.25, accentMat, L * 0.32, H * 0.4, W * 0.52));

    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(L * 0.32, H * 0.96, W * 0.44);
    group.add(statusBeacon);

  } else if (cat === 'hydraulic_press') {
    // Heavy Industrial Hydraulic Press / Press Brake (مكبس / تناية صاج)
    const pressRedMat = new THREE.MeshStandardMaterial({
      color: isEng ? 0x94a3b8 : new THREE.Color(obj.rendering.color || '#B91C1C'),
      roughness: 0.38,
      metalness: 0.55,
    });
    // Heavy base bed & lower bolster die table
    group.add(createBoxPart(L, H * 0.24, W * 0.92, darkSteelMat, 0, H * 0.12, 0));
    group.add(createBoxPart(L * 0.74, H * 0.14, W * 0.68, stainlessMat, 0, H * 0.31, 0));
    // Twin massive side H-frame uprights
    group.add(createBoxPart(L * 0.18, H * 0.74, W * 0.86, pressRedMat, -L * 0.41, H * 0.24 + H * 0.37, 0));
    group.add(createBoxPart(L * 0.18, H * 0.74, W * 0.86, pressRedMat, L * 0.41, H * 0.24 + H * 0.37, 0));
    // Heavy top hydraulic crown head
    group.add(createBoxPart(L * 1.02, H * 0.22, W * 0.94, pressRedMat, 0, H * 0.9, 0));
    // Dual chrome hydraulic ram cylinders + upper moving punch beam
    group.add(createCylinderPart(Math.min(0.2, L * 0.09), Math.min(0.2, L * 0.09), H * 0.32, stainlessMat, -L * 0.18, H * 0.68, 0, 0, 0, 16));
    group.add(createCylinderPart(Math.min(0.2, L * 0.09), Math.min(0.2, L * 0.09), H * 0.32, stainlessMat, L * 0.18, H * 0.68, 0, 0, 0, 16));
    group.add(createBoxPart(L * 0.66, H * 0.14, W * 0.56, darkSteelMat, 0, H * 0.52, 0));
    // Bright yellow optical safety light-curtains flanking the front die opening
    group.add(createBoxPart(0.08, H * 0.46, 0.08, safetyYellowMat, -L * 0.3, H * 0.54, W * 0.48));
    group.add(createBoxPart(0.08, H * 0.46, 0.08, safetyYellowMat, L * 0.3, H * 0.54, W * 0.48));
    // Front two-hand safety palm-button operator pedestal
    group.add(createBoxPart(0.12, H * 0.38, 0.12, darkSteelMat, 0, H * 0.19, W * 0.62));
    group.add(createBoxPart(0.46, 0.12, 0.22, safetyYellowMat, 0, H * 0.4, W * 0.62));

    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(L * 0.42, H * 1.06, W * 0.36);
    group.add(statusBeacon);

  } else if (cat === 'welding_machine') {
    // Industrial Spot Welder / Welding Cell (بنطة لحام / ماكينة لحام)
    const copperMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.25, metalness: 0.88 });
    const weldCurtainMat = new THREE.MeshStandardMaterial({
      color: 0xea580c,
      transparent: true,
      opacity: 0.38,
      roughness: 0.25,
      side: THREE.DoubleSide,
    });
    // Heavy bolted base & main transformer cabinet body
    group.add(createBoxPart(L * 0.86, H * 0.14, W * 0.86, darkSteelMat, 0, H * 0.07, 0));
    group.add(createBoxPart(L * 0.54, H * 0.72, W * 0.72, frameMat, -L * 0.16, H * 0.14 + H * 0.36, 0));
    // Pneumatic welding head cylinder on top-front
    group.add(createCylinderPart(Math.min(0.16, W * 0.12), Math.min(0.16, W * 0.12), H * 0.3, stainlessMat, L * 0.22, H * 0.82, 0, 0, 0, 14));
    // Projecting Copper Upper & Lower Spot-Welding Electrode Arms + Tips (ذراع النحاس الأحمر للبناطة)
    group.add(createBoxPart(L * 0.42, 0.1, 0.12, copperMat, L * 0.16, H * 0.66, 0));
    group.add(createCylinderPart(0.04, 0.025, H * 0.16, copperMat, L * 0.32, H * 0.56, 0, 0, 0, 12));
    group.add(createBoxPart(L * 0.42, 0.12, 0.14, copperMat, L * 0.16, H * 0.42, 0));
    group.add(createCylinderPart(0.025, 0.04, H * 0.1, copperMat, L * 0.32, H * 0.49, 0, 0, 0, 12));
    // Protective orange translucent welding safety screen on side
    group.add(createBoxPart(L * 0.85, H * 0.78, 0.04, weldCurtainMat, 0, H * 0.46, -W * 0.48, false));
    // Foot pedal actuator in front
    group.add(createBoxPart(0.26, 0.08, 0.2, safetyYellowMat, L * 0.36, 0.04, 0));

    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(-L * 0.16, H * 0.94, W * 0.32);
    group.add(statusBeacon);

  } else {
    group.add(createBoxPart(L, H * 0.16, W, darkSteelMat, 0, H * 0.08, 0));
    group.add(createBoxPart(L * 0.82, H * 0.68, W * 0.88, frameMat, -L * 0.05, H * 0.16 + H * 0.34, 0));
    group.add(createBoxPart(L * 0.22, H * 0.62, W * 0.35, deckMat, L * 0.36, H * 0.16 + H * 0.31, W * 0.26));
    group.add(createBoxPart(L * 0.84, 0.08, W * 0.9, accentMat, -L * 0.05, H * 0.86, 0));

    if (cat === 'testing_machine' || cat === 'checkweigher') {
      const screenMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x0284c7, emissiveIntensity: 0.4 });
      group.add(createBoxPart(0.08, 0.42, 0.62, screenMat, L * 0.38, H * 0.72, 0));
    } else if (cat === 'laser_cutter') {
      const laserGlass = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x059669,
        emissiveIntensity: 0.25,
        transparent: true,
        opacity: 0.55,
      });
      group.add(createBoxPart(L * 0.55, H * 0.32, 0.04, laserGlass, -L * 0.05, H * 0.62, W * 0.45));
    } else if (cat === 'cnc_machine') {
      group.add(createBoxPart(L * 0.48, H * 0.36, 0.04, glassMat, -L * 0.08, H * 0.62, W * 0.45));
      group.add(createCylinderPart(0.12, 0.12, H * 0.35, stainlessMat, -L * 0.08, H * 0.62, 0));
    } else if (cat === 'filling_machine') {
      group.add(createCylinderPart(W * 0.34, W * 0.34, H * 0.42, glassMat, -L * 0.08, H * 0.68, 0, 0, 0, 20));
      group.add(createCylinderPart(0.24, 0.12, 0.35, stainlessMat, -L * 0.08, H + 0.08, 0));
    } else if (cat === 'labeling_machine') {
      group.add(createCylinderPart(0.16, 0.16, 0.14, safetyYellowMat, 0, H * 0.84, W * 0.36, Math.PI / 2));
      group.add(createCylinderPart(0.12, 0.12, 0.14, stainlessMat, -0.28, H * 0.84, W * 0.36, Math.PI / 2));
    }

    statusBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    statusBeacon.position.set(L * 0.36, H * 0.88 + 0.1, W * 0.26);
    group.add(statusBeacon);
  }

  return { group, statusBeacon, rollerMeshes };
}

export function buildWorkerGroup(colorHex = '#1D4ED8'): {
  group: THREE.Group;
  vestMesh: THREE.Mesh;
} {
  const group = new THREE.Group();
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85, metalness: 0.05 });
  const vestMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(colorHex), roughness: 0.65, metalness: 0.1 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe2b89b, roughness: 0.75, metalness: 0.02 });
  const hatMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.1 });

  group.add(createCylinderPart(0.075, 0.065, 0.78, pantsMat, -0.1, 0.39, 0));
  group.add(createCylinderPart(0.075, 0.065, 0.78, pantsMat, 0.1, 0.39, 0));
  const vestMesh = createBoxPart(0.38, 0.56, 0.22, vestMat, 0, 1.06, 0);
  group.add(vestMesh);
  group.add(createCylinderPart(0.055, 0.05, 0.52, vestMat, -0.25, 1.04, 0));
  group.add(createCylinderPart(0.055, 0.05, 0.52, vestMat, 0.25, 1.04, 0));
  const headGeo = new THREE.SphereGeometry(0.115, 14, 12);
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.set(0, 1.48, 0);
  head.castShadow = true;
  group.add(head);

  const hatGeo = new THREE.SphereGeometry(0.13, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  const hat = new THREE.Mesh(hatGeo, hatMat);
  hat.position.set(0, 1.5, 0);
  hat.castShadow = true;
  group.add(hat);

  // Directional forward cap brim & front vest chest badge (+X local forward when rotationDeg = 0)
  const capBrimMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.1 });
  group.add(createBoxPart(0.11, 0.025, 0.17, capBrimMat, 0.11, 1.505, 0));
  group.add(createBoxPart(0.03, 0.14, 0.14, hatMat, 0.195, 1.16, 0));

  return { group, vestMesh };
}

export function buildProductGroup(
  product: ProductDefinition,
  overrideShape?: ProductDefinition['modelShape']
): THREE.Group {
  const group = new THREE.Group();
  const baseL = product.dimensions.length;
  const baseW = product.dimensions.width;
  const baseH = product.dimensions.height;
  const shape = overrideShape || product.modelShape;
  const L =
    overrideShape === 'wrapped_pallet' || overrideShape === 'pallet_wood'
      ? Math.max(baseL, 1.05)
      : overrideShape === 'carton_box'
      ? Math.max(baseL, 0.72)
      : baseL;
  const W =
    overrideShape === 'wrapped_pallet' || overrideShape === 'pallet_wood'
      ? Math.max(baseW, 0.85)
      : overrideShape === 'carton_box'
      ? Math.max(baseW, 0.56)
      : baseW;
  const H = overrideShape === 'wrapped_pallet' ? Math.max(baseH, 0.95) : baseH;
  const bodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(product.color || '#E2E8F0'),
    roughness: 0.45,
    metalness: 0.15,
  });
  const grilleMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.7,
    metalness: 0.25,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.35,
    metalness: 0.2,
  });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.88, metalness: 0.02 });
  const hdpeMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.36, metalness: 0.08 });
  const cartonMat = new THREE.MeshStandardMaterial({ color: 0xc28b53, roughness: 0.8, metalness: 0.02 });
  const tapeMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.5, metalness: 0.05 });

  if (shape === 'air_cooler') {
    group.add(createBoxPart(L, H * 0.28, W, grilleMat, 0, H * 0.14, 0));
    group.add(createBoxPart(L * 0.98, H * 0.65, W * 0.98, bodyMat, 0, H * 0.28 + H * 0.325, 0));
    group.add(createBoxPart(L * 0.76, H * 0.42, 0.03, grilleMat, 0, H * 0.62, W * 0.5));
    group.add(createBoxPart(L * 0.96, H * 0.07, W * 0.96, accentMat, 0, H * 0.965, 0));
  } else if (shape === 'cylinder') {
    const r = Math.min(L, W) / 2;
    group.add(createCylinderPart(r, r, H, bodyMat, 0, H / 2, 0, 0, 0, 18));
  } else if (shape === 'drum') {
    const r = Math.min(L, W) / 2;
    const steelDrumMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(product.color || '#0369A1'),
      roughness: 0.32,
      metalness: 0.65,
    });
    group.add(createCylinderPart(r, r, H, steelDrumMat, 0, H / 2, 0, 0, 0, 20));
    group.add(createCylinderPart(r * 1.05, r * 1.05, 0.04, grilleMat, 0, H * 0.33, 0, 0, 0, 20));
    group.add(createCylinderPart(r * 1.05, r * 1.05, 0.04, grilleMat, 0, H * 0.67, 0, 0, 0, 20));
    group.add(createCylinderPart(r * 0.14, r * 0.14, 0.03, accentMat, r * 0.42, H + 0.01, 0));
  } else if (shape === 'carton_box') {
    group.add(createBoxPart(L, H, W, cartonMat, 0, H / 2, 0));
    group.add(createBoxPart(L * 0.98, 0.015, W * 0.16, tapeMat, 0, H + 0.005, 0));
    group.add(createBoxPart(0.16, 0.11, 0.015, new THREE.MeshStandardMaterial({ color: 0xf8fafc }), L * 0.18, H * 0.55, W / 2 + 0.005));
  } else if (shape === 'shrink_pack') {
    const filmMat = new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      roughness: 0.12,
      metalness: 0.1,
      transparent: true,
      opacity: 0.42,
    });
    const r = Math.min(L / 6, W / 4) * 0.85;
    for (let ix = -1; ix <= 1; ix++) {
      for (const iz of [-0.5, 0.5]) {
        group.add(createCylinderPart(r, r, H * 0.92, bodyMat, ix * (L * 0.3), H * 0.46, iz * (W * 0.44), 0, 0, 12));
      }
    }
    group.add(createBoxPart(L, H, W, filmMat, 0, H / 2, 0, false));
  } else if (shape === 'pallet_wood' || shape === 'pallet_plastic' || shape === 'wrapped_pallet' || shape === 'pallet') {
    const pMat = shape === 'pallet_plastic' ? hdpeMat : woodMat;
    const baseH = Math.min(0.15, H * 0.22);
    // Slatted pallet runner base + top deck
    group.add(createBoxPart(L, baseH * 0.45, W * 0.2, pMat, 0, baseH * 0.22, -W * 0.36));
    group.add(createBoxPart(L, baseH * 0.45, W * 0.2, pMat, 0, baseH * 0.22, W * 0.36));
    group.add(createBoxPart(L, baseH * 0.45, W, pMat, 0, baseH * 0.78, 0));

    const loadH = Math.max(0.2, H - baseH);
    const boxMat = shape === 'wrapped_pallet' ? cartonMat : bodyMat;
    // Stacked 2-layer carton load
    group.add(createBoxPart(L * 0.88, loadH * 0.48, W * 0.88, boxMat, 0, baseH + loadH * 0.24, 0));
    group.add(createBoxPart(L * 0.88, loadH * 0.48, W * 0.88, boxMat, 0, baseH + loadH * 0.74, 0));

    if (shape === 'wrapped_pallet') {
      const stretchWrapMat = new THREE.MeshStandardMaterial({
        color: 0xe0f2fe,
        roughness: 0.1,
        metalness: 0.15,
        transparent: true,
        opacity: 0.42,
      });
      group.add(createBoxPart(L * 0.93, loadH * 1.01, W * 0.93, stretchWrapMat, 0, baseH + loadH * 0.5, 0, false));
    } else {
      group.add(createBoxPart(L * 0.9, 0.03, W * 0.1, accentMat, 0, H + 0.01, 0));
    }
  } else if (shape === 'crate') {
    group.add(createBoxPart(L, H, W, woodMat, 0, H / 2, 0));
    group.add(createBoxPart(L * 1.02, 0.06, W * 1.02, grilleMat, 0, H - 0.03, 0));
    group.add(createBoxPart(L * 1.02, 0.06, W * 1.02, grilleMat, 0, 0.03, 0));
  } else if (shape === 'spool_roll') {
    const r = Math.min(L, W) / 2;
    group.add(createCylinderPart(r, r, 0.04, grilleMat, 0, 0.02, 0, 0, 0, 20));
    group.add(createCylinderPart(r * 0.76, r * 0.76, H - 0.08, bodyMat, 0, H / 2, 0, 0, 0, 20));
    group.add(createCylinderPart(r, r, 0.04, grilleMat, 0, H - 0.02, 0, 0, 0, 20));
  } else if (shape === 'chassis') {
    group.add(createBoxPart(L, H * 0.25, W * 0.16, grilleMat, 0, H * 0.35, -W * 0.38));
    group.add(createBoxPart(L, H * 0.25, W * 0.16, grilleMat, 0, H * 0.35, W * 0.38));
    group.add(createBoxPart(L * 0.16, H * 0.22, W * 0.88, bodyMat, -L * 0.3, H * 0.35, 0));
    group.add(createBoxPart(L * 0.16, H * 0.22, W * 0.88, bodyMat, L * 0.3, H * 0.35, 0));
  } else if (shape === 'appliance') {
    group.add(createBoxPart(L, H, W, bodyMat, 0, H / 2, 0));
    group.add(createBoxPart(L * 0.92, H * 0.08, 0.03, grilleMat, 0, H * 0.88, W / 2 + 0.01));
    group.add(createBoxPart(L * 0.6, 0.04, 0.03, accentMat, 0, H * 0.62, W / 2 + 0.01));
  } else {
    group.add(createBoxPart(L, H, W, bodyMat, 0, H / 2, 0));
    group.add(createBoxPart(L * 0.9, 0.04, W * 0.9, accentMat, 0, H + 0.01, 0));
  }

  return group;
}

export interface ThirdPersonEngineerRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftForearm: THREE.Group;
  rightForearm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftShin: THREE.Group;
  rightShin: THREE.Group;
}

/**
 * Builds realistic anatomically sculpted first-person engineer arms & hands (tapered rolled-up
 * industrial shirt sleeves, natural skin forearms, stainless chronograph watch on left wrist,
 * sculpted palms, knuckles, fingernails & multi-segment curled fingers — zero blocky boxes).
 */
export function buildFirstPersonHandsGroup(): {
  group: THREE.Group;
  leftHand: THREE.Group;
  rightHand: THREE.Group;
  laserDevice: THREE.Group;
  stopwatchDevice: THREE.Group;
  grabAnchor: THREE.Group;
} {
  const group = new THREE.Group();

  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.78, metalness: 0.04 });
  const cuffFoldMat = new THREE.MeshStandardMaterial({ color: 0x172d4a, roughness: 0.82, metalness: 0.04 });
  const hiVisStripeMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    emissive: 0x854d0e,
    emissiveIntensity: 0.18,
    roughness: 0.42,
    metalness: 0.1,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xd49d74,
    roughness: 0.62,
    metalness: 0.02,
  });
  const skinShadeMat = new THREE.MeshStandardMaterial({
    color: 0xc28a62,
    roughness: 0.68,
    metalness: 0.02,
  });
  const nailMat = new THREE.MeshStandardMaterial({
    color: 0xe6c3aa,
    roughness: 0.34,
    metalness: 0.04,
  });
  const watchSteelMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.22,
    metalness: 0.88,
  });
  const watchStrapMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.62,
    metalness: 0.08,
  });
  const watchDialMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.2,
    roughness: 0.15,
    metalness: 0.25,
  });

  const makeRealisticArm = (side: -1 | 1): THREE.Group => {
    const armRoot = new THREE.Group();

    // Rolled-up navy engineer shirt sleeve on upper forearm (back toward camera)
    const upperSleeve = new THREE.Mesh(
      new THREE.CylinderGeometry(0.043, 0.052, 0.22, 20),
      sleeveMat
    );
    upperSleeve.rotation.x = Math.PI / 2;
    upperSleeve.position.set(0, -0.026, 0.27);
    armRoot.add(upperSleeve);

    // Rolled cuff fold + subtle hi-vis sleeve trim ring
    const cuffFold = new THREE.Mesh(
      new THREE.TorusGeometry(0.044, 0.0085, 12, 24),
      cuffFoldMat
    );
    cuffFold.position.set(0, -0.024, 0.165);
    armRoot.add(cuffFold);

    const hiVisBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.046, 0.048, 0.018, 20),
      hiVisStripeMat
    );
    hiVisBand.rotation.x = Math.PI / 2;
    hiVisBand.position.set(0, -0.025, 0.205);
    armRoot.add(hiVisBand);

    // Bare anatomical forearm tapering cleanly from sleeve cuff to wrist
    const forearm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.027, 0.039, 0.19, 20),
      skinMat
    );
    forearm.rotation.x = Math.PI / 2;
    forearm.scale.set(1.06, 1.0, 0.88);
    forearm.position.set(0, -0.021, 0.078);
    armRoot.add(forearm);

    // Sculpted wrist joint (oval contour)
    const wrist = new THREE.Mesh(new THREE.SphereGeometry(0.028, 16, 14), skinMat);
    wrist.scale.set(1.08, 0.78, 1.05);
    wrist.position.set(0, -0.016, -0.01);
    armRoot.add(wrist);

    // Steel industrial chronograph wristwatch on left wrist
    if (side === -1) {
      const watchGroup = new THREE.Group();
      watchGroup.position.set(0, -0.016, 0.015);
      const strap = new THREE.Mesh(
        new THREE.TorusGeometry(0.029, 0.0055, 10, 24),
        watchStrapMat
      );
      strap.scale.set(1.06, 0.82, 1.0);
      watchGroup.add(strap);
      const bezel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.017, 0.018, 0.008, 20),
        watchSteelMat
      );
      bezel.position.set(0, 0.023, 0);
      watchGroup.add(bezel);
      const dial = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0135, 0.0135, 0.0088, 20),
        watchDialMat
      );
      dial.position.set(0, 0.0235, 0);
      watchGroup.add(dial);
      armRoot.add(watchGroup);
    }

    // Sculpted human palm & back of hand (metacarpal arch + fleshy heel)
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.044, 18, 14), skinMat);
    palm.scale.set(0.96, 0.36, 1.15);
    palm.position.set(0, -0.012, -0.056);
    armRoot.add(palm);

    const palmHeel = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 12), skinShadeMat);
    palmHeel.scale.set(1.0, 0.55, 1.05);
    palmHeel.position.set(side * 0.014, -0.018, -0.03);
    armRoot.add(palmHeel);

    // 4 anatomically proportioned, articulated 3-segment fingers (Index, Middle, Ring, Pinky)
    const fingerSpecs = [
      { x: -0.028, len1: 0.034, len2: 0.024, len3: 0.017, r: 0.0076, curl: 0.24, splay: 0.06 },
      { x: -0.009, len1: 0.038, len2: 0.027, len3: 0.018, r: 0.0078, curl: 0.28, splay: 0.01 },
      { x: 0.01, len1: 0.035, len2: 0.024, len3: 0.017, r: 0.0073, curl: 0.34, splay: -0.03 },
      { x: 0.027, len1: 0.028, len2: 0.019, len3: 0.015, r: 0.0063, curl: 0.4, splay: -0.08 },
    ];

    for (const fs of fingerSpecs) {
      const fRoot = new THREE.Group();
      fRoot.position.set(fs.x * side, -0.01, -0.098);
      fRoot.rotation.set(-fs.curl * 0.85, fs.splay * side * 0.65, 0);

      // Knuckle bump
      const knuckle = new THREE.Mesh(new THREE.SphereGeometry(fs.r * 1.08, 10, 10), skinShadeMat);
      fRoot.add(knuckle);

      // Proximal phalanx
      const seg1 = new THREE.Mesh(new THREE.CapsuleGeometry(fs.r, fs.len1, 6, 12), skinMat);
      seg1.rotation.x = Math.PI / 2;
      seg1.position.set(0, 0, -fs.len1 * 0.5);
      fRoot.add(seg1);

      // Middle joint + phalanx
      const midPivot = new THREE.Group();
      midPivot.position.set(0, 0, -fs.len1);
      midPivot.rotation.x = -fs.curl * 1.15;
      const seg2 = new THREE.Mesh(new THREE.CapsuleGeometry(fs.r * 0.9, fs.len2, 6, 10), skinMat);
      seg2.rotation.x = Math.PI / 2;
      seg2.position.set(0, 0, -fs.len2 * 0.5);
      midPivot.add(seg2);

      // Distal fingertip + subtle fingernail
      const tipPivot = new THREE.Group();
      tipPivot.position.set(0, 0, -fs.len2);
      tipPivot.rotation.x = -fs.curl * 0.85;
      const seg3 = new THREE.Mesh(new THREE.CapsuleGeometry(fs.r * 0.8, fs.len3, 6, 10), skinMat);
      seg3.rotation.x = Math.PI / 2;
      seg3.position.set(0, 0, -fs.len3 * 0.5);
      tipPivot.add(seg3);

      const nail = new THREE.Mesh(new THREE.SphereGeometry(fs.r * 0.72, 8, 8), nailMat);
      nail.scale.set(0.85, 0.28, 1.25);
      nail.position.set(0, fs.r * 0.68, -fs.len3 * 0.78);
      tipPivot.add(nail);

      midPivot.add(tipPivot);
      fRoot.add(midPivot);
      armRoot.add(fRoot);
    }

    // Anatomical opposable thumb (thenar pad + 2 angled segments + thumbnail)
    const thumbPad = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 10), skinMat);
    thumbPad.scale.set(0.95, 0.75, 1.25);
    thumbPad.position.set(-0.032 * side, -0.014, -0.044);
    armRoot.add(thumbPad);

    const thumbRoot = new THREE.Group();
    thumbRoot.position.set(-0.04 * side, -0.011, -0.056);
    thumbRoot.rotation.set(0.18, 0.52 * side, -0.25 * side);
    const tSeg1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0092, 0.028, 6, 12), skinMat);
    tSeg1.rotation.x = Math.PI / 2;
    tSeg1.position.set(0, 0, -0.014);
    thumbRoot.add(tSeg1);

    const thumbTip = new THREE.Group();
    thumbTip.position.set(0, 0, -0.028);
    thumbTip.rotation.set(0.24, -0.18 * side, 0);
    const tSeg2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.0082, 0.022, 6, 12), skinMat);
    tSeg2.rotation.x = Math.PI / 2;
    tSeg2.position.set(0, 0, -0.011);
    thumbTip.add(tSeg2);

    const tNail = new THREE.Mesh(new THREE.SphereGeometry(0.0068, 8, 8), nailMat);
    tNail.scale.set(0.88, 0.28, 1.2);
    tNail.position.set(0, 0.006, -0.017);
    thumbTip.add(tNail);

    thumbRoot.add(thumbTip);
    armRoot.add(thumbRoot);

    return armRoot;
  };

  const leftHand = makeRealisticArm(-1);
  leftHand.position.set(-0.26, -0.23, -0.44);
  leftHand.rotation.set(0.12, 0.22, -0.1);
  group.add(leftHand);

  const rightHand = makeRealisticArm(1);
  rightHand.position.set(0.26, -0.23, -0.44);
  rightHand.rotation.set(0.12, -0.22, 0.1);
  group.add(rightHand);

  // Industrial Yellow/Black Laser Distance Meter mounted in Right Hand
  const laserDevice = new THREE.Group();
  const yellowBody = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.35, metalness: 0.2 });
  const blackRubber = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65 });
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.85,
    roughness: 0.2,
  });
  const emitterMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xff0000,
    emissiveIntensity: 1.6,
  });
  laserDevice.add(createBoxPart(0.058, 0.034, 0.145, yellowBody, 0, 0.032, -0.08, false));
  laserDevice.add(createBoxPart(0.062, 0.026, 0.09, blackRubber, 0, 0.028, -0.05, false));
  laserDevice.add(createBoxPart(0.042, 0.006, 0.055, screenMat, 0, 0.05, -0.06, false));
  laserDevice.add(createCylinderPart(0.009, 0.009, 0.012, emitterMat, 0, 0.034, -0.155, Math.PI / 2, 0, 12));
  laserDevice.visible = false;
  rightHand.add(laserDevice);

  // Industrial Digital Stopwatch mounted in Left Hand
  const stopwatchDevice = new THREE.Group();
  const swCase = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.3, metalness: 0.65 });
  const swScreen = new THREE.MeshStandardMaterial({
    color: 0x34d399,
    emissive: 0x059669,
    emissiveIntensity: 0.75,
    roughness: 0.2,
  });
  stopwatchDevice.add(createCylinderPart(0.044, 0.044, 0.018, swCase, 0, 0.032, -0.07, 0.45, 0, 20));
  stopwatchDevice.add(createCylinderPart(0.034, 0.034, 0.02, swScreen, 0, 0.035, -0.072, 0.45, 0, 20));
  stopwatchDevice.visible = false;
  leftHand.add(stopwatchDevice);

  // Anchor right between hands where grabbed components/products float naturally
  const grabAnchor = new THREE.Group();
  grabAnchor.position.set(0, -0.14, -0.78);
  group.add(grabAnchor);

  return { group, leftHand, rightHand, laserDevice, stopwatchDevice, grabAnchor };
}

/**
 * Builds a realistic articulated 1.76m Industrial Engineer character rig for GTA-style 3rd-person
 * factory walkthroughs (white hard hat, safety vest with reflective stripes, navy shirt, khaki/slate
 * work trousers, safety boots, animated stride legs/knees & swinging arms).
 * Forward direction is `-Z` so `root.rotation.y = yaw` matches walkthrough camera yaw cleanly.
 */
export function buildThirdPersonEngineerAvatar(): ThirdPersonEngineerRig {
  const root = new THREE.Group();
  root.name = '__third_person_engineer';

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd49d74, roughness: 0.62, metalness: 0.02 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x1f1916, roughness: 0.85, metalness: 0.02 });
  const helmetMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.08 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.78, metalness: 0.05 });
  const vestMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.62, metalness: 0.05 });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: 0x94a3b8,
    emissiveIntensity: 0.16,
    roughness: 0.3,
    metalness: 0.4,
  });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x263242, roughness: 0.84, metalness: 0.04 });
  const beltMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.55, metalness: 0.15 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x2b1d14, roughness: 0.72, metalness: 0.1 });
  const glassesMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.6 });

  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // Pelvis / Hips
  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.138, 0.16, 16), pantsMat);
  pelvis.scale.set(1.15, 1, 0.78);
  pelvis.position.set(0, 0.94, 0);
  pelvis.castShadow = true;
  bodyGroup.add(pelvis);

  // Leather utility belt
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.152, 0.152, 0.045, 18), beltMat);
  belt.scale.set(1.16, 1, 0.8);
  belt.position.set(0, 1.01, 0);
  bodyGroup.add(belt);

  // Torso (navy shirt + high-vis safety vest + reflective bands)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.146, 0.44, 18), shirtMat);
  torso.scale.set(1.18, 1, 0.74);
  torso.position.set(0, 1.24, 0);
  torso.castShadow = true;
  bodyGroup.add(torso);

  const vest = new THREE.Mesh(new THREE.CylinderGeometry(0.181, 0.154, 0.41, 18), vestMat);
  vest.scale.set(1.18, 1, 0.77);
  vest.position.set(0, 1.23, 0);
  vest.castShadow = true;
  bodyGroup.add(vest);

  for (const sy of [1.11, 1.24]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.184, 0.176, 0.036, 18), stripeMat);
    band.scale.set(1.18, 1, 0.79);
    band.position.set(0, sy, 0);
    bodyGroup.add(band);
  }

  // Shoulders bridge
  const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.34, 8, 14), shirtMat);
  shoulders.rotation.z = Math.PI / 2;
  shoulders.position.set(0, 1.43, 0);
  shoulders.castShadow = true;
  bodyGroup.add(shoulders);

  // Neck + Head + White Engineer Safety Hard Hat
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.49, 0);
  bodyGroup.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.09, 14), skinMat);
  neck.position.set(0, 0.03, 0);
  headGroup.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 18, 16), skinMat);
  head.scale.set(0.92, 1.08, 0.98);
  head.position.set(0, 0.145, 0);
  head.castShadow = true;
  headGroup.add(head);

  // Hair cap on back/sides of head
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.106, 16, 14, 0, Math.PI * 2, 0, Math.PI * 0.62),
    hairMat
  );
  hair.scale.set(0.94, 1.04, 1.0);
  hair.position.set(0, 0.155, 0.012);
  headGroup.add(hair);

  // Safety glasses on front (-Z)
  const glasses = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.034, 0.03), glassesMat);
  glasses.position.set(0, 0.152, -0.092);
  headGroup.add(glasses);

  // White Engineer Safety Hard Hat with brim facing -Z
  const hatDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.122, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.54),
    helmetMat
  );
  hatDome.scale.set(0.96, 0.92, 1.06);
  hatDome.position.set(0, 0.185, 0);
  hatDome.castShadow = true;
  headGroup.add(hatDome);

  const hatRidge = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.025, 0.21), helmetMat);
  hatRidge.position.set(0, 0.29, 0.005);
  headGroup.add(hatRidge);

  const hatBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.138, 0.014, 20), helmetMat);
  hatBrim.scale.set(0.98, 1, 1.18);
  hatBrim.position.set(0, 0.188, -0.024);
  headGroup.add(hatBrim);

  // Articulated Arms (Shoulder -> Upper Arm -> Elbow -> Forearm -> Hand)
  const makeArm = (side: -1 | 1): { arm: THREE.Group; forearm: THREE.Group } => {
    const arm = new THREE.Group();
    arm.position.set(side * 0.23, 1.42, 0);

    const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.22, 8, 14), shirtMat);
    upperArm.position.set(0, -0.13, 0);
    upperArm.castShadow = true;
    arm.add(upperArm);

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.27, 0);

    const lowerMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.042, 0.24, 14), skinMat);
    lowerMesh.position.set(0, -0.12, 0);
    lowerMesh.castShadow = true;
    forearm.add(lowerMesh);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), skinMat);
    hand.scale.set(0.85, 1.25, 0.65);
    hand.position.set(0, -0.265, -0.008);
    forearm.add(hand);

    arm.add(forearm);
    bodyGroup.add(arm);
    return { arm, forearm };
  };

  const leftA = makeArm(-1);
  const rightA = makeArm(1);

  // Articulated Legs (Hip -> Thigh -> Knee -> Shin -> Safety Boot)
  const makeLeg = (side: -1 | 1): { leg: THREE.Group; shin: THREE.Group } => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.1, 0.88, 0);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.32, 8, 14), pantsMat);
    thigh.position.set(0, -0.21, 0);
    thigh.castShadow = true;
    leg.add(thigh);

    const shin = new THREE.Group();
    shin.position.set(0, -0.43, 0);

    const calf = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.062, 0.37, 14), pantsMat);
    calf.position.set(0, -0.19, 0);
    calf.castShadow = true;
    shin.add(calf);

    const bootAnkle = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.054, 0.1, 14), bootMat);
    bootAnkle.position.set(0, -0.39, 0);
    bootAnkle.castShadow = true;
    shin.add(bootAnkle);

    const bootFoot = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.11, 6, 12), bootMat);
    bootFoot.rotation.x = Math.PI / 2;
    bootFoot.position.set(0, -0.42, -0.048);
    bootFoot.castShadow = true;
    shin.add(bootFoot);

    leg.add(shin);
    bodyGroup.add(leg);
    return { leg, shin };
  };

  const leftL = makeLeg(-1);
  const rightL = makeLeg(1);

  root.visible = false;

  return {
    root,
    bodyGroup,
    headGroup,
    leftArm: leftA.arm,
    rightArm: rightA.arm,
    leftForearm: leftA.forearm,
    rightForearm: rightA.forearm,
    leftLeg: leftL.leg,
    rightLeg: rightL.leg,
    leftShin: leftL.shin,
    rightShin: rightL.shin,
  };
}

export interface AdminBuildingSpec {
  id: string;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floors: number;
  floorHeightM: number;
  /** Walkable stair flight running along +X inside the south corridor of the admin block */
  stairMinX: number;
  stairMaxX: number;
  stairMinZ: number;
  stairMaxZ: number;
}

/**
 * Computes walkable multi-story Administrative Building footprints for a factory.
 * Automatically places a 3-story glass-fronted Administrative & Labs block whenever the factory
 * has an `employee`/office zone OR is a large industrial plant (L >= 80m).
 */
export function getAdminBuildingsForFactory(
  L: number,
  W: number,
  H: number,
  zones?: Array<{ name: string; type: string; position: { x: number; z: number }; dimensions: { length: number; width: number } }>
): AdminBuildingSpec[] {
  const floorHeightM = 3.6;
  const maxFloors = H >= 9.5 ? 3 : H >= 6.8 ? 2 : 1;
  if (maxFloors < 2) return [];

  const officeZones = (zones || []).filter(
    (z) =>
      z.type === 'employee' ||
      /مكاتب|إدار|ادار|admin|office/i.test(z.name)
  );

  // Pick up to 2 main admin blocks (prioritize largest/North-edge office zones, or synthesize one for mega-factories)
  const specs: AdminBuildingSpec[] = [];
  if (officeZones.length > 0) {
    const sorted = [...officeZones].sort(
      (a, b) => b.dimensions.length * b.dimensions.width - a.dimensions.length * a.dimensions.width
    );
    for (const z of sorted.slice(0, 2)) {
      const len = Math.max(12, Math.min(36, z.dimensions.length));
      const wid = Math.max(7, Math.min(14, z.dimensions.width));
      const minX = Math.max(1, Math.min(L - len - 1, z.position.x - len / 2));
      const minZ = Math.max(0.5, Math.min(W - wid - 0.5, z.position.z - wid / 2));
      specs.push({
        id: `admin_${specs.length + 1}`,
        label: z.name,
        minX,
        maxX: minX + len,
        minZ,
        maxZ: minZ + wid,
        floors: maxFloors,
        floorHeightM,
        stairMinX: minX + 1.2,
        stairMaxX: minX + Math.min(len - 1.5, 9.2),
        stairMinZ: minZ + wid - 2.6,
        stairMaxZ: minZ + wid - 0.4,
      });
    }
  } else if (L >= 80) {
    const len = Math.min(28, L * 0.18);
    const wid = 10;
    const minX = Math.max(4, L * 0.62);
    const minZ = 0.6;
    specs.push({
      id: 'admin_main',
      label: 'المبنى الإداري',
      minX,
      maxX: minX + len,
      minZ,
      maxZ: minZ + wid,
      floors: maxFloors,
      floorHeightM,
      stairMinX: minX + 1.2,
      stairMaxX: minX + 9.2,
      stairMinZ: minZ + wid - 2.6,
      stairMaxZ: minZ + wid - 0.4,
    });
  }

  return specs;
}

/**
 * Helper to build a segmented wall with one or more real open drive-through / walkable hangar gates.
 */
function addWallWithOpenGates(
  parent: THREE.Group,
  wallLen: number,
  wallH: number,
  wallThick: number,
  wallMat: THREE.Material,
  dadoMat: THREE.Material,
  frameMat: THREE.Material,
  drumMat: THREE.Material,
  gates: Array<{ start?: number; end?: number; center: number; width: number; height: number }>,
  axis: 'x' | 'z',
  fixedCoord: number,
  dadoOffset: number
) {
  const sorted = [...gates]
    .map((g) => {
      const g0 = g.start !== undefined ? g.start : g.center - g.width / 2;
      const g1 = g.end !== undefined ? g.end : g.center + g.width / 2;
      return { g0: Math.max(0.25, g0), g1: Math.min(wallLen - 0.25, g1), height: g.height };
    })
    .filter((g) => g.g1 - g.g0 >= 0.45)
    .sort((a, b) => a.g0 - b.g0);

  let cursor = 0;
  const addSegment = (s0: number, s1: number, y0: number, y1: number, mat: THREE.Material, offset = 0, thick = wallThick) => {
    const segLen = s1 - s0;
    const segH = y1 - y0;
    if (segLen <= 0.05 || segH <= 0.05) return;
    const mid = (s0 + s1) / 2;
    const midY = (y0 + y1) / 2;
    if (axis === 'x') {
      parent.add(createBoxPart(segLen, segH, thick, mat, mid, midY, fixedCoord + offset, false));
    } else {
      parent.add(createBoxPart(thick, segH, segLen, mat, fixedCoord + offset, midY, mid, false));
    }
  };

  const dadoDir = dadoOffset >= 0 ? 1 : -1;
  // Sit dado cleanly proud of the wall face (wall half-thickness = wallThick/2 = 0.11; dado spans 0.125..0.165)
  const cleanDadoOffset = dadoDir * (wallThick / 2 + 0.035);
  const dadoThick = 0.04;

  for (const g of sorted) {
    const g0 = Math.max(cursor, g.g0);
    const g1 = g.g1;
    if (g1 <= g0 + 0.3) continue;
    const gh = Math.min(wallH - 0.5, g.height);
    const jambW = 0.18;
    // Solid wall before gate
    addSegment(cursor, g0, 0, wallH, wallMat);
    // Stop dado strip strictly before the yellow door jamb so they never coplanar-overlap
    if (g0 - jambW - cursor > 0.08) {
      addSegment(cursor, g0 - jambW, 0.01, 1.35, dadoMat, cleanDadoOffset, dadoThick);
    }
    // Header wall above open gate (starts slightly above lintel bottom to avoid coplanar clipping)
    addSegment(g0, g1, gh + 0.02, wallH, wallMat);
    // Yellow safety hazard frame: non-overlapping left/right jambs ending cleanly at y = gh,
    // lintel sitting cleanly above at [gh + 0.005, gh + 0.28], drum cleanly above at [gh + 0.285, gh + 0.72].
    const jambThick = wallThick + 0.18; // spans ±0.20 (cleanly proud of both wall ±0.11 and dado ±0.165)
    const lintelThick = wallThick + 0.22;
    const drumThick = wallThick + 0.28;
    addSegment(g0 - jambW, g0, 0.01, gh, frameMat, 0, jambThick);
    addSegment(g1, g1 + jambW, 0.01, gh, frameMat, 0, jambThick);
    addSegment(g0 - jambW, g1 + jambW, gh + 0.005, gh + 0.28, frameMat, 0, lintelThick);
    addSegment(g0, g1, gh + 0.285, gh + 0.72, drumMat, 0, drumThick);
    cursor = g1;
  }
  addSegment(cursor, wallLen, 0, wallH, wallMat);
  const trailingDadoStart = sorted.length > 0 ? cursor + 0.18 : cursor;
  if (wallLen - trailingDadoStart > 0.08) {
    addSegment(trailingDadoStart, wallLen, 0.01, 1.35, dadoMat, cleanDadoOffset, dadoThick);
  }
}

/**
 * Builds realistic 3D factory building architecture & environment shell:
 * - Industrial Hangar with steel trusses, skylights, high-bay LEDs, AND real open walkable loading gates
 *   derived from the exact same `getResolvedWallOpenings` source of truth as walkthrough collision!
 * - Bright 3D Sun, glowing corona halo & clouds in the sky (visible from outside & through skylights!)
 * - Outdoor industrial compound: asphalt ring road, loading apron, visible perimeter fence aligned 1:1
 *   with `getSiteFenceOffset`, trees, cargo trucks, and outdoor utility yard for large plants
 * - Multi-story walkable Administrative Building (Ground, 2F, 3F) with glass curtain walls, desks & stairs!
 */
export function buildFactoryEnvironmentGroup(
  rawL: number,
  rawW: number,
  rawH: number,
  envTheme: FactoryEnvironmentTheme,
  isDark: boolean,
  isWalkMode: boolean,
  zones?: Array<{ name: string; type: string; position: { x: number; z: number }; dimensions: { length: number; width: number } }>,
  openings?: WallOpening[],
  structures?: FactoryStructure[]
): THREE.Group {
  const L = Math.max(4, Math.min(600, Number.isFinite(rawL) ? rawL : 30));
  const W = Math.max(4, Math.min(400, Number.isFinite(rawW) ? rawW : 20));
  const H = Math.max(2.5, Math.min(35, Number.isFinite(rawH) ? rawH : 6));
  const envGroup = new THREE.Group();
  const roofH = Math.max(6.8, H + 0.8);
  const ridgeH = roofH + Math.min(4.8, Math.max(2.2, W * 0.06));
  const isNight = envTheme === 'night_shift';
  const isClean = envTheme === 'modern_cleanroom';
  const isMega = L >= 100 || W >= 70;
  const compound = getSiteCompoundBounds({
    lengthM: L,
    widthM: W,
    structures: structures ?? [],
  });
  const compoundW = compound.maxX - compound.minX;
  const compoundD = compound.maxZ - compound.minZ;
  const compoundCx = (compound.minX + compound.maxX) * 0.5;
  const compoundCz = (compound.minZ + compound.maxZ) * 0.5;
  const yardExtra = isMega ? 40 : 28;
  const resolvedGates = getResolvedWallOpenings({
    lengthM: L,
    widthM: W,
    heightM: H,
    openings: openings ?? [],
  });

  // ─── 1. Sky Sun, Corona Halo & Soft Clouds (visible outside & in daylight) ───
  if (!isNight) {
    const sunDist = Math.max(160, Math.max(compoundW, compoundD) * 1.15);
    const sunX = L * 0.85 + sunDist * 0.55;
    const sunY = Math.max(85, sunDist * 0.42);
    const sunZ = W * 0.15 - sunDist * 0.45;
    const sunCore = new THREE.Mesh(
      new THREE.SphereGeometry(isMega ? 16 : 9, 24, 18),
      new THREE.MeshBasicMaterial({ color: 0xfffbeb, fog: false })
    );
    sunCore.position.set(sunX, sunY, sunZ);
    envGroup.add(sunCore);

    const sunHalo = new THREE.Mesh(
      new THREE.SphereGeometry(isMega ? 26 : 14.5, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.28, fog: false, depthWrite: false })
    );
    sunHalo.position.set(sunX, sunY, sunZ);
    envGroup.add(sunHalo);

    // High-altitude sunlit clouds around the outdoor horizon
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.72, fog: false });
    const cloudCoords = [
      [L * 0.15, sunY * 0.82, -sunDist * 0.55, 28],
      [L * 0.65, sunY * 0.9, -sunDist * 0.6, 34],
      [L * 1.1, sunY * 0.78, W * 0.4, 30],
      [L * 0.35, sunY * 0.86, W + sunDist * 0.55, 36],
      [-sunDist * 0.45, sunY * 0.84, W * 0.65, 26],
    ];
    for (const [cx, cy, cz, cs] of cloudCoords) {
      const puff1 = new THREE.Mesh(new THREE.SphereGeometry(cs * 0.42, 12, 8), cloudMat);
      puff1.scale.set(1.6, 0.45, 0.9);
      puff1.position.set(cx, cy, cz);
      envGroup.add(puff1);
      const puff2 = new THREE.Mesh(new THREE.SphereGeometry(cs * 0.32, 10, 8), cloudMat);
      puff2.scale.set(1.4, 0.42, 0.85);
      puff2.position.set(cx + cs * 0.45, cy - 1.5, cz + 4);
      envGroup.add(puff2);
    }
  }

  // ─── 2. Outer Industrial Site Compound, Asphalt Roads, Fence & Trees ─────────
  const groundMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0x0b1120 : isDark ? 0x1e293b : 0x94a3b8,
    roughness: 0.94,
    metalness: 0.03,
  });
  const yard = new THREE.Mesh(new THREE.PlaneGeometry(compoundW + yardExtra * 2, compoundD + yardExtra * 2), groundMat);
  yard.rotation.x = -Math.PI / 2;
  yard.position.set(compoundCx, -0.17, compoundCz);
  yard.receiveShadow = true;
  envGroup.add(yard);

  // Asphalt perimeter logistics ring road around the hangar
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0x111827 : 0x334155,
    roughness: 0.9,
    metalness: 0.04,
  });
  const roadW = isMega ? 12 : 8;
  const roadOff = isMega ? 16 : 11;
  envGroup.add(createBoxPart(L + roadOff * 2 + roadW, 0.04, roadW, asphaltMat, L / 2, -0.14, W + roadOff, false));
  envGroup.add(createBoxPart(L + roadOff * 2 + roadW, 0.04, roadW, asphaltMat, L / 2, -0.14, -roadOff, false));
  envGroup.add(createBoxPart(roadW, 0.04, W + roadOff * 2, asphaltMat, -roadOff, -0.14, W / 2, false));
  envGroup.add(createBoxPart(roadW, 0.04, W + roadOff * 2, asphaltMat, L + roadOff, -0.14, W / 2, false));

  // Perimeter security fence posts + landscaped green trees aligned 1:1 with getSiteCompoundBounds
  const fenceMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6, metalness: 0.6 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });
  const foliageMat = new THREE.MeshStandardMaterial({ color: isNight ? 0x14532d : 0x15803d, roughness: 0.82 });
  const treeSpacing = isMega ? 28 : 16;
  for (let tx = compound.minX + 8; tx <= compound.maxX - 8; tx += treeSpacing) {
    for (const tz of [compound.minZ + 2.5, compound.maxZ - 2.5]) {
      envGroup.add(createCylinderPart(0.28, 0.36, 2.4, trunkMat, tx, 1.05, tz, 0, 0, 8));
      const crown = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 8), foliageMat);
      crown.position.set(tx, 3.4, tz);
      envGroup.add(crown);
    }
  }
  // Visible concrete site perimeter wall + steel rail matching walkthrough & vehicle outer boundary
  envGroup.add(createBoxPart(compoundW, 1.8, 0.25, fenceMat, compoundCx, 0.75, compound.minZ, false));
  envGroup.add(createBoxPart(compoundW, 1.8, 0.25, fenceMat, compoundCx, 0.75, compound.maxZ, false));
  envGroup.add(createBoxPart(0.25, 1.8, compoundD, fenceMat, compound.minX, 0.75, compoundCz, false));
  envGroup.add(createBoxPart(0.25, 1.8, compoundD, fenceMat, compound.maxX, 0.75, compoundCz, false));

  // Parked Cargo Delivery Trucks outside South/East loading bays
  const truckCabMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.4, metalness: 0.35 });
  const trailerMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5, metalness: 0.15 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9 });
  const truckSpots = isMega
    ? [
        { x: L * 0.25, z: W + 15, ry: 0 },
        { x: L * 0.72, z: W + 15, ry: 0 },
        { x: L + 15, z: W * 0.35, ry: Math.PI / 2 },
      ]
    : [{ x: L * 0.5, z: W + 11, ry: 0 }];
  for (const tr of truckSpots) {
    const tg = new THREE.Group();
    tg.position.set(tr.x, -0.12, tr.z);
    tg.rotation.y = tr.ry;
    tg.add(createBoxPart(9.5, 2.8, 2.5, trailerMat, -1.2, 2.1, 0, false));
    tg.add(createBoxPart(2.8, 2.5, 2.4, truckCabMat, 5.1, 1.85, 0, false));
    for (const wx of [-4.5, -2.5, 4.6]) {
      tg.add(createCylinderPart(0.52, 0.52, 0.32, tireMat, wx, 0.52, 1.25, Math.PI / 2, 0, 12));
      tg.add(createCylinderPart(0.52, 0.52, 0.32, tireMat, wx, 0.52, -1.25, Math.PI / 2, 0, 12));
    }
    envGroup.add(tg);
  }

  // Outdoor Utility Compound for Mega-Factories (Cooling Towers, 3 Chillers, 3 Compressors, Water Tanks!)
  if (isMega) {
    const utilBaseMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 });
    const chillerMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4, metalness: 0.55 });
    const tankMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.3, metalness: 0.78 });
    const compMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.42, metalness: 0.5 });
    const darkFanMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.7 });

    // Outdoor concrete utility pad just outside South-West wall (W + 3 .. W + 11)
    envGroup.add(createBoxPart(68, 0.24, 9, utilBaseMat, 42, -0.04, W + 6.5, false));
    // 2 Cooling Towers with fan stacks
    for (let i = 0; i < 2; i++) {
      const cx = 14 + i * 7.5;
      envGroup.add(createBoxPart(5.2, 4.2, 5.2, tankMat, cx, 2.1, W + 6.5, false));
      envGroup.add(createCylinderPart(1.6, 1.9, 1.1, darkFanMat, cx, 4.75, W + 6.5, 0, 0, 16));
    }
    // 2 Cylindrical Water Storage Tanks & Pumps
    for (let i = 0; i < 2; i++) {
      envGroup.add(createCylinderPart(2.2, 2.2, 5.4, tankMat, 29 + i * 5.2, 2.7, W + 6.5, 0, 0, 18));
    }
    // 3 Industrial Chillers (330KW) with top condenser fans
    for (let i = 0; i < 3; i++) {
      const chx = 42 + i * 5.6;
      envGroup.add(createBoxPart(4.4, 2.6, 2.6, chillerMat, chx, 1.3, W + 6.5, false));
      envGroup.add(createCylinderPart(0.7, 0.7, 0.25, darkFanMat, chx - 1.1, 2.72, W + 6.5, 0, 0, 12));
      envGroup.add(createCylinderPart(0.7, 0.7, 0.25, darkFanMat, chx + 1.1, 2.72, W + 6.5, 0, 0, 12));
    }
    // 3 Air Compressors (255KW) + air receiver tank
    for (let i = 0; i < 3; i++) {
      const cmx = 61 + i * 4.2;
      envGroup.add(createBoxPart(3.0, 2.3, 2.2, compMat, cmx, 1.15, W + 6.5, false));
    }
    envGroup.add(createCylinderPart(0.85, 0.85, 3.8, chillerMat, 73.5, 1.9, W + 6.5, 0, 0, 14));
  }

  if (envTheme === 'open_daylight') {
    const curbMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.65 });
    envGroup.add(createBoxPart(L + 0.4, 0.14, 0.14, curbMat, L / 2, 0.07, -0.07, false));
    envGroup.add(createBoxPart(L + 0.4, 0.14, 0.14, curbMat, L / 2, 0.07, W + 0.07, false));
    envGroup.add(createBoxPart(0.14, 0.14, W + 0.4, curbMat, -0.07, 0.07, W / 2, false));
    envGroup.add(createBoxPart(0.14, 0.14, W + 0.4, curbMat, L + 0.07, 0.07, W / 2, false));
    return envGroup;
  }

  // ─── 3. Industrial Hangar Shell with Walkable Open Gates & Pitched Roof ──────
  const steelWallMat = new THREE.MeshStandardMaterial({
    color: isClean ? 0xf8fafc : isNight ? 0x1e293b : isDark ? 0x334155 : 0xdbe3ec,
    roughness: isClean ? 0.35 : 0.72,
    metalness: isClean ? 0.15 : 0.42,
    side: THREE.DoubleSide,
  });
  const lowerDadoMat = new THREE.MeshStandardMaterial({
    color: isClean ? 0x0284c7 : isNight ? 0x0f172a : 0x475569,
    roughness: 0.62,
    metalness: 0.35,
  });
  const trussMat = new THREE.MeshStandardMaterial({
    color: isClean ? 0xcbd5e1 : 0x1e293b,
    roughness: 0.45,
    metalness: 0.78,
  });
  const roofSheetMat = new THREE.MeshStandardMaterial({
    color: isClean ? 0xf1f5f9 : isNight ? 0x1e293b : 0x64748b,
    roughness: 0.72,
    metalness: 0.3,
    side: THREE.DoubleSide,
  });
  // Dedicated matte insulated interior ceiling liner with bounced interior illumination so eye-level shots never show a pitch-black ceiling
  const interiorCeilingMat = new THREE.MeshStandardMaterial({
    color: isClean ? 0xf8fafc : isNight ? 0x475569 : 0xe2e8f0,
    emissive: isClean ? 0x475569 : isNight ? 0x1e293b : 0x475569,
    emissiveIntensity: isNight ? 0.32 : 0.38,
    roughness: 0.88,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const skylightMat = new THREE.MeshStandardMaterial({
    color: isNight ? 0x1e3a5f : 0xe0f2fe,
    emissive: isNight ? 0x0f172a : 0xbae6fd,
    emissiveIntensity: isNight ? 0.15 : 0.45,
    roughness: 0.25,
    transparent: true,
    opacity: 0.62,
    side: THREE.DoubleSide,
  });
  const lampHousingMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.7 });
  const lampGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: isNight ? 0xfef08a : 0xf8fafc,
    emissiveIntensity: isNight ? 1.85 : 1.05,
    roughness: 0.2,
  });
  const safetyFrameMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45 });
  const drumMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.65 });

  // North wall (exact openings from getResolvedWallOpenings — solid if no north door exists!)
  addWallWithOpenGates(
    envGroup, L, roofH, 0.22, steelWallMat, lowerDadoMat, safetyFrameMat, drumMat,
    resolvedGates.north,
    'x', -0.11, 0.14
  );
  // West wall (exact openings from getResolvedWallOpenings)
  addWallWithOpenGates(
    envGroup, W, roofH, 0.22, steelWallMat, lowerDadoMat, safetyFrameMat, drumMat,
    resolvedGates.west,
    'z', -0.11, 0.14
  );
  // East wall (exact openings from getResolvedWallOpenings)
  addWallWithOpenGates(
    envGroup, W, roofH, 0.22, steelWallMat, lowerDadoMat, safetyFrameMat, drumMat,
    resolvedGates.east,
    'z', L + 0.11, -0.14
  );

  // Clerestory daylight window strip along North wall
  const winBandH = isClean ? 2.2 : 1.2;
  const winBandY = isClean ? roofH * 0.58 : roofH - 1.1;
  envGroup.add(createBoxPart(L * 0.88, winBandH, 0.05, skylightMat, L / 2, winBandY, 0.05, false));

  // Steel Roof Trusses + Columns + High-Bay LEDs (inset 0.04m from wall faces to prevent coplanar Z-fighting)
  const trussCount = isMega ? Math.max(8, Math.min(18, Math.round(L / 16))) : Math.max(3, Math.min(10, Math.round(L / 6)));
  for (let i = 0; i <= trussCount; i++) {
    const rawTx = (i / trussCount) * L;
    const tx = Math.max(0.22, Math.min(L - 0.22, rawTx));
    envGroup.add(createBoxPart(0.32, roofH, 0.32, trussMat, tx, roofH / 2, 0.22, false));
    envGroup.add(createBoxPart(0.32, roofH, 0.32, trussMat, tx, roofH / 2, W - 0.22, false));

    if (isWalkMode) {
      envGroup.add(createBoxPart(0.22, 0.28, Math.max(0.5, W - 0.12), trussMat, tx, roofH - 0.14, W / 2, false));
      const halfSpan = W / 2;
      const rise = ridgeH - roofH;
      const rafterLen = Math.hypot(halfSpan, rise);
      const slopeAngle = Math.atan2(rise, halfSpan);

      const leftRafter = createBoxPart(0.18, 0.22, rafterLen, trussMat, tx, roofH + rise / 2, halfSpan / 2, false);
      leftRafter.rotation.x = -slopeAngle;
      envGroup.add(leftRafter);

      const rightRafter = createBoxPart(0.18, 0.22, rafterLen, trussMat, tx, roofH + rise / 2, W - halfSpan / 2, false);
      rightRafter.rotation.x = slopeAngle;
      envGroup.add(rightRafter);

      if (i > 0 && i < trussCount) {
        const lampRows = isMega ? [W * 0.2, W * 0.4, W * 0.6, W * 0.8] : [W * 0.25, W * 0.5, W * 0.75];
        for (const lz of lampRows) {
          const ly = roofH - 0.5;
          envGroup.add(createCylinderPart(0.26, 0.4, 0.18, lampHousingMat, tx, ly, lz, 0, 0, 10));
          envGroup.add(createCylinderPart(0.34, 0.34, 0.05, lampGlowMat, tx, ly - 0.1, lz, 0, 0, 10));
        }
      }
    }
  }

  if (isWalkMode) {
    // South wall with exact openings from getResolvedWallOpenings — 100% aligned with walkthrough collision!
    addWallWithOpenGates(
      envGroup, L, roofH, 0.22, steelWallMat, lowerDadoMat, safetyFrameMat, drumMat,
      resolvedGates.south,
      'x', W + 0.11, -0.14
    );

    // Pitched Hangar Roof Deck (exterior sheet + lit insulated interior ceiling liner)
    const halfSpan = W / 2 + 0.5;
    const rise = ridgeH - roofH;
    const slopeLen = Math.hypot(halfSpan, rise);
    const slopeAngle = Math.atan2(rise, halfSpan);

    const northRoof = new THREE.Mesh(new THREE.PlaneGeometry(L + 1.0, slopeLen), roofSheetMat);
    northRoof.position.set(L / 2, roofH + rise / 2 + 0.16, W * 0.25);
    northRoof.rotation.x = -Math.PI / 2 - slopeAngle;
    envGroup.add(northRoof);

    const southRoof = new THREE.Mesh(new THREE.PlaneGeometry(L + 1.0, slopeLen), roofSheetMat);
    southRoof.position.set(L / 2, roofH + rise / 2 + 0.16, W * 0.75);
    southRoof.rotation.x = -Math.PI / 2 + slopeAngle;
    envGroup.add(southRoof);

    // Interior ceiling faces (facing downward into the hall so eye-level shots show a clean lit factory ceiling)
    const northCeiling = new THREE.Mesh(new THREE.PlaneGeometry(L + 0.8, slopeLen), interiorCeilingMat);
    northCeiling.position.set(L / 2, roofH + rise / 2 + 0.06, W * 0.25);
    northCeiling.rotation.x = Math.PI / 2 - slopeAngle;
    envGroup.add(northCeiling);

    const southCeiling = new THREE.Mesh(new THREE.PlaneGeometry(L + 0.8, slopeLen), interiorCeilingMat);
    southCeiling.position.set(L / 2, roofH + rise / 2 + 0.06, W * 0.75);
    southCeiling.rotation.x = Math.PI / 2 + slopeAngle;
    envGroup.add(southCeiling);

    // Ridge translucent daylight strip
    const ridgeSky = new THREE.Mesh(new THREE.PlaneGeometry(L * 0.88, Math.min(4.2, W * 0.12)), skylightMat);
    ridgeSky.position.set(L / 2, ridgeH - 0.06, W / 2);
    ridgeSky.rotation.x = Math.PI / 2;
    envGroup.add(ridgeSky);
  }

  // ─── 4. Multi-Story Walkable Administrative Office & Quality Lab Buildings ───
  const adminSpecs = getAdminBuildingsForFactory(L, W, H, zones);
  if (adminSpecs.length > 0) {
    const slabMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0x334155,
      emissiveIntensity: 0.18,
      roughness: 0.78,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    const officeWallMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65, metalness: 0.06, side: THREE.DoubleSide });
    const glassCurtainMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.1,
      metalness: 0.2,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
    });
    const mullionMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.7 });
    const deskWoodMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.62 });
    const monitorMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x38bdf8, emissiveIntensity: 0.4 });
    const stairMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6, metalness: 0.45 });

    for (const adm of adminSpecs) {
      const bLen = adm.maxX - adm.minX;
      const bWid = adm.maxZ - adm.minZ;
      const bCx = (adm.minX + adm.maxX) / 2;
      const bCz = (adm.minZ + adm.maxZ) / 2;
      const fh = adm.floorHeightM;

      for (let f = 0; f < adm.floors; f++) {
        const yFloor = f * fh;
        // Concrete floor slab for upper floors (leave stairwell cutout at stairMinX..stairMaxX on upper slabs visually)
        if (f > 0) {
          envGroup.add(createBoxPart(bLen, 0.22, bWid, slabMat, bCx, yFloor - 0.11, bCz, false));
          // Safety glass balcony guardrail along South panoramic front overlooking the hangar!
          envGroup.add(createBoxPart(bLen - 0.4, 1.05, 0.05, glassCurtainMat, bCx, yFloor + 0.55, adm.maxZ - 0.1, false));
          envGroup.add(createBoxPart(bLen, 0.07, 0.09, mullionMat, bCx, yFloor + 1.08, adm.maxZ - 0.1, false));
        }

        // Corner & bay structural mullions
        const colCount = Math.max(3, Math.round(bLen / 5.5));
        for (let ci = 0; ci <= colCount; ci++) {
          const cx = adm.minX + (ci / colCount) * bLen;
          envGroup.add(createBoxPart(0.2, fh, 0.2, mullionMat, cx, yFloor + fh / 2, adm.maxZ - 0.08, false));
          envGroup.add(createBoxPart(0.2, fh, 0.2, mullionMat, cx, yFloor + fh / 2, adm.minZ + 0.08, false));
        }
        // Full panoramic glass curtain window on upper floors facing the production floor (+Z)
        if (f > 0) {
          envGroup.add(createBoxPart(bLen - 0.2, fh - 0.25, 0.04, glassCurtainMat, bCx, yFloor + fh / 2, adm.maxZ - 0.04, false));
        } else {
          // Ground floor side walls with wide open entrance facing the hangar
          envGroup.add(createBoxPart(0.18, fh, bWid, officeWallMat, adm.minX + 0.09, yFloor + fh / 2, bCz, false));
          envGroup.add(createBoxPart(0.18, fh, bWid, officeWallMat, adm.maxX - 0.09, yFloor + fh / 2, bCz, false));
        }

        // Interior Office Furniture (Desks + Monitors + Conference Table on every floor!)
        const deskCount = Math.max(2, Math.min(5, Math.floor((bLen - 8) / 3.6)));
        for (let di = 0; di < deskCount; di++) {
          const dx = adm.minX + 8.5 + di * 3.4;
          if (dx > adm.maxX - 2.2) break;
          const dz = adm.minZ + bWid * 0.35;
          envGroup.add(createBoxPart(1.6, 0.06, 0.85, deskWoodMat, dx, yFloor + 0.76, dz, false));
          envGroup.add(createBoxPart(0.08, 0.74, 0.78, mullionMat, dx - 0.72, yFloor + 0.37, dz, false));
          envGroup.add(createBoxPart(0.08, 0.74, 0.78, mullionMat, dx + 0.72, yFloor + 0.37, dz, false));
          envGroup.add(createBoxPart(0.55, 0.34, 0.04, monitorMat, dx, yFloor + 1.02, dz - 0.18, false));
        }

        // Stepped walkable staircase connecting Floor f -> Floor f+1
        if (f < adm.floors - 1) {
          const stepsCount = 12;
          const sLen = adm.stairMaxX - adm.stairMinX;
          const sWid = adm.stairMaxZ - adm.stairMinZ;
          const sCz = (adm.stairMinZ + adm.stairMaxZ) / 2;
          const goingUpRight = f % 2 === 0;
          for (let st = 0; st < stepsCount; st++) {
            const frac = (st + 0.5) / stepsCount;
            const sx = goingUpRight
              ? adm.stairMinX + frac * sLen
              : adm.stairMaxX - frac * sLen;
            const sy = yFloor + ((st + 1) / stepsCount) * fh;
            envGroup.add(createBoxPart(sLen / stepsCount + 0.06, 0.16, sWid, stairMat, sx, sy - 0.08, sCz, false));
          }
          // Stair handrail
          const railLen = Math.hypot(sLen, fh);
          const railAngle = Math.atan2(fh, sLen);
          const rail = createBoxPart(railLen, 0.06, 0.06, safetyFrameMat, (adm.stairMinX + adm.stairMaxX) / 2, yFloor + fh / 2 + 0.95, adm.stairMaxZ - 0.05, false);
          rail.rotation.z = goingUpRight ? railAngle : -railAngle;
          envGroup.add(rail);
        }
      }

      // Roof cap of the Administrative Building
      const topY = adm.floors * fh;
      envGroup.add(createBoxPart(bLen + 0.4, 0.24, bWid + 0.4, slabMat, bCx, topY + 0.12, bCz, false));
    }
  }

  return envGroup;
}

/**
 * Builds 3D geometry for user-placed additional hangars (multi-hangar compound),
 * administrative offices, internal partition walls (sandwich panel steel / brick / glass / steel),
 * occupational safety steel crash barriers, and freight/passenger elevators.
 * All doorway openings match `walkCollision.ts` 1:1 so you can walk or drive a forklift right inside.
 */
export function buildFactoryStructuresGroup(
  structures: FactoryStructure[] | undefined,
  isDark: boolean,
  isWalkMode: boolean
): THREE.Group {
  const root = new THREE.Group();
  if (!structures || structures.length === 0) return root;

  const hangarWallMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x334155 : 0xdbe3ec,
    roughness: 0.68,
    metalness: 0.42,
    side: THREE.DoubleSide,
  });
  const hangarDadoMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x1e293b : 0x475569,
    roughness: 0.6,
    metalness: 0.35,
  });
  const hangarRoofMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x0f172a : 0x475569,
    roughness: 0.72,
    metalness: 0.46,
    side: THREE.DoubleSide,
  });
  const slabMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x334155 : 0xcbd5e1,
    roughness: 0.85,
    metalness: 0.08,
  });
  const sandwichMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.36,
    metalness: 0.48,
  });
  const sandwichRibMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.42,
    metalness: 0.62,
  });
  const brickMat = new THREE.MeshStandardMaterial({
    color: 0x9a3412,
    roughness: 0.9,
    metalness: 0.04,
  });
  const brickTrimMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.85,
    metalness: 0.08,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.1,
    metalness: 0.2,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.45,
    metalness: 0.78,
  });
  const mullionMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.4,
    metalness: 0.72,
  });
  const safetyYellowMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.35,
    metalness: 0.3,
  });
  const hazardBlackMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.55,
    metalness: 0.35,
  });
  const safetyFrameMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45 });
  const drumMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.65 });
  const elevatorDoorMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.24,
    metalness: 0.86,
  });
  const elevatorLedMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 1.4,
  });
  const officeWallMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.62,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const deskMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.62 });
  const monitorMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.45,
  });

  for (const s of structures) {
    if (s.visible === false) continue;
    const len = Math.max(0.2, s.lengthM || 2);
    const wid = Math.max(0.1, s.widthM || 0.2);
    const h = Math.max(0.5, s.heightM || 3);
    const g = new THREE.Group();
    g.name = `structure_${s.id}`;
    g.position.set(s.position.x, 0, s.position.z);
    g.rotation.y = -((s.rotationDeg || 0) * Math.PI) / 180;

    if (s.kind === 'partition_wall') {
      const mat = s.material || 'sandwich_panel';
      const wallMat =
        mat === 'brick'
          ? brickMat
          : mat === 'glass'
            ? glassMat
            : mat === 'steel'
              ? steelMat
              : sandwichMat;
      // Main wall body
      g.add(createBoxPart(len, h, wid, wallMat, 0, h / 2, 0, false));
      // Floor & top channels / trims (cleanly proud by 0.02m so zero Z-fighting)
      const trimMat = mat === 'brick' ? brickTrimMat : mullionMat;
      g.add(createBoxPart(len + 0.02, 0.12, wid + 0.04, trimMat, 0, 0.06, 0, false));
      g.add(createBoxPart(len + 0.02, 0.08, wid + 0.04, trimMat, 0, h - 0.04, 0, false));

      if (mat === 'sandwich_panel' || mat === 'glass' || mat === 'steel') {
        const ribStep = mat === 'glass' ? 1.8 : 1.15;
        const count = Math.max(1, Math.floor(len / ribStep));
        const seamMat = mat === 'sandwich_panel' ? sandwichRibMat : mullionMat;
        for (let i = 0; i <= count; i++) {
          const rx = -len / 2 + (i / count) * len;
          g.add(createBoxPart(0.05, h - 0.14, wid + 0.03, seamMat, rx, h / 2, 0, false));
        }
      }
    } else if (s.kind === 'safety_barrier') {
      const railH = Math.min(1.6, Math.max(0.75, h));
      const postCount = Math.max(2, Math.round(len / 1.6) + 1);
      // Heavy vertical anchor posts + baseplates
      for (let i = 0; i < postCount; i++) {
        const px = -len / 2 + (i / (postCount - 1)) * len;
        g.add(createBoxPart(0.1, railH, 0.1, safetyYellowMat, px, railH / 2, 0, false));
        g.add(createBoxPart(0.22, 0.04, 0.22, hazardBlackMat, px, 0.02, 0, false));
        // Black hazard band on each post
        g.add(createBoxPart(0.11, 0.16, 0.11, hazardBlackMat, px, railH * 0.78, 0, false));
      }
      // Double Armco horizontal steel guardrails
      g.add(createBoxPart(len, 0.16, Math.max(0.08, wid * 0.45), safetyYellowMat, 0, railH * 0.72, 0, false));
      g.add(createBoxPart(len, 0.14, Math.max(0.08, wid * 0.45), safetyYellowMat, 0, railH * 0.34, 0, false));
      // Protective end bollards
      g.add(createCylinderPart(0.085, 0.095, railH + 0.08, safetyYellowMat, -len / 2, (railH + 0.08) / 2, 0, 0, 0, 10));
      g.add(createCylinderPart(0.085, 0.095, railH + 0.08, safetyYellowMat, len / 2, (railH + 0.08) / 2, 0, 0, 0, 10));
    } else if (s.kind === 'elevator') {
      const floors = Math.max(2, Math.min(6, Math.round(s.floors || 2)));
      const shaftH = Math.max(h, floors * 3.4);
      const doorSide = s.doorSide || 'south';
      const wt = 0.18;
      // Structural steel corner columns
      for (const sx of [-len / 2 + 0.1, len / 2 - 0.1]) {
        for (const sz of [-wid / 2 + 0.1, wid / 2 - 0.1]) {
          g.add(createBoxPart(0.2, shaftH, 0.2, mullionMat, sx, shaftH / 2, sz, false));
        }
      }
      // Shaft enclosure walls (glass observation pane + steel backing)
      const backWallMat = steelMat;
      if (doorSide !== 'north') g.add(createBoxPart(len - 0.2, shaftH, wt, backWallMat, 0, shaftH / 2, -wid / 2 + wt / 2, false));
      if (doorSide !== 'south') g.add(createBoxPart(len - 0.2, shaftH, wt, backWallMat, 0, shaftH / 2, wid / 2 - wt / 2, false));
      if (doorSide !== 'west') g.add(createBoxPart(wt, shaftH, wid - 0.2, glassMat, -len / 2 + wt / 2, shaftH / 2, 0, false));
      if (doorSide !== 'east') g.add(createBoxPart(wt, shaftH, wid - 0.2, glassMat, len / 2 - wt / 2, shaftH / 2, 0, false));

      // Elevator sliding steel doors & floor display on every floor landing
      const doorW = Math.min(len, wid) * 0.62;
      const doorH = 2.25;
      for (let f = 0; f < floors; f++) {
        const fy = f * 3.4;
        const doorFrame = new THREE.Group();
        doorFrame.position.set(0, fy, 0);
        if (doorSide === 'south') {
          doorFrame.position.z = wid / 2 - 0.08;
        } else if (doorSide === 'north') {
          doorFrame.position.z = -wid / 2 + 0.08;
          doorFrame.rotation.y = Math.PI;
        } else if (doorSide === 'east') {
          doorFrame.position.x = len / 2 - 0.08;
          doorFrame.rotation.y = Math.PI / 2;
        } else {
          doorFrame.position.x = -len / 2 + 0.08;
          doorFrame.rotation.y = -Math.PI / 2;
        }
        // Brushed steel left/right sliding leaves with crisp center seam
        doorFrame.add(createBoxPart(doorW * 0.48, doorH, 0.06, elevatorDoorMat, -doorW * 0.25, doorH / 2, 0.02, false));
        doorFrame.add(createBoxPart(doorW * 0.48, doorH, 0.06, elevatorDoorMat, doorW * 0.25, doorH / 2, 0.02, false));
        // Dark header & digital floor indicator
        doorFrame.add(createBoxPart(doorW + 0.36, 0.36, 0.14, mullionMat, 0, doorH + 0.18, 0.03, false));
        doorFrame.add(createBoxPart(0.32, 0.14, 0.04, elevatorLedMat, 0, doorH + 0.18, 0.11, false));
        // Upper shaft fascia between floors
        if (3.4 - doorH - 0.36 > 0.08) {
          const upperH = 3.4 - doorH - 0.36;
          doorFrame.add(createBoxPart(len - 0.2, upperH, 0.14, steelMat, 0, doorH + 0.36 + upperH / 2, 0, false));
        }
        g.add(doorFrame);
      }
      // Rooftop hoist machine housing
      g.add(createBoxPart(len + 0.2, 0.25, wid + 0.2, mullionMat, 0, shaftH + 0.12, 0, false));
      g.add(createBoxPart(len * 0.72, 1.1, wid * 0.72, steelMat, 0, shaftH + 0.8, 0, false));
    } else if (s.kind === 'office_room') {
      const floors = Math.max(1, Math.min(4, Math.round(s.floors || 1)));
      const floorH = Math.max(2.6, Math.min(4.2, h / floors));
      const totalH = floorH * floors;
      const doorSide = s.doorSide || 'south';
      const doorW = Math.min(Math.max(1.0, s.doorWidthM || 1.6), Math.min(len, wid) - 0.8);
      const wt = 0.16;
      const wallMat = s.material === 'sandwich_panel' ? sandwichMat : s.material === 'brick' ? brickMat : officeWallMat;

      // Floor slab
      g.add(createBoxPart(len, 0.12, wid, slabMat, 0, 0.06, 0, false));

      const addOfficeWall = (side: 'north' | 'south' | 'east' | 'west') => {
        const isX = side === 'north' || side === 'south';
        const span = isX ? len : wid;
        const fixed = side === 'north' ? -wid / 2 + wt / 2 : side === 'south' ? wid / 2 - wt / 2 : side === 'west' ? -len / 2 + wt / 2 : len / 2 - wt / 2;
        const hasDoor = side === doorSide;
        if (!hasDoor) {
          // Solid lower wall + panoramic glass window strip + upper lintel
          if (isX) {
            g.add(createBoxPart(span, 1.0, wt, wallMat, 0, 0.5, fixed, false));
            g.add(createBoxPart(span - 0.3, totalH - 1.4, 0.05, glassMat, 0, 1.0 + (totalH - 1.4) / 2, fixed, false));
            g.add(createBoxPart(span, 0.4, wt, mullionMat, 0, totalH - 0.2, fixed, false));
          } else {
            g.add(createBoxPart(wt, 1.0, span, wallMat, fixed, 0.5, 0, false));
            g.add(createBoxPart(0.05, totalH - 1.4, span - 0.3, glassMat, fixed, 1.0 + (totalH - 1.4) / 2, 0, false));
            g.add(createBoxPart(wt, 0.4, span, mullionMat, fixed, totalH - 0.2, 0, false));
          }
        } else {
          const seg = Math.max(0.2, (span - doorW) / 2);
          const doorH = Math.min(floorH - 0.35, 2.35);
          if (isX) {
            g.add(createBoxPart(seg, totalH, wt, wallMat, -span / 2 + seg / 2, totalH / 2, fixed, false));
            g.add(createBoxPart(seg, totalH, wt, wallMat, span / 2 - seg / 2, totalH / 2, fixed, false));
            g.add(createBoxPart(doorW, totalH - doorH, wt, mullionMat, 0, doorH + (totalH - doorH) / 2, fixed, false));
          } else {
            g.add(createBoxPart(wt, totalH, seg, wallMat, fixed, totalH / 2, -span / 2 + seg / 2, false));
            g.add(createBoxPart(wt, totalH, seg, wallMat, fixed, totalH / 2, span / 2 - seg / 2, false));
            g.add(createBoxPart(wt, totalH - doorH, doorW, mullionMat, fixed, doorH + (totalH - doorH) / 2, 0, false));
          }
        }
      };

      addOfficeWall('north');
      addOfficeWall('south');
      addOfficeWall('west');
      addOfficeWall('east');

      // Upper floor slabs & roof cap
      for (let f = 1; f <= floors; f++) {
        g.add(createBoxPart(len + 0.16, 0.16, wid + 0.16, slabMat, 0, f * floorH, 0, false));
      }

      // Desks + monitors inside the office
      const deskCols = Math.max(1, Math.min(4, Math.floor((len - 1.4) / 2.6)));
      for (let di = 0; di < deskCols; di++) {
        const dx = -len / 2 + 1.4 + di * 2.4;
        if (dx > len / 2 - 1.0) break;
        g.add(createBoxPart(1.5, 0.06, 0.78, deskMat, dx, 0.76, -wid * 0.12, false));
        g.add(createBoxPart(0.08, 0.74, 0.72, mullionMat, dx - 0.68, 0.37, -wid * 0.12, false));
        g.add(createBoxPart(0.08, 0.74, 0.72, mullionMat, dx + 0.68, 0.37, -wid * 0.12, false));
        g.add(createBoxPart(0.52, 0.32, 0.04, monitorMat, dx, 1.0, -wid * 0.12 - 0.18, false));
      }
    } else if (s.kind === 'hangar') {
      // Full additional industrial hangar inside the compound!
      const doorSide = s.doorSide || 'south';
      const doorW = Math.min(Math.max(2.5, s.doorWidthM || 6.0), Math.min(len, wid) - 1.4);
      const gateH = Math.min(h - 0.8, 4.8);

      // Concrete hangar floor slab
      g.add(createBoxPart(len, 0.14, wid, slabMat, 0, -0.05, 0, false));

      // Local-origin helper group shifted by (-len/2, 0, -wid/2) so addWallWithOpenGates uses 0..len / 0..wid coordinates
      const shell = new THREE.Group();
      shell.position.set(-len / 2, 0, -wid / 2);
      const makeGate = (side: 'north' | 'south' | 'east' | 'west') =>
        side === doorSide
          ? [{ center: (side === 'north' || side === 'south' ? len : wid) / 2, width: doorW, height: gateH }]
          : [];

      addWallWithOpenGates(shell, len, h, 0.22, hangarWallMat, hangarDadoMat, safetyFrameMat, drumMat, makeGate('north'), 'x', 0.11, 0.14);
      addWallWithOpenGates(shell, len, h, 0.22, hangarWallMat, hangarDadoMat, safetyFrameMat, drumMat, makeGate('south'), 'x', wid - 0.11, -0.14);
      addWallWithOpenGates(shell, wid, h, 0.22, hangarWallMat, hangarDadoMat, safetyFrameMat, drumMat, makeGate('west'), 'z', 0.11, 0.14);
      addWallWithOpenGates(shell, wid, h, 0.22, hangarWallMat, hangarDadoMat, safetyFrameMat, drumMat, makeGate('east'), 'z', len - 0.11, -0.14);
      g.add(shell);

      // Steel perimeter columns + pitched corrugated roof (visible in both orbit and walk/drive mode!)
      const rise = Math.min(3.2, Math.max(1.4, wid * 0.08));
      const halfSpan = wid / 2 + 0.4;
      const slopeLen = Math.hypot(halfSpan, rise);
      const slopeAngle = Math.atan2(rise, halfSpan);
      const roofOpacity = isWalkMode ? 1.0 : 0.88;
      const localRoofMat = isWalkMode
        ? hangarRoofMat
        : new THREE.MeshStandardMaterial({
            color: isDark ? 0x1e293b : 0x64748b,
            roughness: 0.72,
            metalness: 0.42,
            transparent: true,
            opacity: roofOpacity,
            side: THREE.DoubleSide,
          });
      const northRoof = new THREE.Mesh(new THREE.PlaneGeometry(len + 0.8, slopeLen), localRoofMat);
      northRoof.position.set(0, h + rise / 2 + 0.12, -wid * 0.25);
      northRoof.rotation.x = -Math.PI / 2 - slopeAngle;
      g.add(northRoof);

      const southRoof = new THREE.Mesh(new THREE.PlaneGeometry(len + 0.8, slopeLen), localRoofMat);
      southRoof.position.set(0, h + rise / 2 + 0.12, wid * 0.25);
      southRoof.rotation.x = -Math.PI / 2 + slopeAngle;
      g.add(southRoof);

      if (isWalkMode) {
        const innerCeilMat = new THREE.MeshStandardMaterial({
          color: isDark ? 0x475569 : 0xe2e8f0,
          emissive: isDark ? 0x1e293b : 0x475569,
          emissiveIntensity: 0.35,
          roughness: 0.88,
          metalness: 0.05,
          side: THREE.DoubleSide,
        });
        const innerNorth = new THREE.Mesh(new THREE.PlaneGeometry(len + 0.6, slopeLen), innerCeilMat);
        innerNorth.position.set(0, h + rise / 2 + 0.02, -wid * 0.25);
        innerNorth.rotation.x = Math.PI / 2 - slopeAngle;
        g.add(innerNorth);

        const innerSouth = new THREE.Mesh(new THREE.PlaneGeometry(len + 0.6, slopeLen), innerCeilMat);
        innerSouth.position.set(0, h + rise / 2 + 0.02, wid * 0.25);
        innerSouth.rotation.x = Math.PI / 2 + slopeAngle;
        g.add(innerSouth);
      }

      // Gable end triangles filled with truss tie-beams
      const trussCount = Math.max(2, Math.min(8, Math.round(len / 6)));
      for (let ti = 0; ti <= trussCount; ti++) {
        const tx = -len / 2 + (ti / trussCount) * len;
        g.add(createBoxPart(0.24, h, 0.24, mullionMat, tx, h / 2, -wid / 2 + 0.2, false));
        g.add(createBoxPart(0.24, h, 0.24, mullionMat, tx, h / 2, wid / 2 - 0.2, false));
        g.add(createBoxPart(0.18, 0.22, wid - 0.4, mullionMat, tx, h - 0.14, 0, false));
      }
    }

    root.add(g);
  }

  return root;
}

export function disposeThreeObject(root: THREE.Object3D): void {
  root.traverse((child) => {
    const anyChild = child as THREE.Mesh | THREE.Line;
    if ((anyChild as THREE.Mesh).isMesh || (anyChild as THREE.Line).isLine) {
      if (!anyChild.geometry?.userData?.sharedGlbAsset) {
        anyChild.geometry?.dispose();
      }
      if (Array.isArray(anyChild.material)) {
        anyChild.material.forEach((m) => {
          if (!m.userData?.sharedGlbAsset) m.dispose();
        });
      } else if (anyChild.material && !anyChild.material.userData?.sharedGlbAsset) {
        anyChild.material.dispose();
      }
    }
  });
}
