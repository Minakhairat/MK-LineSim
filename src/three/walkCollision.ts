import { FactorySpec, LayoutObject } from '../types/project';

export const HUMAN_WALK_SPEED_MPS = 1.45;
export const HUMAN_SPRINT_SPEED_MPS = 3.0;
export const PLAYER_COLLISION_RADIUS_M = 0.42;

export interface AdminWalkBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface OrientedObstacle {
  cx: number;
  cz: number;
  halfL: number;
  halfW: number;
  cos: number;
  sin: number;
}

/**
 * Pushes a circle `(px, pz, radius)` out of an oriented 2D rectangle (OBB) along the shortest penetration axis.
 */
function pushCircleOutOfObb(
  px: number,
  pz: number,
  radius: number,
  obs: OrientedObstacle
): { x: number; z: number; collided: boolean } {
  const dx = px - obs.cx;
  const dz = pz - obs.cz;
  // Rotate into obstacle local frame (matches Three.js rotation.y = -rotationDeg)
  const localX = dx * obs.cos - dz * obs.sin;
  const localZ = dx * obs.sin + dz * obs.cos;

  const clampedX = Math.max(-obs.halfL, Math.min(obs.halfL, localX));
  const clampedZ = Math.max(-obs.halfW, Math.min(obs.halfW, localZ));
  const diffX = localX - clampedX;
  const diffZ = localZ - clampedZ;
  const distSq = diffX * diffX + diffZ * diffZ;

  if (distSq >= radius * radius) {
    return { x: px, z: pz, collided: false };
  }

  let pushLocalX = 0;
  let pushLocalZ = 0;
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const pen = radius - dist;
    pushLocalX = (diffX / dist) * pen;
    pushLocalZ = (diffZ / dist) * pen;
  } else {
    // Center is inside the box: push out along the nearest face
    const penX = obs.halfL - Math.abs(localX) + radius;
    const penZ = obs.halfW - Math.abs(localZ) + radius;
    if (penX < penZ) {
      pushLocalX = localX >= 0 ? penX : -penX;
    } else {
      pushLocalZ = localZ >= 0 ? penZ : -penZ;
    }
  }

  // Rotate push vector back to world space
  const worldPushX = pushLocalX * obs.cos + pushLocalZ * obs.sin;
  const worldPushZ = -pushLocalX * obs.sin + pushLocalZ * obs.cos;
  return {
    x: px + worldPushX,
    z: pz + worldPushZ,
    collided: true,
  };
}

/**
 * Checks whether a point along a perimeter wall falls inside a doorway / loading-bay opening.
 */
function isInsideWallOpening(
  wallSide: 'north' | 'south' | 'east' | 'west',
  coordAlongWall: number,
  wallLength: number,
  factory: FactorySpec
): boolean {
  const openings = (factory.openings || []).filter(
    (op) => op.wall === wallSide && op.type !== 'window'
  );
  for (const op of openings) {
    const half = Math.max(0.8, (op.widthM || 2.0) / 2);
    if (Math.abs(coordAlongWall - op.offsetM) <= half) {
      return true;
    }
  }
  // If no explicit door/loading bay is defined on South or East wall, leave a wide central hangar gate open
  if (openings.length === 0 && (wallSide === 'south' || wallSide === 'east')) {
    const gateHalf = Math.min(5.0, Math.max(2.2, wallLength * 0.08));
    if (Math.abs(coordAlongWall - wallLength / 2) <= gateHalf) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves 3D first-person walkthrough movement against all solid factory equipment (machines, racks,
 * conveyors, buffers, columns) and perimeter walls (preserving doorway/gate openings) with smooth wall sliding.
 */
export function resolveWalkCollision(params: {
  prevX: number;
  prevZ: number;
  targetX: number;
  targetZ: number;
  currentFloor: number;
  factory: FactorySpec;
  layoutObjects: LayoutObject[];
  activeAdmin?: AdminWalkBounds | null;
  radius?: number;
}): { x: number; z: number; collided: boolean } {
  const { prevX, prevZ, currentFloor, factory, layoutObjects, activeAdmin } = params;
  const r = params.radius ?? PLAYER_COLLISION_RADIUS_M;
  const fL = Math.max(4, Math.min(600, factory.lengthM || 30));
  const fW = Math.max(4, Math.min(400, factory.widthM || 20));
  const isMega = Math.max(fL, fW) >= 90;
  const padOut = isMega ? 46 : 26;

  let x = Math.max(-padOut, Math.min(fL + padOut, params.targetX));
  let z = Math.max(-padOut, Math.min(fW + padOut, params.targetZ));
  let collided = false;

  // Upper floors inside a walkable multi-story admin building clamp inside the floor slab
  if (currentFloor >= 2 && activeAdmin) {
    const cx = Math.max(activeAdmin.minX + r, Math.min(activeAdmin.maxX - r, x));
    const cz = Math.max(activeAdmin.minZ + r, Math.min(activeAdmin.maxZ - r, z));
    return { x: cx, z: cz, collided: cx !== x || cz !== z };
  }

  // 1. Perimeter walls (solid except at doorway / loading-bay / hangar-gate openings)
  const wallThick = 0.25;
  // North wall (z = 0)
  if (x >= -r && x <= fL + r && !isInsideWallOpening('north', x, fL, factory)) {
    if (prevZ >= 0 && z < r + wallThick) {
      z = r + wallThick;
      collided = true;
    } else if (prevZ <= 0 && z > -(r + wallThick)) {
      z = -(r + wallThick);
      collided = true;
    }
  }
  // South wall (z = fW)
  if (x >= -r && x <= fL + r && !isInsideWallOpening('south', x, fL, factory)) {
    if (prevZ <= fW && z > fW - (r + wallThick)) {
      z = fW - (r + wallThick);
      collided = true;
    } else if (prevZ >= fW && z < fW + (r + wallThick)) {
      z = fW + (r + wallThick);
      collided = true;
    }
  }
  // West wall (x = 0)
  if (z >= -r && z <= fW + r && !isInsideWallOpening('west', z, fW, factory)) {
    if (prevX >= 0 && x < r + wallThick) {
      x = r + wallThick;
      collided = true;
    } else if (prevX <= 0 && x > -(r + wallThick)) {
      x = -(r + wallThick);
      collided = true;
    }
  }
  // East wall (x = fL)
  if (z >= -r && z <= fW + r && !isInsideWallOpening('east', z, fW, factory)) {
    if (prevX <= fL && x > fL - (r + wallThick)) {
      x = fL - (r + wallThick);
      collided = true;
    } else if (prevX >= fL && x < fL + (r + wallThick)) {
      x = fL + (r + wallThick);
      collided = true;
    }
  }

  // 2. Build nearby ground-floor solid obstacles (machines, racks, conveyors, buffers, columns)
  const obstacles: OrientedObstacle[] = [];
  for (const obj of layoutObjects) {
    if (!obj.rendering.visible) continue;
    const len = obj.geometry.dimensions.length;
    const wid = obj.geometry.dimensions.width;
    if (!(len > 0) || !(wid > 0)) continue;
    const cx = obj.geometry.position.x;
    const cz = obj.geometry.position.z;
    const maxReach = Math.hypot(len, wid) * 0.5 + r + 1.0;
    if (Math.abs(x - cx) > maxReach || Math.abs(z - cz) > maxReach) continue;
    const rad = ((obj.geometry.rotationDeg || 0) * Math.PI) / 180;
    obstacles.push({
      cx,
      cz,
      halfL: len / 2,
      halfW: wid / 2,
      cos: Math.cos(rad),
      sin: Math.sin(rad),
    });
  }

  for (const col of factory.columns || []) {
    const hw = Math.max(0.15, (col.width || 0.4) / 2);
    const hd = Math.max(0.15, (col.depth || 0.4) / 2);
    if (Math.abs(x - col.x) > hw + r + 1 || Math.abs(z - col.z) > hd + r + 1) continue;
    obstacles.push({ cx: col.x, cz: col.z, halfL: hw, halfW: hd, cos: 1, sin: 0 });
  }

  // Iterative circle-vs-OBB resolution (up to 3 passes for clean corner sliding)
  for (let pass = 0; pass < 3; pass++) {
    let anyHit = false;
    for (const obs of obstacles) {
      const res = pushCircleOutOfObb(x, z, r, obs);
      if (res.collided) {
        x = res.x;
        z = res.z;
        collided = true;
        anyHit = true;
      }
    }
    if (!anyHit) break;
  }

  return { x, z, collided };
}
