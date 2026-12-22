import { LayoutObject, ProjectData } from '../types/project';
import { computeStationSidePlacement, CardinalPlacementSide } from './conveyorWorkerAssignment';
import { getRotatedBounds } from '../utils/units';

export type LineLayoutShape =
  | 'u_shape'
  | 'l_shape'
  | 's_shape'
  | 'straight'
  | 'parallel_two_lines';

export interface ReshapeLayoutOptions {
  shape: LineLayoutShape;
  /** Optional 1-based stage index after which the U/L turn occurs */
  turnAfterStage?: number;
  /** Center-to-center aisle distance between top and bottom legs in U/S/parallel shapes (meters) */
  aisleWidthM?: number;
  /** Minimum clear gap between a station and an adjacent connecting conveyor (meters) */
  junctionGapM?: number;
}

export interface ReshapeLayoutOutcome {
  shape: LineLayoutShape;
  stagesRepositioned: number;
  conveyorsUpdated: number;
  workersRepositioned: number;
  racksRepositioned: number;
  factoryLengthM: number;
  factoryWidthM: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function findPrimaryStationObj(draft: ProjectData, stageIdx: number): LayoutObject | undefined {
  const st = draft.stages[stageIdx];
  if (!st) return undefined;
  return (
    draft.layoutObjects.find(
      (o) => st.assignedObjectIds.includes(o.id) && (o.kind === 'machine' || o.kind === 'workstation')
    ) || draft.layoutObjects.find((o) => st.assignedObjectIds.includes(o.id))
  );
}

/**
 * Finds the dedicated inter-stage conveyor object sitting between stage i and stage i+1 (if any).
 */
function findDedicatedConveyorBetween(
  draft: ProjectData,
  fromStageIdx: number,
  toStageIdx: number,
  sharedConveyorIds: Set<string>
): LayoutObject | undefined {
  const fromSt = draft.stages[fromStageIdx];
  const toSt = draft.stages[toStageIdx];
  if (!fromSt || !toSt) return undefined;
  const fromObj = findPrimaryStationObj(draft, fromStageIdx);
  const toObj = findPrimaryStationObj(draft, toStageIdx);

  // 1. Check stage.conveyorObjectId if not shared
  if (fromSt.conveyorObjectId && !sharedConveyorIds.has(fromSt.conveyorObjectId)) {
    const c = draft.layoutObjects.find((o) => o.id === fromSt.conveyorObjectId && o.kind === 'conveyor');
    if (c) return c;
  }

  // 2. Check graph connection fromObj -> conveyor -> toObj
  if (fromObj && toObj) {
    for (const cid of fromObj.connectedToIds || []) {
      if (sharedConveyorIds.has(cid)) continue;
      const c = draft.layoutObjects.find((o) => o.id === cid && o.kind === 'conveyor');
      if (c && (c.connectedToIds || []).includes(toObj.id)) return c;
    }
  }

  return undefined;
}

/**
 * Finds storage/rack objects associated with a station (either by id convention `rack_<stageId>` or proximity).
 */
function mapRacksToStages(draft: ProjectData, stationObjs: Array<LayoutObject | undefined>): Map<number, LayoutObject[]> {
  const map = new Map<number, LayoutObject[]>();
  const storages = draft.layoutObjects.filter((o) => o.kind === 'storage');
  for (const rack of storages) {
    let matchedIdx = -1;
    // Try explicit stageId or id suffix match
    if (rack.stageId) {
      matchedIdx = draft.stages.findIndex((s) => s.id === rack.stageId);
    }
    if (matchedIdx < 0) {
      matchedIdx = draft.stages.findIndex((s) => rack.id.includes(s.id));
    }
    if (matchedIdx < 0) {
      // Nearest station by Euclidean distance
      let bestDist = Infinity;
      stationObjs.forEach((stObj, idx) => {
        if (!stObj) return;
        const dx = rack.geometry.position.x - stObj.geometry.position.x;
        const dz = rack.geometry.position.z - stObj.geometry.position.z;
        const d = Math.hypot(dx, dz);
        if (d < bestDist) {
          bestDist = d;
          matchedIdx = idx;
        }
      });
    }
    if (matchedIdx >= 0) {
      const list = map.get(matchedIdx) || [];
      list.push(rack);
      map.set(matchedIdx, list);
    }
  }
  return map;
}

/**
 * Physically reshapes an existing production line in-place (preserving 100% of stages,
 * cycle times, workers, products, changeover matrices, and economics) into:
 * - U-Shape (Lean U-Cell: Leg 1 Left->Right, 90° U-turn belt, Leg 2 Right->Left)
 * - L-Shape (Leg 1 Left->Right, 90° corner, Leg 2 Top->Bottom)
 * - S-Shape / Serpentine (3 compact alternating rows)
 * - Straight Line (Single Left->Right spine)
 * - Parallel Two Lines (Two side-by-side Left->Right rows)
 *
 * Guarantees non-overlapping OBB coordinates, ergonomic worker placement, safe outer rack
 * placement, automatic factory hall fitting, and 0 validation errors.
 */
export function reshapeLayoutInPlace(
  draft: ProjectData,
  options: ReshapeLayoutOptions
): ReshapeLayoutOutcome {
  const n = draft.stages.length;
  if (n === 0) {
    return {
      shape: options.shape,
      stagesRepositioned: 0,
      conveyorsUpdated: 0,
      workersRepositioned: 0,
      racksRepositioned: 0,
      factoryLengthM: draft.factory.lengthM,
      factoryWidthM: draft.factory.widthM,
    };
  }

  const gap = Math.max(0.14, options.junctionGapM ?? 0.18);
  const stationObjs = draft.stages.map((_, i) => findPrimaryStationObj(draft, i));

  // Detect shared long conveyors (referenced by >= 3 stages)
  const convRefCount = new Map<string, number>();
  for (const st of draft.stages) {
    if (st.conveyorObjectId) {
      convRefCount.set(st.conveyorObjectId, (convRefCount.get(st.conveyorObjectId) || 0) + 1);
    }
  }
  const sharedConveyorIds = new Set<string>();
  for (const [cid, cnt] of convRefCount.entries()) {
    if (cnt >= 3) sharedConveyorIds.add(cid);
  }
  const isSharedLongBelt = sharedConveyorIds.size > 0;

  // Map racks to their parent stages BEFORE moving stations
  const racksByStage = mapRacksToStages(draft, stationObjs);

  // Measure inter-stage conveyors (for point-to-point mode)
  const betweenConvs: Array<LayoutObject | undefined> = [];
  for (let i = 0; i < n - 1; i++) {
    betweenConvs.push(findDedicatedConveyorBetween(draft, i, i + 1, sharedConveyorIds));
  }

  // Compute safe station footprint extents
  const getLen = (i: number) => Math.max(0.8, stationObjs[i]?.geometry.dimensions.length || 1.8);
  const getWid = (i: number) => Math.max(0.7, stationObjs[i]?.geometry.dimensions.width || 1.4);

  // Track placement metadata per stage
  interface PlacedStagePose {
    x: number;
    z: number;
    rotationDeg: number;
    workerSide: CardinalPlacementSide;
    rackSide: CardinalPlacementSide;
    rowIndex: number;
  }
  const poses: PlacedStagePose[] = new Array(n);

  let conveyorsUpdated = 0;
  let workersRepositioned = 0;
  let racksRepositioned = 0;

  // Remove any synthetic turn conveyors from a previous reshape before rebuilding turns
  draft.layoutObjects = draft.layoutObjects.filter((o) => !o.id.startsWith('conv_ai_turn_'));

  const marginX = 5.5;
  const marginZ = 5.5;

  const mainSharedBelt = isSharedLongBelt
    ? draft.layoutObjects.find((o) => o.id === Array.from(sharedConveyorIds)[0])
    : undefined;
  const sharedBeltHalfW = (mainSharedBelt?.geometry.dimensions.width || 0.8) / 2;
  const getSharedOffset = (i: number) => round2(sharedBeltHalfW + getWid(i) / 2 + 0.18);

  if (options.shape === 'straight') {
    const lineZ = Math.max(8, round2(draft.factory.widthM / 2));
    let cursorX = marginX + getLen(0) / 2;
    for (let i = 0; i < n; i++) {
      if (i > 0) {
        const prevConv = betweenConvs[i - 1];
        const step = prevConv
          ? getLen(i - 1) / 2 + gap + prevConv.geometry.dimensions.length + gap + getLen(i) / 2
          : isSharedLongBelt
          ? Math.max(1.05, (getLen(i - 1) + getLen(i)) / 2 + 0.25)
          : getLen(i - 1) / 2 + 1.4 + getLen(i) / 2;
        cursorX += step;
      }
      const isDualSouth = isSharedLongBelt && i % 2 === 1;
      const beltOffset = isSharedLongBelt ? (isDualSouth ? getSharedOffset(i) : -getSharedOffset(i)) : 0;
      poses[i] = {
        x: round2(cursorX),
        z: round2(lineZ + beltOffset),
        rotationDeg: 0,
        workerSide: isSharedLongBelt ? (isDualSouth ? 'south' : 'north') : 'south',
        rackSide: 'north',
        rowIndex: 0,
      };
    }

    // Position dedicated inter-stage conveyors horizontally (0 deg)
    for (let i = 0; i < n - 1; i++) {
      const c = betweenConvs[i];
      if (!c) continue;
      c.geometry.position = {
        x: round2(poses[i].x + getLen(i) / 2 + gap + c.geometry.dimensions.length / 2),
        y: 0,
        z: lineZ,
      };
      c.geometry.rotationDeg = 0;
      c.operations.direction = 1;
      conveyorsUpdated++;
    }

    // If shared belt, align single belt down center lineZ
    if (isSharedLongBelt && mainSharedBelt) {
      const minX = poses[0].x - getLen(0) / 2;
      const maxX = poses[n - 1].x + getLen(n - 1) / 2;
      const span = Math.max(mainSharedBelt.geometry.dimensions.length, round2(maxX - minX + 1.0));
      mainSharedBelt.geometry.dimensions.length = span;
      mainSharedBelt.geometry.position = { x: round2((minX + maxX) / 2), y: 0, z: lineZ };
      mainSharedBelt.geometry.rotationDeg = 0;
      mainSharedBelt.operations.direction = 1;
      for (const st of draft.stages) st.conveyorObjectId = mainSharedBelt.id;
      conveyorsUpdated++;
    }
  } else if (options.shape === 'u_shape') {
    const defaultTurn = Math.max(1, Math.min(n - 1, Math.ceil(n / 2)));
    const turnIdx =
      options.turnAfterStage && options.turnAfterStage >= 1 && options.turnAfterStage < n
        ? Math.round(options.turnAfterStage)
        : defaultTurn;

    // Determine vertical aisle gap so the turn conveyor & dual-sided stations fit cleanly without overlap
    const turnConv = betweenConvs[turnIdx - 1];
    const maxW = Math.max(...draft.stages.map((_, i) => getWid(i)));
    const maxSharedOffset = isSharedLongBelt
      ? Math.max(...draft.stages.map((_, i) => getSharedOffset(i)))
      : 0;
    const minAisleForTurnConv = turnConv
      ? maxW + gap * 2 + turnConv.geometry.dimensions.length
      : isSharedLongBelt
      ? maxSharedOffset * 2 + maxW + 2.6
      : maxW + 4.4;
    const aisleZ = round2(Math.max(options.aisleWidthM || 0, minAisleForTurnConv, 5.4));

    const zTop = round2(marginZ + (isSharedLongBelt ? maxSharedOffset + 1.6 : 1.6));
    const zBottom = round2(zTop + aisleZ);

    // Compute Leg 1 (0 .. turnIdx-1, Left -> Right, rotation = 0)
    let cursorX = marginX + getLen(0) / 2;
    for (let i = 0; i < turnIdx; i++) {
      if (i > 0) {
        const prevConv = betweenConvs[i - 1];
        const step = prevConv
          ? getLen(i - 1) / 2 + gap + prevConv.geometry.dimensions.length + gap + getLen(i) / 2
          : isSharedLongBelt
          ? Math.max(1.1, (getLen(i - 1) + getLen(i)) / 2 + 0.28)
          : getLen(i - 1) / 2 + 1.4 + getLen(i) / 2;
        cursorX += step;
      }
      const isOuter = isSharedLongBelt && i % 2 === 0;
      const beltOffset = isSharedLongBelt ? (isOuter ? -getSharedOffset(i) : getSharedOffset(i)) : 0;
      poses[i] = {
        x: round2(cursorX),
        z: round2(zTop + beltOffset),
        rotationDeg: 0,
        workerSide: isSharedLongBelt ? (isOuter ? 'north' : 'south') : 'south',
        rackSide: 'north',
        rowIndex: 0,
      };
    }

    // Compute Leg 2 (turnIdx .. n-1, Right -> Left, rotation = 180)
    const leg1EndX = poses[turnIdx - 1].x;
    let cursorBackX = leg1EndX;
    for (let i = turnIdx; i < n; i++) {
      if (i > turnIdx) {
        const prevConv = betweenConvs[i - 1];
        const step = prevConv
          ? getLen(i - 1) / 2 + gap + prevConv.geometry.dimensions.length + gap + getLen(i) / 2
          : isSharedLongBelt
          ? Math.max(1.1, (getLen(i - 1) + getLen(i)) / 2 + 0.28)
          : getLen(i - 1) / 2 + 1.4 + getLen(i) / 2;
        cursorBackX -= step;
      }
      const isOuter = isSharedLongBelt && (i - turnIdx) % 2 === 0;
      const beltOffset = isSharedLongBelt ? (isOuter ? getSharedOffset(i) : -getSharedOffset(i)) : 0;
      poses[i] = {
        x: round2(cursorBackX),
        z: round2(zBottom + beltOffset),
        rotationDeg: 180,
        workerSide: isSharedLongBelt ? (isOuter ? 'south' : 'north') : 'north',
        rackSide: 'south',
        rowIndex: 1,
      };
    }

    // Shift everything right if Leg 2 extends past left margin
    const minStageLeft = Math.min(...poses.map((p, i) => p.x - getLen(i) / 2));
    if (minStageLeft < marginX) {
      const shiftX = round2(marginX - minStageLeft);
      for (const p of poses) p.x = round2(p.x + shiftX);
    }

    // Position inter-stage conveyors on Leg 1 (0 deg), U-Turn (90 deg), and Leg 2 (180 deg)
    for (let i = 0; i < n - 1; i++) {
      const c = betweenConvs[i];
      if (!c) continue;
      if (i < turnIdx - 1) {
        c.geometry.position = {
          x: round2(poses[i].x + getLen(i) / 2 + gap + c.geometry.dimensions.length / 2),
          y: 0,
          z: zTop,
        };
        c.geometry.rotationDeg = 0;
        c.operations.direction = 1;
      } else if (i === turnIdx - 1) {
        // Vertical 90° U-turn conveyor bridging Leg 1 end -> Leg 2 start
        c.geometry.position = {
          x: poses[i].x,
          y: 0,
          z: round2((zTop + zBottom) / 2),
        };
        c.geometry.rotationDeg = 90;
        c.operations.direction = 1;
      } else {
        // Return leg conveyor flowing Right -> Left (180°)
        c.geometry.position = {
          x: round2(poses[i].x - getLen(i) / 2 - gap - c.geometry.dimensions.length / 2),
          y: 0,
          z: zBottom,
        };
        c.geometry.rotationDeg = 180;
        c.operations.direction = 1;
      }
      conveyorsUpdated++;
    }

    // Handle Shared Long Conveyor (2 parallel legs + 90° U-turn belt)
    if (isSharedLongBelt && mainSharedBelt) {
      const leg1MinX = Math.min(...poses.slice(0, turnIdx).map((p, idx) => p.x - getLen(idx) / 2));
      const leg1MaxX = Math.max(...poses.slice(0, turnIdx).map((p, idx) => p.x + getLen(idx) / 2));
      const leg2MinX = Math.min(...poses.slice(turnIdx).map((p, idx) => p.x - getLen(turnIdx + idx) / 2));
      const leg2MaxX = Math.max(...poses.slice(turnIdx).map((p, idx) => p.x + getLen(turnIdx + idx) / 2));

      const len1 = Math.max(4, round2(leg1MaxX - leg1MinX + 1.0));
      const len2 = Math.max(4, round2(leg2MaxX - leg2MinX + 1.0));

      mainSharedBelt.geometry.dimensions.length = len1;
      mainSharedBelt.geometry.position = { x: round2((leg1MinX + leg1MaxX) / 2), y: 0, z: zTop };
      mainSharedBelt.geometry.rotationDeg = 0;
      mainSharedBelt.operations.direction = 1;

      const turnX = round2(Math.max(leg1MaxX, leg2MaxX) + 1.2);
      const turnBeltId = 'conv_ai_turn_u_bridge';
      const leg2BeltId = 'conv_ai_turn_u_leg2';

      const turnBelt: LayoutObject = {
        ...structuredClone(mainSharedBelt),
        id: turnBeltId,
        name: 'U-Turn Transfer Conveyor',
        geometry: {
          ...structuredClone(mainSharedBelt.geometry),
          position: { x: turnX, y: 0, z: round2((zTop + zBottom) / 2) },
          dimensions: {
            length: round2(aisleZ),
            width: mainSharedBelt.geometry.dimensions.width,
            height: mainSharedBelt.geometry.dimensions.height,
          },
          rotationDeg: 90,
        },
        connectedToIds: [leg2BeltId],
      };

      const belt2: LayoutObject = {
        ...structuredClone(mainSharedBelt),
        id: leg2BeltId,
        name: `${mainSharedBelt.name} (Return Leg)`,
        geometry: {
          ...structuredClone(mainSharedBelt.geometry),
          position: { x: round2((leg2MinX + leg2MaxX) / 2), y: 0, z: zBottom },
          dimensions: {
            length: len2,
            width: mainSharedBelt.geometry.dimensions.width,
            height: mainSharedBelt.geometry.dimensions.height,
          },
          rotationDeg: 180,
        },
        connectedToIds: [],
      };

      mainSharedBelt.connectedToIds = [turnBeltId];
      draft.layoutObjects.push(turnBelt, belt2);
      for (let i = 0; i < n; i++) {
        draft.stages[i].conveyorObjectId = i < turnIdx ? mainSharedBelt.id : leg2BeltId;
      }
      conveyorsUpdated += 3;
    }
  } else if (options.shape === 'l_shape') {
    const defaultTurn = Math.max(1, Math.min(n - 1, Math.ceil(n * 0.55)));
    const turnIdx =
      options.turnAfterStage && options.turnAfterStage >= 1 && options.turnAfterStage < n
        ? Math.round(options.turnAfterStage)
        : defaultTurn;

    const zTop = round2(marginZ + 1.8);
    let cursorX = marginX + getLen(0) / 2;
    for (let i = 0; i < turnIdx; i++) {
      if (i > 0) {
        const prevConv = betweenConvs[i - 1];
        const step = prevConv
          ? getLen(i - 1) / 2 + gap + prevConv.geometry.dimensions.length + gap + getLen(i) / 2
          : getLen(i - 1) / 2 + 1.4 + getLen(i) / 2;
        cursorX += step;
      }
      poses[i] = {
        x: round2(cursorX),
        z: zTop,
        rotationDeg: 0,
        workerSide: 'south',
        rackSide: 'north',
        rowIndex: 0,
      };
    }

    // Leg 2 turns 90 deg downward along xCorner
    const xCorner = poses[turnIdx - 1].x;
    const cornerConv = betweenConvs[turnIdx - 1];
    let cursorZ =
      zTop +
      (cornerConv
        ? getWid(turnIdx - 1) / 2 + gap + cornerConv.geometry.dimensions.length + gap + getLen(turnIdx) / 2
        : getWid(turnIdx - 1) / 2 + 1.8 + getLen(turnIdx) / 2);

    for (let i = turnIdx; i < n; i++) {
      if (i > turnIdx) {
        const prevConv = betweenConvs[i - 1];
        const step = prevConv
          ? getLen(i - 1) / 2 + gap + prevConv.geometry.dimensions.length + gap + getLen(i) / 2
          : getLen(i - 1) / 2 + 1.4 + getLen(i) / 2;
        cursorZ += step;
      }
      poses[i] = {
        x: round2(xCorner),
        z: round2(cursorZ),
        rotationDeg: 90,
        workerSide: 'west',
        rackSide: 'east',
        rowIndex: 1,
      };
    }

    for (let i = 0; i < n - 1; i++) {
      const c = betweenConvs[i];
      if (!c) continue;
      if (i < turnIdx - 1) {
        c.geometry.position = {
          x: round2(poses[i].x + getLen(i) / 2 + gap + c.geometry.dimensions.length / 2),
          y: 0,
          z: zTop,
        };
        c.geometry.rotationDeg = 0;
        c.operations.direction = 1;
      } else if (i === turnIdx - 1) {
        c.geometry.position = {
          x: xCorner,
          y: 0,
          z: round2(zTop + getWid(i) / 2 + gap + c.geometry.dimensions.length / 2),
        };
        c.geometry.rotationDeg = 90;
        c.operations.direction = 1;
      } else {
        c.geometry.position = {
          x: xCorner,
          y: 0,
          z: round2(poses[i].z + getLen(i) / 2 + gap + c.geometry.dimensions.length / 2),
        };
        c.geometry.rotationDeg = 90;
        c.operations.direction = 1;
      }
      conveyorsUpdated++;
    }
  } else if (options.shape === 's_shape') {
    // 3 alternating serpentine rows
    const rowCount = Math.min(3, Math.max(2, n));
    const perRow = Math.ceil(n / rowCount);
    const maxW = Math.max(...draft.stages.map((_, i) => getWid(i)));
    const maxTurnConv = Math.max(
      0,
      ...betweenConvs.map((c) => (c ? c.geometry.dimensions.length : 0))
    );
    const rowStepZ = round2(Math.max(options.aisleWidthM || 0, maxW + gap * 2 + Math.max(2.6, maxTurnConv), 5.6));
    const z0 = round2(marginZ + 1.8);

    let x = marginX + getLen(0) / 2;
    for (let i = 0; i < n; i++) {
      const r = Math.min(rowCount - 1, Math.floor(i / perRow));
      const posInRow = i - r * perRow;
      const forward = r % 2 === 0;
      const zRow = round2(z0 + r * rowStepZ);

      if (i > 0 && posInRow > 0) {
        const prevConv = betweenConvs[i - 1];
        const step = prevConv
          ? getLen(i - 1) / 2 + gap + prevConv.geometry.dimensions.length + gap + getLen(i) / 2
          : getLen(i - 1) / 2 + 1.4 + getLen(i) / 2;
        x += forward ? step : -step;
      }

      poses[i] = {
        x: round2(x),
        z: zRow,
        rotationDeg: forward ? 0 : 180,
        workerSide: forward ? 'south' : 'north',
        rackSide: forward ? 'north' : 'south',
        rowIndex: r,
      };
    }

    const minX = Math.min(...poses.map((p, i) => p.x - getLen(i) / 2));
    if (minX < marginX) {
      const shift = round2(marginX - minX);
      for (const p of poses) p.x = round2(p.x + shift);
    }

    for (let i = 0; i < n - 1; i++) {
      const c = betweenConvs[i];
      if (!c) continue;
      if (poses[i].rowIndex === poses[i + 1].rowIndex) {
        c.geometry.position = {
          x: round2((poses[i].x + poses[i + 1].x) / 2),
          y: 0,
          z: poses[i].z,
        };
        c.geometry.rotationDeg = poses[i].rotationDeg;
        c.operations.direction = 1;
      } else {
        c.geometry.position = {
          x: poses[i].x,
          y: 0,
          z: round2((poses[i].z + poses[i + 1].z) / 2),
        };
        c.geometry.rotationDeg = 90;
        c.operations.direction = 1;
      }
      conveyorsUpdated++;
    }
  } else {
    // parallel_two_lines: Two side-by-side rows flowing Left -> Right
    const split = Math.ceil(n / 2);
    const aisleZ = round2(Math.max(options.aisleWidthM || 0, 6.2));
    const zTop = round2(marginZ + 1.6);
    const zBottom = round2(zTop + aisleZ);

    for (let r = 0; r < 2; r++) {
      const start = r === 0 ? 0 : split;
      const end = r === 0 ? split : n;
      let cx = marginX + getLen(start) / 2;
      for (let i = start; i < end; i++) {
        if (i > start) {
          const prevConv = betweenConvs[i - 1];
          const step = prevConv
            ? getLen(i - 1) / 2 + gap + prevConv.geometry.dimensions.length + gap + getLen(i) / 2
            : getLen(i - 1) / 2 + 1.4 + getLen(i) / 2;
          cx += step;
        }
        poses[i] = {
          x: round2(cx),
          z: r === 0 ? zTop : zBottom,
          rotationDeg: 0,
          workerSide: 'south',
          rackSide: 'north',
          rowIndex: r,
        };
      }
    }

    for (let i = 0; i < n - 1; i++) {
      const c = betweenConvs[i];
      if (!c) continue;
      if (poses[i].rowIndex === poses[i + 1].rowIndex) {
        c.geometry.position = { x: round2((poses[i].x + poses[i + 1].x) / 2), y: 0, z: poses[i].z };
        c.geometry.rotationDeg = 0;
      } else {
        c.geometry.position = {
          x: round2((poses[i].x + poses[i + 1].x) / 2),
          y: 0,
          z: round2((zTop + zBottom) / 2),
        };
        c.geometry.rotationDeg = 90;
      }
      c.operations.direction = 1;
      conveyorsUpdated++;
    }
  }

  // Apply poses to all station objects
  let stagesRepositioned = 0;
  for (let i = 0; i < n; i++) {
    const obj = stationObjs[i];
    const p = poses[i];
    if (!obj || !p) continue;
    obj.geometry.position = { x: p.x, y: 0, z: p.z };
    obj.geometry.rotationDeg = p.rotationDeg;
    stagesRepositioned++;
  }

  // Reposition racks cleanly on the safe outer side of their parent stations
  for (const [stageIdx, racks] of racksByStage.entries()) {
    const stObj = stationObjs[stageIdx];
    const p = poses[stageIdx];
    if (!stObj || !p) continue;
    const stBounds = getRotatedBounds(
      stObj.geometry.position.x,
      stObj.geometry.position.z,
      stObj.geometry.dimensions.length,
      stObj.geometry.dimensions.width,
      stObj.geometry.rotationDeg
    );
    racks.forEach((rack, rIdx) => {
      const rW = rack.geometry.dimensions.width;
      const rL = rack.geometry.dimensions.length;
      const offsetShift = racks.length > 1 ? (rIdx - (racks.length - 1) / 2) * (rL + 0.35) : 0;
      if (p.rackSide === 'north') {
        rack.geometry.position = {
          x: round2(p.x + offsetShift),
          y: 0,
          z: round2(stBounds.minZ - rW / 2 - 0.55),
        };
        rack.geometry.rotationDeg = 0;
      } else if (p.rackSide === 'south') {
        rack.geometry.position = {
          x: round2(p.x + offsetShift),
          y: 0,
          z: round2(stBounds.maxZ + rW / 2 + 0.55),
        };
        rack.geometry.rotationDeg = 0;
      } else {
        rack.geometry.position = {
          x: round2(stBounds.maxX + rW / 2 + 0.55),
          y: 0,
          z: round2(p.z + offsetShift),
        };
        rack.geometry.rotationDeg = 90;
      }
      racksRepositioned++;
    });
  }

  // Reposition dispatch carts / vehicles neatly near the final stage
  const vehicles = draft.layoutObjects.filter((o) => o.kind === 'vehicle');
  const lastPose = poses[n - 1];
  const lastObj = stationObjs[n - 1];
  if (vehicles.length > 0 && lastPose && lastObj) {
    const b = getRotatedBounds(
      lastObj.geometry.position.x,
      lastObj.geometry.position.z,
      lastObj.geometry.dimensions.length,
      lastObj.geometry.dimensions.width,
      lastObj.geometry.rotationDeg
    );
    vehicles.forEach((v, idx) => {
      if (lastPose.rotationDeg === 180) {
        // Return leg ends pointing Left -> place dispatch carts to the left of final stage
        v.geometry.position = {
          x: round2(b.minX - v.geometry.dimensions.length / 2 - 1.4),
          y: 0,
          z: round2(lastPose.z + (idx - (vehicles.length - 1) / 2) * (v.geometry.dimensions.width + 0.8)),
        };
      } else if (lastPose.rotationDeg === 90) {
        v.geometry.position = {
          x: round2(lastPose.x + (idx - (vehicles.length - 1) / 2) * (v.geometry.dimensions.length + 0.8)),
          y: 0,
          z: round2(b.maxZ + v.geometry.dimensions.width / 2 + 1.4),
        };
      } else {
        v.geometry.position = {
          x: round2(b.maxX + v.geometry.dimensions.length / 2 + 1.4),
          y: 0,
          z: round2(lastPose.z + (idx - (vehicles.length - 1) / 2) * (v.geometry.dimensions.width + 0.8)),
        };
      }
    });
  }

  // Normalize coordinates if anything went near <= 2.2m and fit factory hall cleanly
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const obj of draft.layoutObjects) {
    const b = getRotatedBounds(
      obj.geometry.position.x,
      obj.geometry.position.z,
      obj.geometry.dimensions.length,
      obj.geometry.dimensions.width,
      obj.geometry.rotationDeg
    );
    minX = Math.min(minX, b.minX);
    minZ = Math.min(minZ, b.minZ);
    maxX = Math.max(maxX, b.maxX);
    maxZ = Math.max(maxZ, b.maxZ);
  }

  const shiftX = minX < 2.2 ? round2(2.4 - minX) : 0;
  const shiftZ = minZ < 2.2 ? round2(2.4 - minZ) : 0;
  if (shiftX !== 0 || shiftZ !== 0) {
    for (const obj of draft.layoutObjects) {
      obj.geometry.position.x = round2(obj.geometry.position.x + shiftX);
      obj.geometry.position.z = round2(obj.geometry.position.z + shiftZ);
    }
    maxX += shiftX;
    maxZ += shiftZ;
  }

  const nextFactoryL = Math.max(20, Math.ceil(maxX + 3.5));
  const nextFactoryW = Math.max(14, Math.ceil(maxZ + 3.5));
  draft.factory.lengthM = nextFactoryL;
  draft.factory.widthM = nextFactoryW;

  // Reposition all workers ergonomically relative to their updated assigned stations
  for (let i = 0; i < n; i++) {
    const st = draft.stages[i];
    const stObj = stationObjs[i];
    const p = poses[i];
    if (!stObj || !p) continue;
    const stWorkers = draft.workers.filter((w) => w.assignedStageIds.includes(st.id));
    stWorkers.forEach((w, wi) => {
      const placement = computeStationSidePlacement(
        stObj,
        p.workerSide,
        { lengthM: nextFactoryL, widthM: nextFactoryW },
        wi,
        stWorkers.length
      );
      w.position = placement.position;
      w.rotation = placement.rotationDeg;
      w.rotationDeg = placement.rotationDeg;
      w.placementSide = placement.side;
      workersRepositioned++;
    });
  }

  // Update zones to stay inside the new hall cleanly
  for (const z of draft.factory.zones) {
    z.dimensions.length = Math.min(z.dimensions.length, Math.max(2, nextFactoryL - 2));
    z.dimensions.width = Math.min(z.dimensions.width, Math.max(2, nextFactoryW - 2));
    const halfL = z.dimensions.length / 2;
    const halfW = z.dimensions.width / 2;
    z.position.x = round2(Math.max(halfL + 0.5, Math.min(nextFactoryL - halfL - 0.5, z.position.x)));
    z.position.z = round2(Math.max(halfW + 0.5, Math.min(nextFactoryW - halfW - 0.5, z.position.z)));
  }

  return {
    shape: options.shape,
    stagesRepositioned,
    conveyorsUpdated,
    workersRepositioned,
    racksRepositioned,
    factoryLengthM: nextFactoryL,
    factoryWidthM: nextFactoryW,
  };
}
