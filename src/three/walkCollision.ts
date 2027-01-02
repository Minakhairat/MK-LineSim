import { FactorySpec, LayoutObject, WallOpening } from '../types/project';

export const HUMAN_WALK_SPEED_MPS = 1.45;
export const HUMAN_SPRINT_SPEED_MPS = 3.0;
export const PLAYER_COLLISION_RADIUS_M = 0.28;

export interface AdminWalkBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ResolvedWallGate {
  start: number;
  end: number;
  center: number;
  width: number;
  height: number;
  label: string;
}

export interface ResolvedWallOpenings {
  north: ResolvedWallGate[];
  south: ResolvedWallGate[];
  west: ResolvedWallGate[];
  east: ResolvedWallGate[];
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
 * Shared site perimeter fence offset (meters beyond the factory walls) used by BOTH
 * the 3D concrete perimeter fence renderer (`proceduralModels.ts`) and walkthrough clamping (`walkCollision.ts`).
 */
export function getSiteFenceOffset(lengthM: number, widthM: number): number {
  const fL = Math.max(4, Math.min(600, Number.isFinite(lengthM) ? lengthM : 30));
  const fW = Math.max(4, Math.min(400, Number.isFinite(widthM) ? widthM : 20));
  const isMega = fL >= 100 || fW >= 70;
  return isMega ? 42 : 28;
}

export interface SiteCompoundBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Computes the outer compound fence rectangle enclosing the main hangar AND all additional hangars /
 * outdoor facility structures with a generous truck maneuvering margin.
 */
export function getSiteCompoundBounds(
  factory: Pick<FactorySpec, 'lengthM' | 'widthM'> & { structures?: FactorySpec['structures'] }
): SiteCompoundBounds {
  const fL = Math.max(4, Math.min(600, Number.isFinite(factory.lengthM) ? factory.lengthM : 30));
  const fW = Math.max(4, Math.min(400, Number.isFinite(factory.widthM) ? factory.widthM : 20));
  const fenceOffset = getSiteFenceOffset(fL, fW);
  let minX = -fenceOffset;
  let maxX = fL + fenceOffset;
  let minZ = -fenceOffset;
  let maxZ = fW + fenceOffset;

  for (const st of factory.structures || []) {
    if (!st.visible) continue;
    const pad = st.kind === 'hangar' ? 22 : 12;
    const rad = ((st.rotationDeg || 0) * Math.PI) / 180;
    const c = Math.abs(Math.cos(rad));
    const s = Math.abs(Math.sin(rad));
    const halfSpanX = (st.lengthM * c + st.widthM * s) * 0.5 + pad;
    const halfSpanZ = (st.lengthM * s + st.widthM * c) * 0.5 + pad;
    minX = Math.min(minX, st.position.x - halfSpanX);
    maxX = Math.max(maxX, st.position.x + halfSpanX);
    minZ = Math.min(minZ, st.position.z - halfSpanZ);
    maxZ = Math.max(maxZ, st.position.z + halfSpanZ);
  }

  return { minX, maxX, minZ, maxZ };
}

function mergeWallGates(gates: ResolvedWallGate[]): ResolvedWallGate[] {
  if (gates.length <= 1) return gates;
  const sorted = [...gates].sort((a, b) => a.start - b.start);
  const merged: ResolvedWallGate[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = sorted[i];
    if (cur.start <= prev.end + 0.15) {
      prev.end = Math.max(prev.end, cur.end);
      prev.width = prev.end - prev.start;
      prev.center = (prev.start + prev.end) / 2;
      prev.height = Math.max(prev.height, cur.height);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

/**
 * Single source of truth for walkable wall openings (doors, main entrances, loading bays)
 * used by BOTH the 3D hangar wall geometry (`buildFactoryEnvironmentGroup`) and first-person
 * walkthrough collision (`resolveWalkCollision`).
 *
 * Uses the same `[offsetM, offsetM + widthM]` start-edge convention as `Workspace2D` and `Workspace3D`.
 * Only synthesizes fallback South/East gates when `factory.openings` defines zero walkable doors anywhere.
 */
export function getResolvedWallOpenings(
  factory: Pick<FactorySpec, 'lengthM' | 'widthM' | 'heightM'> & { openings?: WallOpening[] }
): ResolvedWallOpenings {
  const fL = Math.max(4, Math.min(600, Number.isFinite(factory.lengthM) ? factory.lengthM : 30));
  const fW = Math.max(4, Math.min(400, Number.isFinite(factory.widthM) ? factory.widthM : 20));
  const fH = Math.max(2.5, Math.min(35, Number.isFinite(factory.heightM) ? factory.heightM : 6));
  const roofH = Math.max(6.8, fH + 0.8);

  const result: ResolvedWallOpenings = {
    north: [],
    south: [],
    west: [],
    east: [],
  };

  const walkableOpenings = (factory.openings || []).filter(
    (op) => op.type !== 'window' && Number.isFinite(op.widthM) && op.widthM > 0.2
  );

  for (const op of walkableOpenings) {
    const wallLen = op.wall === 'north' || op.wall === 'south' ? fL : fW;
    const rawStart = Number.isFinite(op.offsetM) ? op.offsetM : wallLen / 2 - op.widthM / 2;
    const start = Math.max(0.35, Math.min(wallLen - 0.8, rawStart));
    const end = Math.max(start + 0.5, Math.min(wallLen - 0.35, rawStart + op.widthM));
    const width = end - start;
    if (width < 0.45) continue;
    const gate: ResolvedWallGate = {
      start,
      end,
      center: (start + end) / 2,
      width,
      height: Math.min(roofH - 0.5, Math.max(2.4, Number.isFinite(op.heightM) ? op.heightM : 3.4)),
      label: op.label || 'Gate',
    };
    result[op.wall].push(gate);
  }

  result.north = mergeWallGates(result.north);
  result.south = mergeWallGates(result.south);
  result.west = mergeWallGates(result.west);
  result.east = mergeWallGates(result.east);

  const totalDoors =
    result.north.length + result.south.length + result.west.length + result.east.length;
  if (totalDoors === 0) {
    // Only synthesize fallback hangar gates if the project has zero walkable doors on any wall
    const isMega = fL >= 100 || fW >= 70;
    const gateW = isMega ? 8.0 : Math.min(4.8, Math.max(2.4, fL * 0.16));
    const sideGateW = isMega ? 8.0 : Math.min(4.5, Math.max(2.4, fW * 0.2));
    const gateH = Math.min(5.2, roofH * 0.68);
    result.south.push({
      start: Math.max(0.4, fL * 0.5 - gateW / 2),
      end: Math.min(fL - 0.4, fL * 0.5 + gateW / 2),
      center: fL * 0.5,
      width: gateW,
      height: gateH,
      label: 'South Main Gate',
    });
    result.east.push({
      start: Math.max(0.4, fW * 0.5 - sideGateW / 2),
      end: Math.min(fW - 0.4, fW * 0.5 + sideGateW / 2),
      center: fW * 0.5,
      width: sideGateW,
      height: gateH,
      label: 'East Dispatch Gate',
    });
  }

  return result;
}

/**
 * Pushes a circle `(px, pz, radius)` out of an oriented 2D rectangle (OBB) along the shortest penetration axis.
 * Matches Three.js `group.rotation.y = -(rotationDeg * Math.PI) / 180`.
 */
function pushCircleOutOfObb(
  px: number,
  pz: number,
  radius: number,
  obs: OrientedObstacle
): { x: number; z: number; collided: boolean; normalX: number; normalZ: number } {
  const dx = px - obs.cx;
  const dz = pz - obs.cz;
  // Transform world delta into obstacle local frame (inverse of Three.js rotation.y = -rad)
  const localX = dx * obs.cos + dz * obs.sin;
  const localZ = -dx * obs.sin + dz * obs.cos;

  const clampedX = Math.max(-obs.halfL, Math.min(obs.halfL, localX));
  const clampedZ = Math.max(-obs.halfW, Math.min(obs.halfW, localZ));
  const diffX = localX - clampedX;
  const diffZ = localZ - clampedZ;
  const distSq = diffX * diffX + diffZ * diffZ;

  if (distSq >= radius * radius) {
    return { x: px, z: pz, collided: false, normalX: 0, normalZ: 0 };
  }

  let pushLocalX = 0;
  let pushLocalZ = 0;
  let nLocalX = 0;
  let nLocalZ = 0;
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const pen = radius - dist;
    nLocalX = diffX / dist;
    nLocalZ = diffZ / dist;
    pushLocalX = nLocalX * pen;
    pushLocalZ = nLocalZ * pen;
  } else {
    // Center is inside the box: push out along the nearest face
    const penX = obs.halfL - Math.abs(localX) + radius;
    const penZ = obs.halfW - Math.abs(localZ) + radius;
    if (penX < penZ) {
      nLocalX = localX >= 0 ? 1 : -1;
      pushLocalX = nLocalX * penX;
    } else {
      nLocalZ = localZ >= 0 ? 1 : -1;
      pushLocalZ = nLocalZ * penZ;
    }
  }

  // Transform push vector & normal back to world space (Three.js rotation.y = -rad)
  const worldPushX = pushLocalX * obs.cos - pushLocalZ * obs.sin;
  const worldPushZ = pushLocalX * obs.sin + pushLocalZ * obs.cos;
  const normalX = nLocalX * obs.cos - nLocalZ * obs.sin;
  const normalZ = nLocalX * obs.sin + nLocalZ * obs.cos;
  return {
    x: px + worldPushX,
    z: pz + worldPushZ,
    collided: true,
    normalX,
    normalZ,
  };
}

/**
 * Checks whether a coordinate along a wall falls inside one of its resolved walkable openings.
 * The entire visible opening `[gate.start, gate.end]` is passable so there is never an invisible half-door wall.
 */
function isInsideResolvedGate(gates: ResolvedWallGate[], coordAlongWall: number): boolean {
  for (const g of gates) {
    if (coordAlongWall >= g.start && coordAlongWall <= g.end) {
      return true;
    }
  }
  return false;
}

function buildNearbyObstacles(
  refX: number,
  refZ: number,
  searchPad: number,
  radius: number,
  factory: FactorySpec,
  layoutObjects: LayoutObject[]
): OrientedObstacle[] {
  const obstacles: OrientedObstacle[] = [];
  for (const obj of layoutObjects) {
    if (!obj.rendering.visible) continue;
    const len = obj.geometry.dimensions.length;
    const wid = obj.geometry.dimensions.width;
    if (!(len > 0) || !(wid > 0)) continue;
    const cx = obj.geometry.position.x;
    const cz = obj.geometry.position.z;
    const maxReach = Math.hypot(len, wid) * 0.5 + radius + searchPad;
    if (Math.abs(refX - cx) > maxReach || Math.abs(refZ - cz) > maxReach) continue;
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
    if (Math.abs(refX - col.x) > hw + radius + searchPad || Math.abs(refZ - col.z) > hd + radius + searchPad) {
      continue;
    }
    obstacles.push({ cx: col.x, cz: col.z, halfL: hw, halfW: hd, cos: 1, sin: 0 });
  }

  // Architectural & Industrial Safety Structures (hangars, offices, partition walls, safety barriers, elevators)
  for (const st of factory.structures || []) {
    if (!st.visible) continue;
    const len = Math.max(0.1, st.lengthM);
    const wid = Math.max(0.08, st.widthM);
    const maxReach = Math.hypot(len, wid) * 0.5 + radius + searchPad;
    if (Math.abs(refX - st.position.x) > maxReach || Math.abs(refZ - st.position.z) > maxReach) {
      continue;
    }
    const rad = ((st.rotationDeg || 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    if (st.kind === 'partition_wall' || st.kind === 'safety_barrier' || st.kind === 'elevator') {
      obstacles.push({
        cx: st.position.x,
        cz: st.position.z,
        halfL: len / 2,
        halfW: wid / 2,
        cos,
        sin,
      });
    } else if (st.kind === 'hangar' || st.kind === 'office_room') {
      // Hollow building with 4 perimeter walls and a passable doorway on doorSide
      const wt = st.kind === 'hangar' ? 0.24 : 0.16;
      const halfL = len / 2;
      const halfW = wid / 2;
      const doorSide = st.doorSide || 'south';
      const defaultDoorW = st.kind === 'hangar' ? Math.min(len * 0.35, 6.0) : Math.min(len * 0.35, 1.4);
      const doorW = Math.max(0.9, Math.min((doorSide === 'north' || doorSide === 'south' ? len : wid) - 0.8, st.doorWidthM ?? defaultDoorW));

      const pushLocalBox = (lx: number, lz: number, hl: number, hw: number) => {
        if (hl <= 0.04 || hw <= 0.04) return;
        const wx = st.position.x + lx * cos - lz * sin;
        const wz = st.position.z + lx * sin + lz * cos;
        obstacles.push({ cx: wx, cz: wz, halfL: hl, halfW: hw, cos, sin });
      };

      const addWallAlongX = (lz: number, hasDoor: boolean) => {
        if (!hasDoor) {
          pushLocalBox(0, lz, halfL, wt / 2);
        } else {
          const seg = Math.max(0.1, (len - doorW) / 2);
          pushLocalBox(-halfL + seg / 2, lz, seg / 2, wt / 2);
          pushLocalBox(halfL - seg / 2, lz, seg / 2, wt / 2);
        }
      };
      const addWallAlongZ = (lx: number, hasDoor: boolean) => {
        if (!hasDoor) {
          pushLocalBox(lx, 0, wt / 2, halfW);
        } else {
          const seg = Math.max(0.1, (wid - doorW) / 2);
          pushLocalBox(lx, -halfW + seg / 2, wt / 2, seg / 2);
          pushLocalBox(lx, halfW - seg / 2, wt / 2, seg / 2);
        }
      };

      addWallAlongX(-halfW, doorSide === 'north');
      addWallAlongX(halfW, doorSide === 'south');
      addWallAlongZ(-halfL, doorSide === 'west');
      addWallAlongZ(halfL, doorSide === 'east');
    }
  }
  return obstacles;
}

function enforceWallAndFenceBounds(
  prevX: number,
  prevZ: number,
  candX: number,
  candZ: number,
  fL: number,
  fW: number,
  bounds: SiteCompoundBounds,
  r: number,
  gates: ResolvedWallOpenings,
  hasWalls: boolean
): { x: number; z: number; collided: boolean } {
  const outerMinX = bounds.minX + r + 0.25;
  const outerMaxX = bounds.maxX - r - 0.25;
  const outerMinZ = bounds.minZ + r + 0.25;
  const outerMaxZ = bounds.maxZ - r - 0.25;

  let x = Math.max(outerMinX, Math.min(outerMaxX, candX));
  let z = Math.max(outerMinZ, Math.min(outerMaxZ, candZ));
  let collided = x !== candX || z !== candZ;

  if (!hasWalls) {
    return { x, z, collided };
  }

  const wallClear = r + 0.16;

  // North wall (z = 0)
  if (x >= -wallClear && x <= fL + wallClear && !isInsideResolvedGate(gates.north, x)) {
    if (prevZ >= 0 && z < wallClear) {
      z = wallClear;
      collided = true;
    } else if (prevZ <= 0 && z > -wallClear) {
      z = -wallClear;
      collided = true;
    }
  }
  // South wall (z = fW)
  if (x >= -wallClear && x <= fL + wallClear && !isInsideResolvedGate(gates.south, x)) {
    if (prevZ <= fW && z > fW - wallClear) {
      z = fW - wallClear;
      collided = true;
    } else if (prevZ >= fW && z < fW + wallClear) {
      z = fW + wallClear;
      collided = true;
    }
  }
  // West wall (x = 0)
  if (z >= -wallClear && z <= fW + wallClear && !isInsideResolvedGate(gates.west, z)) {
    if (prevX >= 0 && x < wallClear) {
      x = wallClear;
      collided = true;
    } else if (prevX <= 0 && x > -wallClear) {
      x = -wallClear;
      collided = true;
    }
  }
  // East wall (x = fL)
  if (z >= -wallClear && z <= fW + wallClear && !isInsideResolvedGate(gates.east, z)) {
    if (prevX <= fL && x > fL - wallClear) {
      x = fL - wallClear;
      collided = true;
    } else if (prevX >= fL && x < fL + wallClear) {
      x = fL + wallClear;
      collided = true;
    }
  }

  return { x, z, collided };
}

function resolveCandidatePosition(
  prevX: number,
  prevZ: number,
  candX: number,
  candZ: number,
  fL: number,
  fW: number,
  bounds: SiteCompoundBounds,
  r: number,
  gates: ResolvedWallOpenings,
  obstacles: OrientedObstacle[],
  hasWalls: boolean
): { x: number; z: number; collided: boolean; hitNormalX: number; hitNormalZ: number; residualOverlap: boolean } {
  const wallRes = enforceWallAndFenceBounds(prevX, prevZ, candX, candZ, fL, fW, bounds, r, gates, hasWalls);
  let x = wallRes.x;
  let z = wallRes.z;
  let collided = wallRes.collided;
  let hitNormalX = 0;
  let hitNormalZ = 0;

  for (let pass = 0; pass < 4; pass++) {
    let anyHit = false;
    for (const obs of obstacles) {
      const res = pushCircleOutOfObb(x, z, r, obs);
      if (res.collided) {
        x = res.x;
        z = res.z;
        collided = true;
        anyHit = true;
        hitNormalX += res.normalX;
        hitNormalZ += res.normalZ;
      }
    }
    if (anyHit) {
      const reWall = enforceWallAndFenceBounds(prevX, prevZ, x, z, fL, fW, bounds, r, gates, hasWalls);
      x = reWall.x;
      z = reWall.z;
      if (reWall.collided) collided = true;
    } else {
      break;
    }
  }

  // Check if any obstacle still significantly overlaps after push-out (wedged pocket check)
  let residualOverlap = false;
  for (const obs of obstacles) {
    const probe = pushCircleOutOfObb(x, z, Math.max(0.05, r - 0.04), obs);
    if (probe.collided) {
      residualOverlap = true;
      break;
    }
  }

  return { x, z, collided, hitNormalX, hitNormalZ, residualOverlap };
}

/**
 * Finds a guaranteed collision-free spawn position near `(desiredX, desiredZ)` inside the factory hall
 * so entering walkthrough mode never drops the engineer inside or wedged against equipment.
 */
export function findSafeWalkSpawn(
  desiredX: number,
  desiredZ: number,
  factory: FactorySpec,
  layoutObjects: LayoutObject[],
  radius = PLAYER_COLLISION_RADIUS_M
): { x: number; z: number } {
  const fL = Math.max(4, Math.min(600, factory.lengthM || 30));
  const fW = Math.max(4, Math.min(400, factory.widthM || 20));
  const clampIn = (v: number, lim: number) => Math.max(0.9, Math.min(lim - 0.9, v));
  const baseX = clampIn(desiredX, fL);
  const baseZ = clampIn(desiredZ, fW);
  const maxSearchDist = Math.min(48, Math.max(16, Math.hypot(fL, fW) * 0.45));
  const obstacles = buildNearbyObstacles(baseX, baseZ, maxSearchDist + 4, radius + 0.2, factory, layoutObjects);

  const isFree = (px: number, pz: number, obsList: OrientedObstacle[]): boolean => {
    if (px < 0.75 || px > fL - 0.75 || pz < 0.75 || pz > fW - 0.75) return false;
    for (const obs of obsList) {
      if (pushCircleOutOfObb(px, pz, radius + 0.1, obs).collided) return false;
    }
    return true;
  };

  if (isFree(baseX, baseZ, obstacles)) return { x: baseX, z: baseZ };

  // Expanding spiral search for the closest open walkway spot
  for (let dist = 0.75; dist <= maxSearchDist; dist += 0.85) {
    const angleStep = dist <= 6 ? 24 : 30;
    for (let deg = 0; deg < 360; deg += angleStep) {
      const rad = (deg * Math.PI) / 180;
      const cx = clampIn(baseX + Math.cos(rad) * dist, fL);
      const cz = clampIn(baseZ + Math.sin(rad) * dist, fW);
      if (isFree(cx, cz, obstacles)) return { x: cx, z: cz };
    }
  }

  // Fallback open-hall candidates (gates, perimeter aisles, center)
  const fallbackSpots = [
    { x: fL * 0.5, z: Math.max(1.2, fW - 1.6) },
    { x: fL * 0.5, z: 1.6 },
    { x: 1.6, z: fW * 0.5 },
    { x: Math.max(1.2, fL - 1.6), z: fW * 0.5 },
    { x: fL * 0.5, z: fW * 0.5 },
    { x: 1.6, z: 1.6 },
    { x: Math.max(1.2, fL - 1.6), z: Math.max(1.2, fW - 1.6) },
  ];
  for (const spot of fallbackSpots) {
    const localObs = buildNearbyObstacles(spot.x, spot.z, 6, radius + 0.2, factory, layoutObjects);
    if (isFree(spot.x, spot.z, localObs)) return spot;
  }

  return { x: baseX, z: baseZ };
}

/**
 * Resolves 3D first-person walkthrough movement against all solid factory equipment (machines, racks,
 * conveyors, buffers, columns), perimeter walls (using the exact same resolved openings as the 3D hangar shell),
 * additional hangars/offices/partitions/safety barriers/elevators,
 * and the visible site perimeter fence, with smooth tangent/axis sliding so the player never gets pinned.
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
  hasWalls?: boolean;
}): { x: number; z: number; collided: boolean } {
  const { prevX, prevZ, currentFloor, factory, layoutObjects, activeAdmin } = params;
  const r = params.radius ?? PLAYER_COLLISION_RADIUS_M;
  const hasWalls = params.hasWalls ?? true;
  const fL = Math.max(4, Math.min(600, factory.lengthM || 30));
  const fW = Math.max(4, Math.min(400, factory.widthM || 20));
  const compoundBounds = getSiteCompoundBounds(factory);

  // Upper floors inside a walkable multi-story admin building clamp inside the floor slab
  if (currentFloor >= 2 && activeAdmin) {
    const cx = Math.max(activeAdmin.minX + r, Math.min(activeAdmin.maxX - r, params.targetX));
    const cz = Math.max(activeAdmin.minZ + r, Math.min(activeAdmin.maxZ - r, params.targetZ));
    return { x: cx, z: cz, collided: cx !== params.targetX || cz !== params.targetZ };
  }

  const moveDx = params.targetX - prevX;
  const moveDz = params.targetZ - prevZ;
  const moveDist = Math.hypot(moveDx, moveDz);

  // Swept sub-stepping prevents fast vehicles or large steps from tunneling through thin 0.14m partitions/barriers
  const maxSubStep = Math.max(0.22, r * 0.55);
  if (moveDist > maxSubStep) {
    const steps = Math.min(20, Math.ceil(moveDist / maxSubStep));
    let curX = prevX;
    let curZ = prevZ;
    let anyCollided = false;
    const stepDx = moveDx / steps;
    const stepDz = moveDz / steps;
    for (let i = 0; i < steps; i++) {
      const beforeX = curX;
      const beforeZ = curZ;
      const res = resolveWalkCollision({
        ...params,
        prevX: beforeX,
        prevZ: beforeZ,
        targetX: beforeX + stepDx,
        targetZ: beforeZ + stepDz,
      });
      curX = res.x;
      curZ = res.z;
      if (res.collided) {
        anyCollided = true;
        // Stop sub-stepping only if genuinely blocked head-on with zero displacement
        if (Math.hypot(curX - beforeX, curZ - beforeZ) < 1e-4) break;
      }
    }
    return { x: curX, z: curZ, collided: anyCollided };
  }

  const gates = getResolvedWallOpenings(factory);
  const obstacles = buildNearbyObstacles(
    (prevX + params.targetX) * 0.5,
    (prevZ + params.targetZ) * 0.5,
    Math.max(1.5, moveDist + 1.0),
    r,
    factory,
    layoutObjects
  );

  // Primary direct resolution
  const direct = resolveCandidatePosition(
    prevX,
    prevZ,
    params.targetX,
    params.targetZ,
    fL,
    fW,
    compoundBounds,
    r,
    gates,
    obstacles,
    hasWalls
  );

  if (!direct.collided || moveDist < 1e-5) {
    return { x: direct.x, z: direct.z, collided: direct.collided };
  }

  // Smooth sliding fallback: whenever a hit reduces progress or risks wedging in a corner/aisle,
  // evaluate axis-separated and tangent-projected slides and pick the cleanest non-wedged glide.
  const scoreCandidate = (cand: ReturnType<typeof resolveCandidatePosition>) => {
    const stepX = cand.x - prevX;
    const stepZ = cand.z - prevZ;
    const progress = (stepX * moveDx + stepZ * moveDz) / moveDist;
    const moved = Math.hypot(stepX, stepZ);
    // Reject candidates that wedge deeper into an obstacle or overshoot backwards
    if (cand.residualOverlap) return -1e6;
    if (progress < -0.02) return -1e4;
    return progress * 1.4 + moved * 0.2;
  };

  const candidates = [direct];
  const slideX = resolveCandidatePosition(
    prevX,
    prevZ,
    params.targetX,
    prevZ,
    fL,
    fW,
    compoundBounds,
    r,
    gates,
    obstacles,
    hasWalls
  );
  const slideZ = resolveCandidatePosition(
    prevX,
    prevZ,
    prevX,
    params.targetZ,
    fL,
    fW,
    compoundBounds,
    r,
    gates,
    obstacles,
    hasWalls
  );
  candidates.push(slideX, slideZ);

  // Tangent slide along the contacted obstacle surface normal
  const nMag = Math.hypot(direct.hitNormalX, direct.hitNormalZ);
  if (nMag > 1e-4) {
    const nx = direct.hitNormalX / nMag;
    const nz = direct.hitNormalZ / nMag;
    const dot = moveDx * nx + moveDz * nz;
    if (dot < 0) {
      const tanX = moveDx - dot * nx;
      const tanZ = moveDz - dot * nz;
      if (Math.hypot(tanX, tanZ) > 1e-4) {
        candidates.push(
          resolveCandidatePosition(
            prevX,
            prevZ,
            prevX + tanX,
            prevZ + tanZ,
            fL,
            fW,
            compoundBounds,
            r,
            gates,
            obstacles,
            hasWalls
          )
        );
      }
    }
  }

  let best = direct;
  let bestScore = scoreCandidate(direct);
  for (let i = 1; i < candidates.length; i++) {
    const s = scoreCandidate(candidates[i]);
    if (s > bestScore + 1e-5) {
      bestScore = s;
      best = candidates[i];
    }
  }

  // If every candidate still has residual overlap, check whether the player was ALREADY overlapping
  // at `(prevX, prevZ)`. If so, allow them to push out instead of permanently freezing in place!
  if (best.residualOverlap) {
    let startedOverlapping = false;
    for (const obs of obstacles) {
      if (pushCircleOutOfObb(prevX, prevZ, Math.max(0.05, r - 0.04), obs).collided) {
        startedOverlapping = true;
        break;
      }
    }
    if (startedOverlapping) {
      // Allow moving toward the resolved push-out target so the player cleanly escapes any overlap
      const escapeBounds = enforceWallAndFenceBounds(
        prevX,
        prevZ,
        params.targetX,
        params.targetZ,
        fL,
        fW,
        compoundBounds,
        r,
        gates,
        hasWalls
      );
      return { x: escapeBounds.x, z: escapeBounds.z, collided: true };
    }
    return { x: prevX, z: prevZ, collided: true };
  }

  return { x: best.x, z: best.z, collided: true };
}
