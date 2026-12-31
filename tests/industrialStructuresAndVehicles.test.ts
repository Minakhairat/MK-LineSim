import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { createDesertAirCoolerProject } from '../src/data/sampleProject';
import { migrateProjectSchema } from '../src/storage/indexedDb';
import { getSiteCompoundBounds, resolveWalkCollision } from '../src/three/walkCollision';
import {
  FORKLIFT_MAX_FORK_M,
  FORKLIFT_MIN_FORK_M,
  buildArticulatedSemiTruckRig,
  buildDrivableForkliftRig,
  findSafeVehicleSpawn,
  stepForkliftDrive,
  stepSemiTrailerDrive,
} from '../src/three/vehicleDrivePhysics';
import {
  buildFactoryEnvironmentGroup,
  buildFactoryStructuresGroup,
  disposeThreeObject,
} from '../src/three/proceduralModels';
import { FactoryAudioEngine } from '../src/three/factoryAudioEngine';
import { FactoryStructure } from '../src/types/project';

describe('Industrial 3D Fixes, Multi-Hangar Structures, Vehicle Rigs & Audio Engine', () => {
  it('3D hangar door frame geometry has zero coplanar overlapping faces (real Box3 Z-fighting check) and hardware GPU LOD >= 300', () => {
    const ws3d = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/workspace/Workspace3D.tsx'),
      'utf8'
    );
    assert.match(ws3d, /logarithmicDepthBuffer:\s*true/, 'WebGLRenderer should enable logarithmicDepthBuffer');
    assert.match(
      ws3d,
      /isSoftwareGl\s*\?\s*visibleObjs\.length\s*>=\s*(?:25|60|260)\s*:\s*visibleObjs\.length\s*>=\s*300/,
      'Hardware GPU LOD threshold should be >= 300 while keeping Software GL capped for extreme scenes'
    );

    // Real geometric check on built Three.js hangar wall & open gate meshes
    const proj = createDesertAirCoolerProject();
    const envGroup = buildFactoryEnvironmentGroup(
      proj.factory.lengthM,
      proj.factory.widthM,
      proj.factory.heightM,
      'industrial_hangar',
      false,
      true,
      proj.factory.zones,
      proj.factory.openings
    );
    envGroup.updateMatrixWorld(true);

    // Collect every box mesh intersecting the south wall gate neighborhood (z near W=20)
    const southBoxes: Array<{ box: THREE.Box3; color: number }> = [];
    envGroup.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || !(m.geometry instanceof THREE.BoxGeometry)) return;
      const box = new THREE.Box3().setFromObject(m);
      if (box.min.z <= proj.factory.widthM + 0.5 && box.max.z >= proj.factory.widthM - 0.5 && box.max.y > 0.2) {
        const mat = m.material as THREE.MeshStandardMaterial;
        southBoxes.push({ box, color: mat?.color ? mat.color.getHex() : 0 });
      }
    });
    assert.ok(southBoxes.length >= 6, `Expected south wall + door jambs + dado + lintel meshes, got ${southBoxes.length}`);

    // Verify NO two distinct-material wall/dado/jamb/lintel meshes share coplanar Z faces with overlapping X and Y extents
    const EPS = 0.002;
    let coplanarOverlaps = 0;
    for (let i = 0; i < southBoxes.length; i++) {
      for (let j = i + 1; j < southBoxes.length; j++) {
        const a = southBoxes[i];
        const b = southBoxes[j];
        if (a.color === b.color) continue;
        const overlapX = Math.min(a.box.max.x, b.box.max.x) - Math.max(a.box.min.x, b.box.min.x);
        const overlapY = Math.min(a.box.max.y, b.box.max.y) - Math.max(a.box.min.y, b.box.min.y);
        if (overlapX > 0.02 && overlapY > 0.02) {
          const sameMinZ = Math.abs(a.box.min.z - b.box.min.z) < EPS;
          const sameMaxZ = Math.abs(a.box.max.z - b.box.max.z) < EPS;
          if (sameMinZ || sameMaxZ) {
            coplanarOverlaps++;
          }
        }
      }
    }
    disposeThreeObject(envGroup);
    assert.equal(
      coplanarOverlaps,
      0,
      `Found ${coplanarOverlaps} coplanar Z-fighting face overlap(s) on south hangar gate/wall/dado`
    );
  });

  it('buildFactoryStructuresGroup constructs valid 3D Three.js geometry for all 5 structure kinds', () => {
    const structures: FactoryStructure[] = [
      { id: 's1', kind: 'hangar', name: 'Hangar 2', position: { x: 48, z: 10 }, lengthM: 20, widthM: 14, heightM: 7, rotationDeg: 0, doorSide: 'south', doorWidthM: 6, visible: true },
      { id: 's2', kind: 'office_room', name: 'Office 1', position: { x: 6, z: 4 }, lengthM: 7, widthM: 4.5, heightM: 3.4, rotationDeg: 0, material: 'sandwich_panel', doorSide: 'south', doorWidthM: 1.6, floors: 2, visible: true },
      { id: 's3', kind: 'partition_wall', name: 'Sandwich Wall', position: { x: 15, z: 10 }, lengthM: 8, widthM: 0.14, heightM: 3.5, rotationDeg: 90, material: 'sandwich_panel', visible: true },
      { id: 's4', kind: 'safety_barrier', name: 'Guardrail', position: { x: 10, z: 6 }, lengthM: 6, widthM: 0.24, heightM: 1.15, rotationDeg: 0, visible: true },
      { id: 's5', kind: 'elevator', name: 'Freight Lift', position: { x: 25, z: 3 }, lengthM: 2.6, widthM: 2.6, heightM: 7.2, rotationDeg: 0, doorSide: 'south', floors: 2, capacityKg: 2000, visible: true },
    ];
    const group = buildFactoryStructuresGroup(structures, false, true);
    group.updateMatrixWorld(true);
    assert.equal(group.children.length, 5, 'Expected 5 structure sub-groups');
    for (const child of group.children) {
      let meshCount = 0;
      child.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) meshCount++;
      });
      assert.ok(meshCount >= 4, `Structure ${child.name} must contain real 3D meshes, got ${meshCount}`);
      const bb = new THREE.Box3().setFromObject(child);
      assert.ok(bb.max.y > bb.min.y + 0.5, `Structure ${child.name} must have non-trivial 3D height`);
    }
    disposeThreeObject(group);
  });

  it('buildDrivableForkliftRig and buildArticulatedSemiTruckRig build valid 3D vehicle rigs with expected dimensions', () => {
    const forkRig = buildDrivableForkliftRig();
    forkRig.root.updateMatrixWorld(true);
    const forkBox = new THREE.Box3().setFromObject(forkRig.root);
    const forkSize = new THREE.Vector3();
    forkBox.getSize(forkSize);
    assert.ok(forkSize.y >= 2.2 && forkSize.y <= 3.2, `Forklift height should be ~2.6m, got ${forkSize.y.toFixed(2)}m`);
    assert.ok(forkRig.carriage.children.length >= 4, 'Forklift carriage must contain backrest and twin steel forks');
    assert.ok(forkRig.steeringWheel.children.length >= 2, 'Forklift steering wheel must be mounted');

    const truckRig = buildArticulatedSemiTruckRig();
    truckRig.root.updateMatrixWorld(true);
    const trailerBox = new THREE.Box3().setFromObject(truckRig.trailerGroup);
    const trailerSize = new THREE.Vector3();
    trailerBox.getSize(trailerSize);
    assert.ok(
      trailerSize.z >= 13.0 && trailerSize.z <= 14.2,
      `Articulated semi-trailer length should be ~13.6m, got ${trailerSize.z.toFixed(2)}m`
    );
    assert.ok(truckRig.tractorGroup.children.length >= 10, 'Tractor unit must have cab, wheels, mirrors, fifth-wheel');

    disposeThreeObject(forkRig.root);
    disposeThreeObject(truckRig.root);
  });

  it('FactoryAudioEngine handles start, vehicle RPM updates, air horn, forklift horn, stop & dispose cleanly', () => {
    const engine = new FactoryAudioEngine();
    // Safe no-op in headless Node without window.AudioContext
    engine.start();
    engine.updateVehicleEngine(true, 4.5, false, false, 0.016);
    engine.updateVehicleEngine(true, 2.0, true, true, 0.8);
    engine.playForkliftHorn(0.7);
    engine.playTruckAirHorn(0.8);
    engine.playFootstep();
    engine.stop();
    engine.dispose();

    // Exercise real Web Audio node scheduling with a lightweight mock AudioContext
    let createdOscs = 0;
    let startedOscs = 0;
    let stoppedOscs = 0;
    const makeParam = () => ({
      value: 0,
      setValueAtTime: () => {},
      linearRampToValueAtTime: () => {},
      exponentialRampToValueAtTime: () => {},
      setTargetAtTime: () => {},
    });
    const makeNode = () => ({
      connect(dest: unknown) { return dest; },
      disconnect() {},
    });
    class MockAudioContext {
      sampleRate = 44100;
      currentTime = 1.0;
      state = 'running';
      destination = makeNode();
      createGain() { return { ...makeNode(), gain: makeParam() }; }
      createBiquadFilter() { return { ...makeNode(), type: 'lowpass', frequency: makeParam(), Q: makeParam() }; }
      createOscillator() {
        createdOscs++;
        return {
          ...makeNode(),
          type: 'sine',
          frequency: makeParam(),
          start: () => { startedOscs++; },
          stop: () => { stoppedOscs++; },
        };
      }
      createBuffer(_ch: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
      createBufferSource() { return { ...makeNode(), buffer: null, loop: false, start: () => {}, stop: () => {} }; }
      resume() { return Promise.resolve(); }
      close() { return Promise.resolve(); }
    }
    const g = globalThis as unknown as { window?: Record<string, unknown> };
    const prevWindow = g.window;
    g.window = { AudioContext: MockAudioContext };
    try {
      const mocked = new FactoryAudioEngine();
      mocked.start();
      mocked.updateVehicleEngine(true, 6.0, true, true, 0.8);
      mocked.playTruckAirHorn(0.75);
      mocked.playForkliftHorn(0.6);
      mocked.stop();
      mocked.dispose();
      assert.ok(createdOscs >= 6, `Expected oscillators created for ambient + diesel + reverse beep + horns, got ${createdOscs}`);
      assert.equal(startedOscs, createdOscs, 'Every created oscillator must be started');
      assert.ok(stoppedOscs >= 5, 'Stopped oscillators must be cleaned up on stop/dispose');
    } finally {
      g.window = prevWindow;
    }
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
      rotationDeg: 90,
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
      doorSide: 'south',
      doorWidthM: 6,
      visible: true,
    };
    proj.factory.structures = [partition, barrier, elevator, extraHangar];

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

    for (let i = 0; i < 30; i++) {
      state = stepForkliftDrive(state, { throttle: 1, steer: 0.6, forkDelta: 1 }, 1 / 30, proj.factory, proj.layoutObjects);
    }
    assert.ok(state.speedMps > 1.0, `Forklift should accelerate forward, got ${state.speedMps}`);
    assert.notEqual(state.yaw, startYaw, 'Forklift yaw should turn when steering');
    assert.ok(Math.hypot(state.x - startX, state.z) > 0.2, 'Forklift should displace across floor');
    assert.ok(state.forkHeightM > 1.0 && state.forkHeightM <= FORKLIFT_MAX_FORK_M, 'Forks should raise within clamp');

    for (let i = 0; i < 120; i++) {
      state = stepForkliftDrive(state, { throttle: 0, steer: 0, forkDelta: -1 }, 1 / 30, proj.factory, proj.layoutObjects);
    }
    assert.equal(state.forkHeightM, FORKLIFT_MIN_FORK_M);
  });

  it('Articulated 13.6m Semi-Trailer spawns on outdoor yard, articulates smoothly in reverse without jackknife inversion, and reports nearest loading dock', () => {
    const proj = createDesertAirCoolerProject();
    let state = findSafeVehicleSpawn('semi_trailer', proj.factory, proj.layoutObjects);

    assert.ok(state.z > proj.factory.widthM, 'Semi-trailer must spawn outside main hall on the loading yard');
    assert.ok(state.nearestDockDistM !== null && state.nearestDockDistM > 0, 'Nearest loading dock distance should be computed');

    for (let i = 0; i < 90; i++) {
      state = stepSemiTrailerDrive(state, { throttle: -1, steer: 1 }, 1 / 30, proj.factory, proj.layoutObjects);
      assert.ok(
        Math.abs(state.articulationDeg) <= 78.1,
        `Articulation angle must be clamped <= 78°, got ${state.articulationDeg}`
      );
    }
    assert.ok(Math.abs(state.articulationDeg) > 5, `Trailer should articulate while reversing with steer, got ${state.articulationDeg}°`);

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
