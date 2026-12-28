import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { migrateProjectSchema } from '../src/storage/indexedDb';
import { getSiteCompoundBounds, resolveWalkCollision } from '../src/three/walkCollision';
import {
  FORKLIFT_MAX_FORK_M,
  FORKLIFT_MIN_FORK_M,
  findSafeVehicleSpawn,
  stepForkliftDrive,
  stepSemiTrailerDrive,
} from '../src/three/vehicleDrivePhysics';
import { FactoryStructure } from '../src/types/project';

describe('Industrial 3D Fixes, Multi-Hangar Structures & Vehicle Driving', () => {
  it('Reference Mega-Factory uses real 3D machines on hardware GPUs and prevents door Z-fighting', () => {
    const ws3d = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/workspace/Workspace3D.tsx'),
      'utf8'
    );
    const procModels = fs.readFileSync(
      path.resolve(process.cwd(), 'src/three/proceduralModels.ts'),
      'utf8'
    );

    // 1. Logarithmic depth buffer enabled for zero Z-fighting near walls & doors
    assert.match(ws3d, /logarithmicDepthBuffer:\s*true/, 'WebGLRenderer should enable logarithmicDepthBuffer');

    // 2. Hardware GPU light-LOD threshold raised to >= 300 so 121-object Reference Mega-Factory renders real 3D machines
    assert.match(
      ws3d,
      /isSoftwareGl\s*\?\s*visibleObjs\.length\s*>=\s*25\s*:\s*visibleObjs\.length\s*>=\s*300/,
      'Hardware GPU LOD threshold should be >= 300 while keeping Software GL >= 25'
    );

    // 3. Dado strips stop cleanly before yellow door jambs (no coplanar flickering)
    assert.match(procModels, /g0\s*-\s*jambW\s*-\s*cursor\s*>\s*0\.08/, 'Dado strip must stop before door jamb');
    assert.match(procModels, /trailingDadoStart/, 'Trailing dado strip must start after door jamb');
  });

  it('getSiteCompoundBounds auto-expands compound perimeter around additional hangars', () => {
    const proj = createDesertAirCoolerProject();
    const baseBounds = getSiteCompoundBounds(proj.factory);

    const secondHangar: FactoryStructure = {
      id: 'struct_h2',
      kind: 'hangar',
      name: 'Hangar 2',
      position: { x: proj.factory.lengthM + 45, z: proj.factory.widthM * 0.5 },
      lengthM: 28,
      widthM: 18,
      heightM: 8,
      rotationDeg: 0,
      doorSide: 'south',
      doorWidthM: 6,
      visible: true,
    };

    const expanded = getSiteCompoundBounds({
      ...proj.factory,
      structures: [secondHangar],
    });

    assert.ok(
      expanded.maxX > baseBounds.maxX + 20,
      `Expected compound maxX (${expanded.maxX}) to expand past second hangar (base=${baseBounds.maxX})`
    );
    assert.ok(
      expanded.maxX >= secondHangar.position.x + secondHangar.lengthM / 2 + 12,
      'Compound fence must leave driving clearance beyond additional hangar'
    );
  });

  it('resolveWalkCollision blocks partitions, safety barriers, elevators, and solid hangar walls while allowing passage through hangar doors', () => {
    const proj = createDesertAirCoolerProject();
    proj.layoutObjects = [];
    const partition: FactoryStructure = {
      id: 'part_1',
      kind: 'partition_wall',
      name: 'Sandwich Panel Wall',
      position: { x: 15, z: 10 },
      lengthM: 8,
      widthM: 0.16,
      heightM: 3.5,
      rotationDeg: 90, // spans z = 6..14 along x = 15
      material: 'sandwich_panel',
      visible: true,
    };
    const barrier: FactoryStructure = {
      id: 'bar_1',
      kind: 'safety_barrier',
      name: 'Safety Guardrail',
      position: { x: 8, z: 5 },
      lengthM: 5,
      widthM: 0.24,
      heightM: 1.15,
      rotationDeg: 0,
      visible: true,
    };
    const elevator: FactoryStructure = {
      id: 'elev_1',
      kind: 'elevator',
      name: 'Freight Elevator',
      position: { x: 24, z: 4 },
      lengthM: 2.6,
      widthM: 2.6,
      heightM: 7.2,
      rotationDeg: 0,
      doorSide: 'south',
      floors: 2,
      capacityKg: 2000,
      visible: true,
    };
    const extraHangar: FactoryStructure = {
      id: 'hangar_2',
      kind: 'hangar',
      name: 'Hangar 2',
      position: { x: 52, z: 10 },
      lengthM: 16,
      widthM: 12,
      heightM: 7,
      rotationDeg: 0,
      doorSide: 'south', // open 6m gate centered at x=52, z=16
      doorWidthM: 6,
      visible: true,
    };
    proj.factory.structures = [partition, barrier, elevator, extraHangar];

    // 1. Walking into sandwich panel partition wall is blocked
    const hitPartition = resolveWalkCollision({
      prevX: 14.0,
      prevZ: 10.0,
      targetX: 15.6,
      targetZ: 10.0,
      currentFloor: 1,
      factory: proj.factory,
      layoutObjects: [],
    });
    assert.equal(hitPartition.collided, true);
    assert.ok(hitPartition.x < 14.9, `Expected blocked before x=15 partition, got ${hitPartition.x}`);

    // 2. Walking into steel safety barrier is blocked
    const hitBarrier = resolveWalkCollision({
      prevX: 8.0,
      prevZ: 4.0,
      targetX: 8.0,
      targetZ: 5.5,
      currentFloor: 1,
      factory: proj.factory,
      layoutObjects: [],
    });
    assert.equal(hitBarrier.collided, true);

    // 3. Walking into elevator shaft is blocked
    const hitElevator = resolveWalkCollision({
      prevX: 24.0,
      prevZ: 6.2,
      targetX: 24.0,
      targetZ: 4.5,
      currentFloor: 1,
      factory: proj.factory,
      layoutObjects: [],
    });
    assert.equal(hitElevator.collided, true);

    // 4. Driving/walking through the open south doorway of Hangar 2 succeeds
    const passGate = resolveWalkCollision({
      prevX: 52.0,
      prevZ: 17.5,
      targetX: 52.0,
      targetZ: 14.5,
      currentFloor: 1,
      factory: proj.factory,
      layoutObjects: [],
      radius: 0.72,
    });
    assert.equal(passGate.collided, false);
    assert.ok(passGate.z < 15.0, 'Should pass freely through Hangar 2 open south gate');

    // 5. Walking into Hangar 2 solid north wall is blocked
    const hitHangarWall = resolveWalkCollision({
      prevX: 52.0,
      prevZ: 2.5,
      targetX: 52.0,
      targetZ: 5.0,
      currentFloor: 1,
      factory: proj.factory,
      layoutObjects: [],
    });
    assert.equal(hitHangarWall.collided, true);
  });

  it('migrateProjectSchema preserves factory.structures on save/load round-trip', () => {
    const proj = createDesertAirCoolerProject();
    proj.factory.structures = [
      {
        id: 'st_office',
        kind: 'office_room',
        name: 'Admin Office 1',
        position: { x: 6, z: 3 },
        lengthM: 7,
        widthM: 4.5,
        heightM: 3.4,
        rotationDeg: 0,
        material: 'sandwich_panel',
        doorSide: 'south',
        doorWidthM: 1.6,
        floors: 2,
        visible: true,
      },
    ];
    const cloned = JSON.parse(JSON.stringify(proj));
    const migrated = migrateProjectSchema(cloned);
    assert.equal(migrated.factory.structures?.length, 1);
    assert.equal(migrated.factory.structures?.[0].kind, 'office_room');
    assert.equal(migrated.factory.structures?.[0].material, 'sandwich_panel');
    assert.equal(migrated.factory.structures?.[0].floors, 2);
  });

  it('Diesel Forklift accelerates, turns with Ackermann steering, and clamps hydraulic fork height', () => {
    const proj = createDesertAirCoolerProject();
    let state = findSafeVehicleSpawn('forklift', proj.factory, proj.layoutObjects);
    const startX = state.x;
    const startYaw = state.yaw;

    // Drive forward + steer right + raise forks for 1 second
    for (let i = 0; i < 30; i++) {
      state = stepForkliftDrive(state, { throttle: 1, steer: 0.6, forkDelta: 1 }, 1 / 30, proj.factory, proj.layoutObjects);
    }
    assert.ok(state.speedMps > 1.0, `Forklift should accelerate forward, got ${state.speedMps}`);
    assert.notEqual(state.yaw, startYaw, 'Forklift yaw should turn when steering');
    assert.ok(Math.hypot(state.x - startX, state.z) > 0.2, 'Forklift should displace across floor');
    assert.ok(state.forkHeightM > 1.0 && state.forkHeightM <= FORKLIFT_MAX_FORK_M, 'Forks should raise within clamp');

    // Lower forks continuously -> must clamp at FORKLIFT_MIN_FORK_M
    for (let i = 0; i < 120; i++) {
      state = stepForkliftDrive(state, { throttle: 0, steer: 0, forkDelta: -1 }, 1 / 30, proj.factory, proj.layoutObjects);
    }
    assert.equal(state.forkHeightM, FORKLIFT_MIN_FORK_M);
  });

  it('Articulated 13.6m Semi-Trailer spawns on outdoor yard, articulates smoothly in reverse without jackknife inversion, and reports nearest loading dock', () => {
    const proj = createDesertAirCoolerProject();
    let state = findSafeVehicleSpawn('semi_trailer', proj.factory, proj.layoutObjects);

    // Must spawn outside the main hall on the loading yard inside compound fence
    assert.ok(state.z > proj.factory.widthM, 'Semi-trailer must spawn outside main hall on the loading yard');
    assert.ok(state.nearestDockDistM !== null && state.nearestDockDistM > 0, 'Nearest loading dock distance should be computed');

    // Reverse with steering -> trailer articulates cleanly and stays strictly within ±78 deg
    for (let i = 0; i < 90; i++) {
      state = stepSemiTrailerDrive(state, { throttle: -1, steer: 1 }, 1 / 30, proj.factory, proj.layoutObjects);
      assert.ok(
        Math.abs(state.articulationDeg) <= 78.1,
        `Articulation angle must be clamped <= 78°, got ${state.articulationDeg}`
      );
    }
    assert.ok(Math.abs(state.articulationDeg) > 5, `Trailer should articulate while reversing with steer, got ${state.articulationDeg}°`);

    // Drive forward straight -> trailer naturally straightens behind tractor
    const artBeforeStraight = Math.abs(state.articulationDeg);
    for (let i = 0; i < 60; i++) {
      state = stepSemiTrailerDrive(state, { throttle: 1, steer: 0 }, 1 / 30, proj.factory, proj.layoutObjects);
    }
    assert.ok(
      Math.abs(state.articulationDeg) < artBeforeStraight,
      `Driving forward straight should reduce articulation (${Math.abs(state.articulationDeg)}° < ${artBeforeStraight}°)`
    );
  });
});
