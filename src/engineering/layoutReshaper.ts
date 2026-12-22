import { FactoryZone, LayoutObject, ProjectData } from '../types/project';
import { computeStationSidePlacement, CardinalPlacementSide, normalizeRotationDeg } from './conveyorWorkerAssignment';
import { getRotatedBounds } from '../utils/units';

export type LineLayoutShape =
  | 'u_shape'
  | 'u_shape_90'
  | 'l_shape'
  | 's_shape'
  | 'straight'
  | 'parallel_two_lines';

export interface SupermarketLayoutSpec {
  enabled: boolean;
  /** Which side of the factory to place the consolidated Supermarket zone */
  side?: 'left' | 'right' | 'north' | 'south';
  /** 1-based stage numbers OR welder/machine numbers to exclude from raw-material racks (e.g. [5, 7]) */
  excludeMachineNumbers?: number[];
  /** Keywords (stage or machine names) to exclude (e.g. ["welder 5", "welder 7", "finishing", "cart"]) */
  excludeKeywords?: string[];
  /** Automatically skip finish-only / batch-loading stages */
  excludeFinishOnly?: boolean;
}

export interface ReshapeLayoutOptions {
  shape: LineLayoutShape;
  /** Rotate layout orientation (90° turns U-shape into Left Wing -> Bottom Middle -> Right Wing) */
  orientationDeg?: 0 | 90 | 180 | 270;
  /** Exact stage counts for 3-wing U-cell: [leftWingCount, middleSpanCount, rightWingCount] e.g. [2, 4, 2] */
  legCounts?: [number, number, number];
  /** Optional 1-based stage index after which the U/L turn occurs */
  turnAfterStage?: number;
  /** Center-to-center aisle distance between rows/wings (meters) */
  aisleWidthM?: number;
  /** Minimum clear gap between a station and an adjacent connecting conveyor (meters) */
  junctionGapM?: number;
  /** Optional organized Raw Material Supermarket with per-machine labeled racks */
  supermarket?: SupermarketLayoutSpec;
  /** Optional placement for Finished Goods zone & dispatch carts ('center' puts FG in the U-cell courtyard!) */
  finishedGoodsLocation?: 'center' | 'end' | 'left' | 'right';
}

export interface ReshapeLayoutOutcome {
  shape: LineLayoutShape;
  stagesRepositioned: number;
  conveyorsUpdated: number;
  workersRepositioned: number;
  racksRepositioned: number;
  supermarketRacksCreated: number;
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

  if (fromSt.conveyorObjectId && !sharedConveyorIds.has(fromSt.conveyorObjectId)) {
    const c = draft.layoutObjects.find((o) => o.id === fromSt.conveyorObjectId && o.kind === 'conveyor');
    if (c) return c;
  }

  if (fromObj && toObj) {
    for (const cid of fromObj.connectedToIds || []) {
      if (sharedConveyorIds.has(cid)) continue;
      const c = draft.layoutObjects.find((o) => o.id === cid && o.kind === 'conveyor');
      if (c && (c.connectedToIds || []).includes(toObj.id)) return c;
    }
  }

  return undefined;
}

function mapRacksToStages(
  draft: ProjectData,
  stationObjs: Array<LayoutObject | undefined>
): Map<number, LayoutObject[]> {
  const map = new Map<number, LayoutObject[]>();
  const storages = draft.layoutObjects.filter((o) => o.kind === 'storage');
  for (const rack of storages) {
    let matchedIdx = -1;
    if (rack.stageId) {
      matchedIdx = draft.stages.findIndex((s) => s.id === rack.stageId);
    }
    if (matchedIdx < 0) {
      matchedIdx = draft.stages.findIndex((s) => rack.id.includes(s.id));
    }
    if (matchedIdx < 0) {
      let bestDist = Infinity;
      stationObjs.forEach((stObj, idx) => {
        if (!stObj) return;
        const d = Math.hypot(
          rack.geometry.position.x - stObj.geometry.position.x,
          rack.geometry.position.z - stObj.geometry.position.z
        );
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

function isStageExcludedFromSupermarket(
  stageName: string,
  stageCode: string,
  batchMode: string | undefined,
  stageOneBased: number,
  spec: SupermarketLayoutSpec
): boolean {
  const lower = `${stageName} ${stageCode}`.toLowerCase();
  if (batchMode === 'collect_batch' || /cart|pallet|dispatch|عربي|ترولي|فينش|صنفر|finish|grind|polish|test|اختبار|تغليف|pack/i.test(lower)) {
    return true;
  }
  if (spec.excludeFinishOnly !== false && /finish\s*weld|تكميل\s*لحام|بدون\s*صاج|no\s*sheet/i.test(lower)) {
    return true;
  }
  for (const kw of spec.excludeKeywords || []) {
    if (kw && lower.includes(kw.toLowerCase())) return true;
  }
  for (const num of spec.excludeMachineNumbers || []) {
    // Match explicit machine number in name (e.g. "Welder 5" / "لحام 5" / "ماكينة 5")
    const re = new RegExp(`(?:welder|machine|station|لحام|ماكين[ةه]|محط[ةه])\\s*#?${num}(?!\\d)`, 'i');
    if (re.test(lower)) return true;
    // Also fallback if stage name is generic and matches 1-based stage index when no numbered machines exist
    if (stageOneBased === num && !/(?:welder|لحام)\s*\d/i.test(lower)) return true;
  }
  return false;
}

/**
 * Rotates the entire current factory layout (all layout objects, conveyors, workers, zones)
 * cleanly by 90°, 180°, or 270° clockwise around its bounding center and auto-fits the hall.
 */
export function rotateEntireLayoutInPlace(
  draft: ProjectData,
  angleDeg: 90 | 180 | 270
): { objectsRotated: number; workersRotated: number; factoryLengthM: number; factoryWidthM: number } {
  const rad = (angleDeg * Math.PI) / 180;
  const cosA = Math.round(Math.cos(rad));
  const sinA = Math.round(Math.sin(rad));

  const cx = draft.factory.lengthM / 2;
  const cz = draft.factory.widthM / 2;

  const rotPt = (x: number, z: number) => {
    const dx = x - cx;
    const dz = z - cz;
    // Standard 2D XZ clockwise rotation matching MK LineSim's rotationDeg convention
    const nx = cx + dx * cosA - dz * sinA;
    const nz = cz + dx * sinA + dz * cosA;
    return { x: round2(nx), z: round2(nz) };
  };

  for (const obj of draft.layoutObjects) {
    const p = rotPt(obj.geometry.position.x, obj.geometry.position.z);
    obj.geometry.position.x = p.x;
    obj.geometry.position.z = p.z;
    obj.geometry.rotationDeg = normalizeRotationDeg((obj.geometry.rotationDeg || 0) + angleDeg);
  }

  for (const w of draft.workers) {
    const p = rotPt(w.position.x, w.position.z);
    w.position.x = p.x;
    w.position.z = p.z;
    const nextRot = normalizeRotationDeg((w.rotationDeg ?? w.rotation ?? 0) + angleDeg);
    w.rotation = nextRot;
    w.rotationDeg = nextRot;
  }

  for (const z of draft.factory.zones) {
    const p = rotPt(z.position.x, z.position.z);
    z.position.x = p.x;
    z.position.z = p.z;
    if (angleDeg === 90 || angleDeg === 270) {
      const tmp = z.dimensions.length;
      z.dimensions.length = z.dimensions.width;
      z.dimensions.width = tmp;
    }
  }

  // Normalize all positions inside [2.5, hall - 2.5]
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
  for (const w of draft.workers) {
    minX = Math.min(minX, w.position.x - 0.4);
    minZ = Math.min(minZ, w.position.z - 0.4);
    maxX = Math.max(maxX, w.position.x + 0.4);
    maxZ = Math.max(maxZ, w.position.z + 0.4);
  }

  const shiftX = Number.isFinite(minX) ? round2(2.8 - minX) : 0;
  const shiftZ = Number.isFinite(minZ) ? round2(2.8 - minZ) : 0;
  for (const obj of draft.layoutObjects) {
    obj.geometry.position.x = round2(obj.geometry.position.x + shiftX);
    obj.geometry.position.z = round2(obj.geometry.position.z + shiftZ);
  }
  for (const w of draft.workers) {
    w.position.x = round2(w.position.x + shiftX);
    w.position.z = round2(w.position.z + shiftZ);
  }
  for (const z of draft.factory.zones) {
    z.position.x = round2(z.position.x + shiftX);
    z.position.z = round2(z.position.z + shiftZ);
  }

  const nextL = Math.max(18, Math.ceil((Number.isFinite(maxX) ? maxX + shiftX : draft.factory.lengthM) + 3.2));
  const nextW = Math.max(14, Math.ceil((Number.isFinite(maxZ) ? maxZ + shiftZ : draft.factory.widthM) + 3.2));
  draft.factory.lengthM = nextL;
  draft.factory.widthM = nextW;

  for (const z of draft.factory.zones) {
    z.dimensions.length = Math.min(z.dimensions.length, Math.max(2, nextL - 2));
    z.dimensions.width = Math.min(z.dimensions.width, Math.max(2, nextW - 2));
    z.position.x = round2(
      Math.max(z.dimensions.length / 2 + 0.5, Math.min(nextL - z.dimensions.length / 2 - 0.5, z.position.x))
    );
    z.position.z = round2(
      Math.max(z.dimensions.width / 2 + 0.5, Math.min(nextW - z.dimensions.width / 2 - 0.5, z.position.z))
    );
  }

  return {
    objectsRotated: draft.layoutObjects.length,
    workersRotated: draft.workers.length,
    factoryLengthM: nextL,
    factoryWidthM: nextW,
  };
}

/**
 * Physically reshapes an existing production line in-place (preserving 100% of stages,
 * cycle times, workers, products, changeover matrices, and economics) into:
 * - U-Shape (Horizontal U-Cell: Top Left->Right, 90° Right Turn, Bottom Right->Left)
 * - U-Shape 90° / Custom-Wing U-Cell (Left Wing Top->Bottom, Middle Span Left->Right, Right Wing Bottom->Top,
 *   with custom legCounts like [2, 4, 2], optional organized Left Supermarket excluding specific machines,
 *   and optional Center Courtyard Finished Goods Area!)
 * - L-Shape, S-Shape, Straight Line, Parallel Two Lines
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
      supermarketRacksCreated: 0,
      factoryLengthM: draft.factory.lengthM,
      factoryWidthM: draft.factory.widthM,
    };
  }

  const gap = Math.max(0.16, options.junctionGapM ?? 0.2);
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

  const racksByStage = mapRacksToStages(draft, stationObjs);

  const betweenConvs: Array<LayoutObject | undefined> = [];
  for (let i = 0; i < n - 1; i++) {
    betweenConvs.push(findDedicatedConveyorBetween(draft, i, i + 1, sharedConveyorIds));
  }

  const getLen = (i: number) => Math.max(0.8, stationObjs[i]?.geometry.dimensions.length || 1.8);
  const getWid = (i: number) => Math.max(0.7, stationObjs[i]?.geometry.dimensions.width || 1.4);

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
  let supermarketRacksCreated = 0;

  // Clean previous synthetic AI turn conveyors
  draft.layoutObjects = draft.layoutObjects.filter((o) => !o.id.startsWith('conv_ai_turn_'));

  const marginX = options.supermarket?.enabled && (options.supermarket.side ?? 'left') === 'left' ? 11.5 : 5.5;
  const marginZ = 5.5;

  const mainSharedBelt = isSharedLongBelt
    ? draft.layoutObjects.find((o) => o.id === Array.from(sharedConveyorIds)[0])
    : undefined;
  const sharedBeltHalfW = (mainSharedBelt?.geometry.dimensions.width || 0.8) / 2;
  const getSharedOffset = (i: number) => round2(sharedBeltHalfW + getWid(i) / 2 + 0.18);

  const isVertical3WingU =
    options.shape === 'u_shape_90' ||
    (options.shape === 'u_shape' && (options.orientationDeg === 90 || options.orientationDeg === 270 || Boolean(options.legCounts)));

  // Track courtyard center for optional Finished Goods placement
  let courtyardBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;

  if (isVertical3WingU) {
    // === 90°-ROTATED 3-WING U-CELL (Starts LEFT -> Down Left Wing -> Across Middle -> Up Right Wing -> Ends RIGHT!) ===
    // Example: legCounts = [2, 4, 2] puts 2 in Left Wing, 4 in Middle Span, rest in Right Wing!
    let leftCount = Math.max(1, Math.floor(n / 4));
    let midCount = Math.max(1, Math.ceil(n / 2));
    if (options.legCounts) {
      leftCount = Math.max(1, Math.min(n - 2, Math.round(options.legCounts[0])));
      midCount = Math.max(1, Math.min(n - leftCount - 1, Math.round(options.legCounts[1])));
    } else if (n >= 8) {
      // Smart default: e.g., for 8-10 stages -> 2 Left, 4 Middle, remaining Right
      leftCount = 2;
      midCount = Math.min(4, Math.max(2, n - 4));
    }
    const rightStartIdx = leftCount + midCount;

    // 1. Place Middle Horizontal Span (leftCount .. rightStartIdx - 1) going Left -> Right (rotation = 0)
    // First compute vertical depth needed for Left Wing and Right Wing so zBottom leaves generous room!
    let leftWingHeight = 0;
    for (let i = 0; i < leftCount; i++) {
      leftWingHeight += getLen(i);
      if (i < leftCount - 1) {
        const c = betweenConvs[i];
        leftWingHeight += c ? gap * 2 + c.geometry.dimensions.length : 1.4;
      }
    }
    let rightWingHeight = 0;
    for (let i = rightStartIdx; i < n; i++) {
      rightWingHeight += getLen(i);
      if (i < n - 1) {
        const c = betweenConvs[i];
        rightWingHeight += c ? gap * 2 + c.geometry.dimensions.length : 1.4;
      }
    }
    const maxWingDepth = Math.max(leftWingHeight, rightWingHeight, 7.5);
    const zTopAnchor = round2(marginZ + 1.5);
    // zBottom sits safely below the bottom-most stage of Left & Right wings
    const zBottom = round2(zTopAnchor + maxWingDepth + 2.6);

    // Place Left Wing (0 .. leftCount - 1) going Top -> Bottom (rotation = 90) along xLeft!
    // Position bottom-most Left Wing stage cleanly above zBottom with room for the corner turn
    const xLeft = round2(marginX + 1.6);
    // Compute Left Wing positions bottom-up from zBottom - cornerOffset so corner is tight & symmetric
    const leftCornerConv = betweenConvs[leftCount - 1];
    const leftWingZ: number[] = new Array(leftCount);
    let curZ = zBottom - getWid(leftCount) / 2 - 1.4 - getLen(leftCount - 1) / 2;
    for (let i = leftCount - 1; i >= 0; i--) {
      leftWingZ[i] = round2(curZ);
      if (i > 0) {
        const c = betweenConvs[i - 1];
        const step = c ? getLen(i) / 2 + gap + c.geometry.dimensions.length + gap + getLen(i - 1) / 2 : getLen(i) / 2 + 1.4 + getLen(i - 1) / 2;
        curZ -= step;
      }
    }
    // Shift whole layout down if top of Left Wing went above zTopAnchor
    const minLeftZ = leftWingZ[0] - getLen(0) / 2;
    const shiftDownZ = minLeftZ < zTopAnchor ? round2(zTopAnchor - minLeftZ) : 0;
    const finalZBottom = round2(zBottom + shiftDownZ);
    for (let i = 0; i < leftCount; i++) {
      poses[i] = {
        x: xLeft,
        z: round2(leftWingZ[i] + shiftDownZ),
        rotationDeg: 90,
        workerSide: 'east',
        rackSide: 'west',
        rowIndex: 0,
      };
    }

    // Place Middle Horizontal Span (leftCount .. rightStartIdx - 1) going Left -> Right (rotation = 0) along finalZBottom
    let cursorX =
      xLeft +
      (leftCornerConv
        ? getWid(leftCount - 1) / 2 + gap + leftCornerConv.geometry.dimensions.length + gap + getLen(leftCount) / 2
        : getWid(leftCount - 1) / 2 + 2.0 + getLen(leftCount) / 2);

    for (let i = leftCount; i < rightStartIdx; i++) {
      if (i > leftCount) {
        const prevConv = betweenConvs[i - 1];
        const step = prevConv
          ? getLen(i - 1) / 2 + gap + prevConv.geometry.dimensions.length + gap + getLen(i) / 2
          : getLen(i - 1) / 2 + 1.4 + getLen(i) / 2;
        cursorX += step;
      }
      poses[i] = {
        x: round2(cursorX),
        z: finalZBottom,
        rotationDeg: 0,
        workerSide: 'north',
        rackSide: 'south',
        rowIndex: 1,
      };
    }

    // Place Right Wing (rightStartIdx .. n - 1) going Bottom -> Top (rotation = 270) along xRight!
    const rightCornerConv = betweenConvs[rightStartIdx - 1];
    const xRight = round2(
      poses[rightStartIdx - 1].x +
        (rightCornerConv
          ? getLen(rightStartIdx - 1) / 2 + gap + rightCornerConv.geometry.dimensions.length + gap + getWid(rightStartIdx) / 2
          : getLen(rightStartIdx - 1) / 2 + 2.0 + getWid(rightStartIdx) / 2)
    );

    let curUpZ = finalZBottom - getWid(rightStartIdx - 1) / 2 - 1.4 - getLen(rightStartIdx) / 2;
    for (let i = rightStartIdx; i < n; i++) {
      if (i > rightStartIdx) {
        const prevConv = betweenConvs[i - 1];
        const step = prevConv
          ? getLen(i - 1) / 2 + gap + prevConv.geometry.dimensions.length + gap + getLen(i) / 2
          : getLen(i - 1) / 2 + 1.4 + getLen(i) / 2;
        curUpZ -= step;
      }
      poses[i] = {
        x: xRight,
        z: round2(curUpZ),
        rotationDeg: 270,
        workerSide: 'west',
        rackSide: 'east',
        rowIndex: 2,
      };
    }

    // If Right Wing extends above top margin, shift ALL poses down cleanly
    const topMostZ = Math.min(...poses.map((p, i) => p.z - (p.rotationDeg === 90 || p.rotationDeg === 270 ? getLen(i) / 2 : getWid(i) / 2)));
    if (topMostZ < zTopAnchor) {
      const extraDown = round2(zTopAnchor - topMostZ);
      for (const p of poses) p.z = round2(p.z + extraDown);
    }

    const middleZ = poses[leftCount].z;

    // Position ALL inter-stage conveyors along Left Wing (90°), Corners (0°), Middle Span (0°), Right Wing (270°)
    for (let i = 0; i < n - 1; i++) {
      const c = betweenConvs[i];
      if (!c) continue;
      if (i < leftCount - 1) {
        // Vertical down on Left Wing
        c.geometry.position = {
          x: xLeft,
          y: 0,
          z: round2(poses[i].z + getLen(i) / 2 + gap + c.geometry.dimensions.length / 2),
        };
        c.geometry.rotationDeg = 90;
        c.operations.direction = 1;
      } else if (i === leftCount - 1) {
        // Bottom-left corner connector feeding Middle Span
        c.geometry.position = {
          x: round2(xLeft + getWid(i) / 2 + gap + c.geometry.dimensions.length / 2),
          y: 0,
          z: middleZ,
        };
        c.geometry.rotationDeg = 0;
        c.operations.direction = 1;
      } else if (i < rightStartIdx - 1) {
        // Middle horizontal span (Left -> Right)
        c.geometry.position = {
          x: round2(poses[i].x + getLen(i) / 2 + gap + c.geometry.dimensions.length / 2),
          y: 0,
          z: middleZ,
        };
        c.geometry.rotationDeg = 0;
        c.operations.direction = 1;
      } else if (i === rightStartIdx - 1) {
        // Bottom-right corner connector feeding Right Wing
        c.geometry.position = {
          x: round2(poses[i].x + getLen(i) / 2 + gap + c.geometry.dimensions.length / 2),
          y: 0,
          z: middleZ,
        };
        c.geometry.rotationDeg = 0;
        c.operations.direction = 1;
      } else {
        // Vertical UP on Right Wing (270°)
        c.geometry.position = {
          x: xRight,
          y: 0,
          z: round2(poses[i].z - getLen(i) / 2 - gap - c.geometry.dimensions.length / 2),
        };
        c.geometry.rotationDeg = 270;
        c.operations.direction = 1;
      }
      conveyorsUpdated++;
    }

    // Record safe interior U-cell courtyard bounds (between Left Wing, Right Wing, and above Middle Span)
    const topCourtyardZ = Math.min(poses[0].z, poses[n - 1].z);
    courtyardBounds = {
      minX: round2(xLeft + 2.6),
      maxX: round2(xRight - 2.6),
      minZ: round2(topCourtyardZ),
      maxZ: round2(middleZ - 2.8),
    };
  } else if (options.shape === 'straight') {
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

    const minStageLeft = Math.min(...poses.map((p, i) => p.x - getLen(i) / 2));
    if (minStageLeft < marginX) {
      const shiftX = round2(marginX - minStageLeft);
      for (const p of poses) p.x = round2(p.x + shiftX);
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
          x: poses[i].x,
          y: 0,
          z: round2((zTop + zBottom) / 2),
        };
        c.geometry.rotationDeg = 90;
        c.operations.direction = 1;
      } else {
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

    courtyardBounds = {
      minX: round2(Math.min(...poses.map((p) => p.x)) + 2.0),
      maxX: round2(Math.max(...poses.map((p) => p.x)) - 2.0),
      minZ: round2(zTop + 2.2),
      maxZ: round2(zBottom - 2.2),
    };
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
    const rowCount = Math.min(3, Math.max(2, n));
    const perRow = Math.ceil(n / rowCount);
    const maxW = Math.max(...draft.stages.map((_, i) => getWid(i)));
    const maxTurnConv = Math.max(0, ...betweenConvs.map((c) => (c ? c.geometry.dimensions.length : 0)));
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
    // parallel_two_lines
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
        c.geometry.position = {
          x: round2(poses[i].x + getLen(i) / 2 + gap + c.geometry.dimensions.length / 2),
          y: 0,
          z: poses[i].z,
        };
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

  // Handle Organized Supermarket vs Per-Station Racks
  if (options.supermarket?.enabled) {
    // Consolidate all raw material racks into an organized, clearly labeled Supermarket Zone!
    draft.layoutObjects = draft.layoutObjects.filter((o) => o.kind !== 'storage');
    draft.factory.zones = draft.factory.zones.filter((z) => !z.id.startsWith('zone_ai_supermarket'));

    const eligibleStages = draft.stages
      .map((st, idx) => ({ st, idx }))
      .filter(({ st, idx }) => !isStageExcludedFromSupermarket(st.name, st.code, st.batchMode, idx + 1, options.supermarket!));

    const smSide = options.supermarket.side ?? 'left';
    const smRackL = 1.6;
    const smRackW = 1.0;
    const pitchZ = 1.65;

    const minStationX = Math.min(
      ...poses.map((p, i) => p.x - (p.rotationDeg === 90 || p.rotationDeg === 270 ? getWid(i) / 2 : getLen(i) / 2))
    );
    const maxStationX = Math.max(
      ...poses.map((p, i) => p.x + (p.rotationDeg === 90 || p.rotationDeg === 270 ? getWid(i) / 2 : getLen(i) / 2))
    );
    const minStationZ = Math.min(...poses.map((p) => p.z));

    const cols = eligibleStages.length > 6 ? 2 : 1;
    const rows = Math.ceil(eligibleStages.length / cols);
    const baseSmX = smSide === 'right' ? round2(maxStationX + 4.0) : round2(Math.max(2.6, minStationX - 4.4 - (cols - 1) * 2.3));
    const baseSmZ = round2(Math.max(3.6, minStationZ));

    eligibleStages.forEach(({ st }, idx) => {
      const col = Math.floor(idx / rows);
      const row = idx % rows;
      const rx = round2(baseSmX + col * 2.2);
      const rz = round2(baseSmZ + row * pitchZ);
      const rackObj: LayoutObject = {
        id: `rack_sm_${st.id}`,
        name: `Supermarket · ${st.name}`,
        kind: 'storage',
        category: 'storage_rack',
        templateId: 'tpl_storage_rack',
        productionLineId: 'line_ai_main',
        stageId: st.id,
        connectedToIds: [],
        geometry: {
          position: { x: rx, y: 0, z: rz },
          dimensions: { length: smRackL, width: smRackW, height: 1.8 },
          rotationDeg: 0,
          clearanceM: 0.35,
        },
        operations: {
          processingTimeSec: 0,
          setupTimeSec: 0,
          loadingTimeSec: 0,
          unloadingTimeSec: 0,
          capacity: 60,
          availability: 1,
          mtbfSec: 0,
          mttrSec: 0,
          requiredOperators: 0,
        },
        rendering: { color: '#059669', visible: true, locked: false, layer: 'storage' },
      };
      draft.layoutObjects.push(rackObj);
      supermarketRacksCreated++;
    });

    const smZoneL = round2(cols * 2.2 + 1.4);
    const smZoneW = round2(Math.max(4.0, rows * pitchZ + 1.4));
    const smZone: FactoryZone = {
      id: 'zone_ai_supermarket',
      name: 'Raw Material Supermarket (سوبرماركت الخامات)',
      type: 'raw_storage',
      position: {
        x: round2(baseSmX + ((cols - 1) * 2.2) / 2),
        y: 0,
        z: round2(baseSmZ + ((rows - 1) * pitchZ) / 2),
      },
      dimensions: { length: smZoneL, width: smZoneW },
      rotationDeg: 0,
      color: '#10B981',
      locked: false,
      visible: true,
    };
    draft.factory.zones.push(smZone);
  } else {
    // Reposition existing racks cleanly on the safe outer side of their parent stations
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
        } else if (p.rackSide === 'west') {
          rack.geometry.position = {
            x: round2(stBounds.minX - rW / 2 - 0.55),
            y: 0,
            z: round2(p.z + offsetShift),
          };
          rack.geometry.rotationDeg = 90;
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
  }

  // Place Finished Goods Zone & Dispatch Carts (in U-cell CENTER courtyard if requested!)
  const vehicles = draft.layoutObjects.filter((o) => o.kind === 'vehicle');
  if (options.finishedGoodsLocation === 'center' && courtyardBounds) {
    draft.factory.zones = draft.factory.zones.filter((z) => !z.id.startsWith('zone_ai_fg_center'));
    const cx = round2((courtyardBounds.minX + courtyardBounds.maxX) / 2);
    const cz = round2((courtyardBounds.minZ + courtyardBounds.maxZ) / 2);
    const fgL = round2(Math.max(3.6, Math.min(8.5, courtyardBounds.maxX - courtyardBounds.minX - 1.2)));
    const fgW = round2(Math.max(3.0, Math.min(5.5, courtyardBounds.maxZ - courtyardBounds.minZ - 1.0)));

    draft.factory.zones.push({
      id: 'zone_ai_fg_center',
      name: 'Finished Goods Area (منطقة المنتج التام)',
      type: 'finished_storage',
      position: { x: cx, y: 0, z: cz },
      dimensions: { length: fgL, width: fgW },
      rotationDeg: 0,
      color: '#6366F1',
      locked: false,
      visible: true,
    });

    vehicles.forEach((v, idx) => {
      v.geometry.position = {
        x: round2(cx + (idx - (vehicles.length - 1) / 2) * (v.geometry.dimensions.length + 0.7)),
        y: 0,
        z: cz,
      };
      v.geometry.rotationDeg = 0;
    });
  } else {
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
        } else if (lastPose.rotationDeg === 270) {
          v.geometry.position = {
            x: round2(lastPose.x + (idx - (vehicles.length - 1) / 2) * (v.geometry.dimensions.length + 0.8)),
            y: 0,
            z: round2(b.minZ - v.geometry.dimensions.width / 2 - 1.4),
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
  }

  // Normalize coordinates inside [2.4, hall - 3.5] and fit factory hall cleanly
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
  for (const z of draft.factory.zones) {
    minX = Math.min(minX, z.position.x - z.dimensions.length / 2);
    minZ = Math.min(minZ, z.position.z - z.dimensions.width / 2);
    maxX = Math.max(maxX, z.position.x + z.dimensions.length / 2);
    maxZ = Math.max(maxZ, z.position.z + z.dimensions.width / 2);
  }

  const shiftX = minX < 2.2 ? round2(2.5 - minX) : 0;
  const shiftZ = minZ < 2.2 ? round2(2.5 - minZ) : 0;
  if (shiftX !== 0 || shiftZ !== 0) {
    for (const obj of draft.layoutObjects) {
      obj.geometry.position.x = round2(obj.geometry.position.x + shiftX);
      obj.geometry.position.z = round2(obj.geometry.position.z + shiftZ);
    }
    for (const z of draft.factory.zones) {
      z.position.x = round2(z.position.x + shiftX);
      z.position.z = round2(z.position.z + shiftZ);
    }
    maxX += shiftX;
    maxZ += shiftZ;
  }

  const nextFactoryL = Math.max(20, Math.ceil(maxX + 3.5));
  const nextFactoryW = Math.max(16, Math.ceil(maxZ + 3.5));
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

  // Clamp all zones cleanly inside new hall bounds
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
    supermarketRacksCreated,
    factoryLengthM: nextFactoryL,
    factoryWidthM: nextFactoryW,
  };
}
