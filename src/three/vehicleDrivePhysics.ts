import * as THREE from 'three';
import { FactorySpec, LayoutObject } from '../types/project';
import {
  findSafeWalkSpawn,
  getResolvedWallOpenings,
  getSiteCompoundBounds,
  resolveWalkCollision,
} from './walkCollision';

export type ImmersiveDriveMode = 'walk' | 'forklift' | 'semi_trailer';
export type VehicleCameraView = 'cab' | 'chase';

export interface VehicleDriveInput {
  throttle: number; // -1 (reverse/brake) .. +1 (forward)
  steer: number; // -1 (left) .. +1 (right)
  handbrake?: boolean;
  forkDelta?: number; // -1 (lower) .. +1 (raise)
}

export interface VehicleDriveState {
  mode: 'forklift' | 'semi_trailer';
  x: number;
  z: number;
  yaw: number; // radians; forward vector = (-sin(yaw), -cos(yaw)) matching Three.js camera yaw!
  speedMps: number;
  steerAngleRad: number;
  forkHeightM: number; // forklift mast carriage elevation (0.08..3.4 m)
  trailerYaw: number; // semi-trailer absolute yaw (radians)
  articulationDeg: number; // signed angle between tractor and trailer (-78..+78 deg)
  collided: boolean;
  nearestDockDistM: number | null;
  nearestDockLabel: string | null;
}

export const FORKLIFT_COLLISION_RADIUS_M = 0.72;
export const FORKLIFT_WHEELBASE_M = 1.65;
export const FORKLIFT_MIN_FORK_M = 0.08;
export const FORKLIFT_MAX_FORK_M = 3.4;

export const TRUCK_COLLISION_RADIUS_M = 1.35;
export const TRUCK_WHEELBASE_M = 4.2;
export const TRUCK_HITCH_LENGTH_M = 9.5;
export const TRUCK_MAX_ARTICULATION_RAD = (78 * Math.PI) / 180;

function normalizeAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Forward direction unit vector matching Three.js camera YXZ convention:
 * yaw = 0 faces -Z; yaw = +PI/2 faces -X; yaw = -PI/2 faces +X.
 */
export function forwardVectorFromYaw(yaw: number): { fx: number; fz: number } {
  return { fx: -Math.sin(yaw), fz: -Math.cos(yaw) };
}

/**
 * Computes distance and label of the closest loading bay or hangar gate
 * so a truck/forklift driver can test dock approach & backing alignment.
 */
export function computeNearestLoadingDock(
  x: number,
  z: number,
  factory: FactorySpec
): { distM: number | null; label: string | null } {
  const fL = Math.max(4, Math.min(600, factory.lengthM || 30));
  const fW = Math.max(4, Math.min(400, factory.widthM || 20));
  const targets: Array<{ x: number; z: number; label: string }> = [];

  for (const op of factory.openings ?? []) {
    if (op.type !== 'loading_bay' && op.type !== 'main_entrance' && op.type !== 'door') continue;
    const mid = op.offsetM + op.widthM * 0.5;
    if (op.wall === 'north') targets.push({ x: mid, z: 0, label: op.label || 'North Gate' });
    else if (op.wall === 'south') targets.push({ x: mid, z: fW, label: op.label || 'South Dock' });
    else if (op.wall === 'west') targets.push({ x: 0, z: mid, label: op.label || 'West Gate' });
    else if (op.wall === 'east') targets.push({ x: fL, z: mid, label: op.label || 'East Dock' });
  }

  for (const st of factory.structures ?? []) {
    if (st.visible === false || st.kind !== 'hangar') continue;
    const rad = ((st.rotationDeg || 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const side = st.doorSide || 'south';
    let lx = 0;
    let lz = st.widthM * 0.5;
    if (side === 'north') lz = -st.widthM * 0.5;
    else if (side === 'west') { lx = -st.lengthM * 0.5; lz = 0; }
    else if (side === 'east') { lx = st.lengthM * 0.5; lz = 0; }
    targets.push({
      x: st.position.x + lx * cos - lz * sin,
      z: st.position.z + lx * sin + lz * cos,
      label: `${st.name} Gate`,
    });
  }

  if (targets.length === 0) return { distM: null, label: null };
  let bestDist = Infinity;
  let bestLabel: string | null = null;
  for (const t of targets) {
    const d = Math.hypot(t.x - x, t.z - z);
    if (d < bestDist) {
      bestDist = d;
      bestLabel = t.label;
    }
  }
  return { distM: Number(bestDist.toFixed(1)), label: bestLabel };
}

/**
 * Finds a clean, collision-free spawn pose for the chosen vehicle.
 * - Forklift spawns on an open aisle inside the main factory hall.
 * - Articulated Semi-Trailer spawns on the outdoor south/east logistics ring road
 *   aligned parallel to the loading yard inside the compound perimeter fence.
 */
export function findSafeVehicleSpawn(
  mode: 'forklift' | 'semi_trailer',
  factory: FactorySpec,
  layoutObjects: LayoutObject[],
  preferredX?: number,
  preferredZ?: number
): VehicleDriveState {
  const fL = Math.max(4, Math.min(600, factory.lengthM || 30));
  const fW = Math.max(4, Math.min(400, factory.widthM || 20));

  if (mode === 'forklift') {
    const candidates =
      preferredX !== undefined && preferredZ !== undefined
        ? [{ x: preferredX, z: preferredZ }]
        : [
            { x: Math.min(fL * 0.2, 5.0), z: Math.max(2.2, fW - 2.6) },
            { x: Math.min(fL * 0.2, 5.0), z: Math.min(fW - 2.2, 2.6) },
            { x: Math.min(fL * 0.5, 10.0), z: Math.max(2.2, fW - 2.6) },
            { x: Math.min(fL * 0.25, 8.0), z: fW * 0.5 },
          ];
    let bestSpawn = findSafeWalkSpawn(
      candidates[0].x,
      candidates[0].z,
      factory,
      layoutObjects,
      FORKLIFT_COLLISION_RADIUS_M + 0.12
    );
    let bestYaw = -Math.PI / 2;
    let bestRunway = -1;
    const probeYaws = [-Math.PI / 2, Math.PI / 2, 0, Math.PI];

    for (const c of candidates) {
      const safe = findSafeWalkSpawn(c.x, c.z, factory, layoutObjects, FORKLIFT_COLLISION_RADIUS_M + 0.12);
      for (const py of probeYaws) {
        const { fx, fz } = forwardVectorFromYaw(py);
        let clearDist = 0;
        let px = safe.x;
        let pz = safe.z;
        for (let step = 1; step <= 6; step++) {
          const probe = resolveWalkCollision({
            prevX: px,
            prevZ: pz,
            targetX: px + fx * 1.0,
            targetZ: pz + fz * 1.0,
            currentFloor: 1,
            factory,
            layoutObjects,
            radius: FORKLIFT_COLLISION_RADIUS_M + 0.08,
          });
          if (probe.collided) break;
          px = probe.x;
          pz = probe.z;
          clearDist = step;
        }
        if (clearDist > bestRunway) {
          bestRunway = clearDist;
          bestSpawn = safe;
          bestYaw = py;
        }
      }
      if (bestRunway >= 6) break;
    }

    const dock = computeNearestLoadingDock(bestSpawn.x, bestSpawn.z, factory);
    return {
      mode: 'forklift',
      x: bestSpawn.x,
      z: bestSpawn.z,
      yaw: bestYaw,
      speedMps: 0,
      steerAngleRad: 0,
      forkHeightM: 0.22,
      trailerYaw: bestYaw,
      articulationDeg: 0,
      collided: false,
      nearestDockDistM: dock.distM,
      nearestDockLabel: dock.label,
    };
  }

  // Articulated Semi-Trailer: spawn outside on the wide south yard apron facing +X (yaw = -PI/2)
  // so the 13.6m trailer sits cleanly on the ring road parallel to the south loading bays.
  const bounds = getSiteCompoundBounds(factory);
  const gates = getResolvedWallOpenings(factory);
  const southDockCenter = gates.south.length > 0 ? (gates.south[0].start + gates.south[0].end) * 0.5 : fL * 0.5;
  const yardZ = Math.min(bounds.maxZ - 4.5, fW + Math.max(10.5, Math.min(18, (bounds.maxZ - fW) * 0.55)));
  const spawnX = Math.max(bounds.minX + 16, Math.min(bounds.maxX - 8, southDockCenter + 4));
  const yaw = -Math.PI / 2; // facing +X
  const dock = computeNearestLoadingDock(spawnX, yardZ, factory);

  return {
    mode: 'semi_trailer',
    x: spawnX,
    z: yardZ,
    yaw,
    speedMps: 0,
    steerAngleRad: 0,
    forkHeightM: 0,
    trailerYaw: yaw,
    articulationDeg: 0,
    collided: false,
    nearestDockDistM: dock.distM,
    nearestDockLabel: dock.label,
  };
}

/**
 * Steps diesel forklift Ackermann kinematics + hydraulic fork lift + collision sliding.
 */
export function stepForkliftDrive(
  prev: VehicleDriveState,
  input: VehicleDriveInput,
  rawDt: number,
  factory: FactorySpec,
  layoutObjects: LayoutObject[],
  hasWalls = true
): VehicleDriveState {
  const dt = Math.min(0.06, Math.max(0.001, rawDt));
  const fL = Math.max(4, Math.min(600, factory.lengthM || 30));
  const fW = Math.max(4, Math.min(400, factory.widthM || 20));
  const isInsideMainHall = prev.x >= 0 && prev.x <= fL && prev.z >= 0 && prev.z <= fW;

  // Higher speed outdoors in the yard, brisk but controlled indoors
  const maxFwd = isInsideMainHall ? 5.5 : 8.5;
  const maxRev = -3.2;
  const accel = 7.2;
  const brakeDecel = 14.0;
  const coastDrag = 4.5;

  let speed = prev.speedMps;
  if (input.handbrake) {
    const sgn = Math.sign(speed);
    speed = Math.max(0, Math.abs(speed) - brakeDecel * 1.4 * dt) * sgn;
  } else if (Math.abs(input.throttle) > 0.04) {
    const braking = speed * input.throttle < -0.05;
    speed += input.throttle * (braking ? brakeDecel : accel) * dt;
  } else {
    const sgn = Math.sign(speed);
    speed = Math.max(0, Math.abs(speed) - coastDrag * dt) * sgn;
  }
  speed = Math.max(maxRev, Math.min(maxFwd, speed));

  // Smooth steering wheel response (tight forklift turning circle: ±47 deg)
  const maxSteer = 0.82;
  const targetSteer = -Math.max(-1, Math.min(1, input.steer)) * maxSteer;
  const steerLerp = Math.min(1, dt * 8.5);
  const steerAngle = prev.steerAngleRad + (targetSteer - prev.steerAngleRad) * steerLerp;

  // Bicycle/Ackermann yaw integration
  const yawRate = (speed / FORKLIFT_WHEELBASE_M) * Math.tan(steerAngle);
  const nextYaw = normalizeAngle(prev.yaw + yawRate * dt);
  const { fx, fz } = forwardVectorFromYaw(nextYaw);
  const candX = prev.x + fx * speed * dt;
  const candZ = prev.z + fz * speed * dt;

  const col = resolveWalkCollision({
    prevX: prev.x,
    prevZ: prev.z,
    targetX: candX,
    targetZ: candZ,
    currentFloor: 1,
    factory,
    layoutObjects,
    radius: FORKLIFT_COLLISION_RADIUS_M,
    hasWalls,
  });

  // Dampen speed smoothly on frontal collision while preserving lateral slide
  const movedDist = Math.hypot(col.x - prev.x, col.z - prev.z);
  const expectedDist = Math.abs(speed * dt);
  if (col.collided && expectedDist > 1e-4 && movedDist < expectedDist * 0.45) {
    speed *= 0.4;
  }

  // Hydraulic fork mast lift (Q/E)
  const forkHeightM = Math.max(
    FORKLIFT_MIN_FORK_M,
    Math.min(FORKLIFT_MAX_FORK_M, prev.forkHeightM + (input.forkDelta ?? 0) * 1.35 * dt)
  );

  const dock = computeNearestLoadingDock(col.x, col.z, factory);
  return {
    ...prev,
    mode: 'forklift',
    x: col.x,
    z: col.z,
    yaw: nextYaw,
    speedMps: speed,
    steerAngleRad: steerAngle,
    forkHeightM,
    trailerYaw: nextYaw,
    articulationDeg: 0,
    collided: col.collided,
    nearestDockDistM: dock.distM,
    nearestDockLabel: dock.label,
  };
}

/**
 * Steps articulated tractor + 13.6m semi-trailer hitch kinematics with collision & dock clearance readout.
 */
export function stepSemiTrailerDrive(
  prev: VehicleDriveState,
  input: VehicleDriveInput,
  rawDt: number,
  factory: FactorySpec,
  layoutObjects: LayoutObject[],
  hasWalls = true
): VehicleDriveState {
  const dt = Math.min(0.06, Math.max(0.001, rawDt));
  const maxFwd = 11.2; // ~40 km/h in factory compound
  const maxRev = -3.4; // controlled reversing into loading bays
  const accel = 4.6;
  const brakeDecel = 11.5;
  const coastDrag = 2.6;

  let speed = prev.speedMps;
  if (input.handbrake) {
    const sgn = Math.sign(speed);
    speed = Math.max(0, Math.abs(speed) - brakeDecel * 1.5 * dt) * sgn;
  } else if (Math.abs(input.throttle) > 0.04) {
    const braking = speed * input.throttle < -0.05;
    speed += input.throttle * (braking ? brakeDecel : accel) * dt;
  } else {
    const sgn = Math.sign(speed);
    speed = Math.max(0, Math.abs(speed) - coastDrag * dt) * sgn;
  }
  speed = Math.max(maxRev, Math.min(maxFwd, speed));

  // Heavy tractor steering (±36 deg)
  const maxSteer = 0.62;
  const targetSteer = -Math.max(-1, Math.min(1, input.steer)) * maxSteer;
  const steerLerp = Math.min(1, dt * 6.0);
  const steerAngle = prev.steerAngleRad + (targetSteer - prev.steerAngleRad) * steerLerp;

  const tractorYawRate = (speed / TRUCK_WHEELBASE_M) * Math.tan(steerAngle);
  const nextYaw = normalizeAngle(prev.yaw + tractorYawRate * dt);
  const { fx, fz } = forwardVectorFromYaw(nextYaw);
  const candX = prev.x + fx * speed * dt;
  const candZ = prev.z + fz * speed * dt;

  const col = resolveWalkCollision({
    prevX: prev.x,
    prevZ: prev.z,
    targetX: candX,
    targetZ: candZ,
    currentFloor: 1,
    factory,
    layoutObjects,
    radius: TRUCK_COLLISION_RADIUS_M,
    hasWalls,
  });

  const movedDist = Math.hypot(col.x - prev.x, col.z - prev.z);
  const expectedDist = Math.abs(speed * dt);
  const actualSignedSpeed = expectedDist > 1e-5 ? Math.sign(speed) * (movedDist / dt) : 0;
  if (col.collided && expectedDist > 1e-4 && movedDist < expectedDist * 0.4) {
    speed *= 0.25;
  }

  // Exact articulated fifth-wheel trailer hitch kinematics:
  // d(trailerYaw)/dt = (v / L_hitch) * sin(tractorYaw - trailerYaw)
  const hitchDiff = normalizeAngle(nextYaw - prev.trailerYaw);
  const trailerYawRate = (actualSignedSpeed / TRUCK_HITCH_LENGTH_M) * Math.sin(hitchDiff);
  let nextTrailerYaw = normalizeAngle(prev.trailerYaw + trailerYawRate * dt);

  // Clamp articulation angle to ±78° so the trailer cannot jackknife-invert through the cab
  let rel = normalizeAngle(nextYaw - nextTrailerYaw);
  if (Math.abs(rel) > TRUCK_MAX_ARTICULATION_RAD) {
    rel = Math.sign(rel) * TRUCK_MAX_ARTICULATION_RAD;
    nextTrailerYaw = normalizeAngle(nextYaw - rel);
  }

  // Also check trailer rear axle collision against walls/compound fence
  const trFwd = forwardVectorFromYaw(nextTrailerYaw);
  const hitchX = col.x - fx * 1.4;
  const hitchZ = col.z - fz * 1.4;
  const prevTrFwd = forwardVectorFromYaw(prev.trailerYaw);
  const prevHitchX = prev.x - forwardVectorFromYaw(prev.yaw).fx * 1.4;
  const prevHitchZ = prev.z - forwardVectorFromYaw(prev.yaw).fz * 1.4;
  const rearPrevX = prevHitchX - prevTrFwd.fx * TRUCK_HITCH_LENGTH_M;
  const rearPrevZ = prevHitchZ - prevTrFwd.fz * TRUCK_HITCH_LENGTH_M;
  const rearCandX = hitchX - trFwd.fx * TRUCK_HITCH_LENGTH_M;
  const rearCandZ = hitchZ - trFwd.fz * TRUCK_HITCH_LENGTH_M;

  const rearCol = resolveWalkCollision({
    prevX: rearPrevX,
    prevZ: rearPrevZ,
    targetX: rearCandX,
    targetZ: rearCandZ,
    currentFloor: 1,
    factory,
    layoutObjects,
    radius: 1.25,
    hasWalls,
  });

  if (rearCol.collided) {
    const pushDx = rearCol.x - rearCandX;
    const pushDz = rearCol.z - rearCandZ;
    if (Math.hypot(pushDx, pushDz) > 0.08) {
      // Gently pivot trailer away from the obstacle
      const desiredTrailerYaw = Math.atan2(-(hitchX - rearCol.x), -(hitchZ - rearCol.z));
      const clampedRel = Math.max(
        -TRUCK_MAX_ARTICULATION_RAD,
        Math.min(TRUCK_MAX_ARTICULATION_RAD, normalizeAngle(nextYaw - desiredTrailerYaw))
      );
      nextTrailerYaw = normalizeAngle(nextYaw - clampedRel);
      rel = clampedRel;
    }
  }

  const dock = computeNearestLoadingDock(col.x, col.z, factory);
  return {
    ...prev,
    mode: 'semi_trailer',
    x: col.x,
    z: col.z,
    yaw: nextYaw,
    speedMps: speed,
    steerAngleRad: steerAngle,
    forkHeightM: 0,
    trailerYaw: nextTrailerYaw,
    articulationDeg: Number(((rel * 180) / Math.PI).toFixed(1)),
    collided: col.collided || rearCol.collided,
    nearestDockDistM: dock.distM,
    nearestDockLabel: dock.label,
  };
}

// ─── Procedural 3D Drivable Vehicle Meshes ──────────────────────────────────────

function makeBox(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function makeWheel(radius: number, width: number, x: number, y: number, z: number, tireMat: THREE.Material, rimMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 16), tireMat);
  tire.rotation.z = Math.PI / 2;
  g.add(tire);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.02, 12), rimMat);
  rim.rotation.z = Math.PI / 2;
  g.add(rim);
  return g;
}

export interface DrivableForkliftRig {
  root: THREE.Group;
  carriage: THREE.Group;
  steeringWheel: THREE.Group;
  beacon: THREE.Mesh;
}

/**
 * Complete realistic 3D Diesel Forklift oriented along -Z (forward = -Z) so `root.rotation.y = state.yaw`.
 */
export function buildDrivableForkliftRig(): DrivableForkliftRig {
  const root = new THREE.Group();
  root.name = 'drivable_forklift';

  const bodyYellow = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.36, metalness: 0.38 });
  const counterweightMat = new THREE.MeshStandardMaterial({ color: 0xca8a04, roughness: 0.48, metalness: 0.45 });
  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.72 });
  const forkSteel = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.85 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.7 });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    emissive: 0xf97316,
    emissiveIntensity: 1.5,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef9c3,
    emissive: 0xfef08a,
    emissiveIntensity: 1.6,
  });

  // Main diesel chassis & heavy rear counterweight (+Z = rear, -Z = front)
  root.add(makeBox(1.18, 0.56, 1.95, bodyYellow, 0, 0.52, 0.1));
  root.add(makeBox(1.22, 0.68, 0.52, counterweightMat, 0, 0.66, 0.96));
  // Diesel exhaust pipe & side engine louvers
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 1.15, 10), darkSteel);
  exhaust.position.set(0.46, 1.38, 0.92);
  root.add(exhaust);

  // Operator seat & dashboard console
  root.add(makeBox(0.48, 0.14, 0.46, seatMat, 0, 0.92, 0.25));
  root.add(makeBox(0.48, 0.52, 0.1, seatMat, 0, 1.2, 0.46));
  root.add(makeBox(0.86, 0.42, 0.34, darkSteel, 0, 1.0, -0.58));

  // Rotating steering column & wheel
  const steeringWheel = new THREE.Group();
  steeringWheel.position.set(0, 1.24, -0.44);
  steeringWheel.rotation.x = 0.55;
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.36, 10), darkSteel);
  col.position.set(0, -0.16, 0);
  steeringWheel.add(col);
  const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.025, 10, 20), seatMat);
  wheelRing.rotation.x = Math.PI / 2;
  steeringWheel.add(wheelRing);
  steeringWheel.add(makeBox(0.32, 0.025, 0.04, darkSteel, 0, 0, 0));
  root.add(steeringWheel);

  // ROPS overhead roll-cage pillars & safety roof bars
  for (const sx of [-0.54, 0.54]) {
    root.add(makeBox(0.07, 1.38, 0.07, darkSteel, sx, 1.48, -0.58));
    root.add(makeBox(0.07, 1.38, 0.07, darkSteel, sx, 1.48, 0.66));
    root.add(makeBox(0.07, 0.07, 1.32, darkSteel, sx, 2.15, 0.04));
  }
  for (let bz = -0.52; bz <= 0.6; bz += 0.28) {
    root.add(makeBox(1.12, 0.04, 0.05, darkSteel, 0, 2.15, bz));
  }

  // Flashing orange warning beacon + front LED headlights
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.14, 12), beaconMat);
  beacon.position.set(0, 2.25, 0.56);
  root.add(beacon);
  root.add(makeBox(0.14, 0.1, 0.08, headlightMat, -0.42, 1.98, -0.62));
  root.add(makeBox(0.14, 0.1, 0.08, headlightMat, 0.42, 1.98, -0.62));

  // Heavy industrial pneumatic wheels (larger drive wheels in front, smaller steer wheels in back)
  root.add(makeWheel(0.34, 0.24, -0.62, 0.34, -0.64, tireMat, rimMat));
  root.add(makeWheel(0.34, 0.24, 0.62, 0.34, -0.64, tireMat, rimMat));
  root.add(makeWheel(0.26, 0.2, -0.56, 0.26, 0.78, tireMat, rimMat));
  root.add(makeWheel(0.26, 0.2, 0.56, 0.26, 0.78, tireMat, rimMat));

  // Front Dual-Stage Hydraulic Mast (-Z front)
  root.add(makeBox(0.1, 2.55, 0.12, darkSteel, -0.38, 1.36, -1.04));
  root.add(makeBox(0.1, 2.55, 0.12, darkSteel, 0.38, 1.36, -1.04));
  root.add(makeBox(0.86, 0.12, 0.1, darkSteel, 0, 2.58, -1.04));
  root.add(makeBox(0.86, 0.12, 0.1, darkSteel, 0, 0.42, -1.04));

  // Live elevating Fork Carriage + Load Backrest + Twin Steel Forks
  const carriage = new THREE.Group();
  carriage.position.set(0, 0.22, -1.14);
  carriage.add(makeBox(0.96, 0.52, 0.08, darkSteel, 0, 0.26, 0));
  carriage.add(makeBox(0.96, 0.06, 0.06, bodyYellow, 0, 0.68, 0));
  for (const fx of [-0.34, 0.34]) {
    // Vertical fork shank + horizontal 1.2m steel tine
    carriage.add(makeBox(0.12, 0.44, 0.06, forkSteel, fx, 0.2, -0.06));
    carriage.add(makeBox(0.12, 0.055, 1.25, forkSteel, fx, 0.0, -0.68));
  }
  root.add(carriage);

  return { root, carriage, steeringWheel, beacon };
}

export interface DrivableSemiTruckRig {
  root: THREE.Group;
  tractorGroup: THREE.Group;
  trailerGroup: THREE.Group;
  steeringWheel: THREE.Group;
}

/**
 * Complete realistic 3D Articulated Tractor + 13.6m Semi-Trailer oriented along -Z (forward = -Z).
 * `tractorGroup` is positioned at `(state.x, 0, state.z)` with `rotation.y = state.yaw`.
 * `trailerGroup` is positioned at the fifth-wheel hitch behind tractor with `rotation.y = state.trailerYaw`.
 */
export function buildArticulatedSemiTruckRig(): DrivableSemiTruckRig {
  const root = new THREE.Group();
  root.name = 'drivable_semi_trailer';

  const tractorGroup = new THREE.Group();
  const trailerGroup = new THREE.Group();
  root.add(tractorGroup, trailerGroup);

  const cabBlue = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.34, metalness: 0.42 });
  const chassisDark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.68 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.9 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.1,
    metalness: 0.25,
    transparent: true,
    opacity: 0.42,
  });
  const trailerWhite = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45, metalness: 0.18 });
  const stripeBlue = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4, metalness: 0.3 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.32, metalness: 0.78 });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef9c3,
    emissive: 0xfef08a,
    emissiveIntensity: 1.8,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 1.5,
  });

  // ── Tractor Unit (forward = -Z, rear hitch at z = +1.4) ──
  tractorGroup.add(makeBox(2.45, 0.42, 5.4, chassisDark, 0, 0.78, 0.1));
  // High cab-over sleeper cabin
  tractorGroup.add(makeBox(2.46, 2.35, 2.35, cabBlue, 0, 2.15, -1.35));
  // Roof air deflector
  tractorGroup.add(makeBox(2.3, 0.55, 1.4, cabBlue, 0, 3.52, -1.05));
  // Front windshield & grille
  tractorGroup.add(makeBox(2.26, 0.92, 0.08, glassMat, 0, 2.55, -2.54));
  tractorGroup.add(makeBox(1.85, 0.9, 0.08, chassisDark, 0, 1.48, -2.54));
  tractorGroup.add(makeBox(2.48, 0.36, 0.16, chromeMat, 0, 0.82, -2.56));
  // Headlights
  tractorGroup.add(makeBox(0.32, 0.18, 0.08, headlightMat, -0.92, 0.96, -2.58));
  tractorGroup.add(makeBox(0.32, 0.18, 0.08, headlightMat, 0.92, 0.96, -2.58));
  // Side mirrors + dual chrome vertical exhaust stacks
  for (const sx of [-1.36, 1.36]) {
    tractorGroup.add(makeBox(0.14, 0.42, 0.08, chassisDark, sx, 2.45, -2.28));
  }
  for (const ex of [-1.1, 1.1]) {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.4, 10), chromeMat);
    stack.position.set(ex, 2.55, -0.1);
    tractorGroup.add(stack);
  }
  // Fifth-wheel coupling plate at z = +1.4
  const fifthWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.14, 16), chassisDark);
  fifthWheel.position.set(0, 1.06, 1.4);
  tractorGroup.add(fifthWheel);
  // Tractor steering wheel (visible inside cab)
  const steeringWheel = new THREE.Group();
  steeringWheel.position.set(-0.56, 2.15, -2.05);
  steeringWheel.rotation.x = 0.65;
  const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.03, 10, 20), chassisDark);
  wheelRing.rotation.x = Math.PI / 2;
  steeringWheel.add(wheelRing);
  steeringWheel.add(makeBox(0.44, 0.03, 0.05, chromeMat, 0, 0, 0));
  tractorGroup.add(steeringWheel);

  // Tractor wheels (front steer + twin rear drive axles)
  tractorGroup.add(makeWheel(0.52, 0.34, -1.16, 0.52, -1.75, tireMat, rimMat));
  tractorGroup.add(makeWheel(0.52, 0.34, 1.16, 0.52, -1.75, tireMat, rimMat));
  for (const rz of [0.85, 2.05]) {
    tractorGroup.add(makeWheel(0.52, 0.44, -1.14, 0.52, rz, tireMat, rimMat));
    tractorGroup.add(makeWheel(0.52, 0.44, 1.14, 0.52, rz, tireMat, rimMat));
  }

  // ── 13.6m Articulated Semi-Trailer (origin = kingpin at z = 0; body extends towards +Z) ──
  // Cargo box extends from z = -1.4 (over fifth wheel) to z = +12.2 (total length 13.6m!)
  trailerGroup.add(makeBox(2.55, 2.75, 13.6, trailerWhite, 0, 2.68, 5.4));
  // Blue corporate logistics side stripe
  trailerGroup.add(makeBox(2.58, 0.42, 13.4, stripeBlue, 0, 2.55, 5.4));
  // Steel chassis frame & side underrun guards
  trailerGroup.add(makeBox(2.35, 0.3, 13.2, chassisDark, 0, 1.16, 5.4));
  trailerGroup.add(makeBox(0.08, 0.32, 6.2, chromeMat, -1.24, 0.72, 4.2));
  trailerGroup.add(makeBox(0.08, 0.32, 6.2, chromeMat, 1.24, 0.72, 4.2));
  // Rear dock bumpers & brake lights at z = +12.22
  trailerGroup.add(makeBox(2.5, 0.24, 0.16, chassisDark, 0, 1.12, 12.24));
  trailerGroup.add(makeBox(0.45, 0.16, 0.08, tailMat, -0.92, 1.14, 12.28));
  trailerGroup.add(makeBox(0.45, 0.16, 0.08, tailMat, 0.92, 1.14, 12.28));
  // Tri-axle trailer wheels centered around z = +9.5m (matching TRUCK_HITCH_LENGTH_M!)
  for (const tz of [8.3, 9.5, 10.7]) {
    trailerGroup.add(makeWheel(0.52, 0.42, -1.16, 0.52, tz, tireMat, rimMat));
    trailerGroup.add(makeWheel(0.52, 0.42, 1.16, 0.52, tz, tireMat, rimMat));
  }

  return { root, tractorGroup, trailerGroup, steeringWheel };
}
