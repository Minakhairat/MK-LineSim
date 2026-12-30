import { EquipmentTemplate, ProjectData } from '../types/project';
import { detectImportNotes } from '../utils/importNotes';

const DB_NAME = 'mk_linesim_db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_EQUIPMENT = 'custom_equipment';
const STORE_META = 'app_meta';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_EQUIPMENT)) {
        db.createObjectStore(STORE_EQUIPMENT, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    req.onblocked = () => reject(new Error('IndexedDB open request was blocked'));
  });
}

function closeDbQuietly(db: IDBDatabase): void {
  try {
    db.close();
  } catch {
    // Ignore close errors if connection already closed
  }
}

export async function saveProjectToDb(project: ProjectData): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_META], 'readwrite');
    tx.objectStore(STORE_PROJECTS).put({
      ...project,
      updatedAt: new Date().toISOString(),
    });
    tx.objectStore(STORE_META).put({ key: 'lastActiveProjectId', value: project.id });
    tx.oncomplete = () => {
      closeDbQuietly(db);
      resolve();
    };
    tx.onerror = () => {
      closeDbQuietly(db);
      reject(tx.error ?? new Error('Failed to save project to IndexedDB'));
    };
    tx.onabort = () => {
      closeDbQuietly(db);
      reject(tx.error ?? new Error('IndexedDB save transaction aborted'));
    };
  });
}

export interface SkippedStoredProject {
  id: string;
  name: string;
  reason: string;
  /** The stored record exactly as read from IndexedDB. It is never rewritten or deleted by loading. */
  raw: unknown;
}

export async function loadAllProjectsFromDb(): Promise<ProjectData[]> {
  return (await loadAllProjectsWithSkippedFromDb()).projects;
}

export async function loadAllProjectsWithSkippedFromDb(): Promise<{
  projects: ProjectData[];
  skipped: SkippedStoredProject[];
}> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).getAll();
    let settled = false;
    req.onsuccess = () => {
      settled = true;
      const raw = (req.result || []) as unknown[];
      const skipped: SkippedStoredProject[] = [];
      const migrated = raw
        .map((item) => {
          try {
            return migrateProjectSchema(item);
          } catch (err) {
            const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
            skipped.push({
              id: String(rec.id ?? ''),
              name: String(rec.name ?? rec.id ?? '(unnamed)'),
              reason: err instanceof Error ? err.message : 'Could not be read',
              raw: item,
            });
            return null;
          }
        })
        .filter((p): p is ProjectData => p !== null);
      migrated.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      closeDbQuietly(db);
      resolve({ projects: migrated, skipped });
    };
    req.onerror = () => {
      settled = true;
      closeDbQuietly(db);
      reject(req.error ?? new Error('Failed to load projects from IndexedDB'));
    };
    tx.oncomplete = () => {
      closeDbQuietly(db);
    };
    tx.onabort = () => {
      closeDbQuietly(db);
      if (!settled) reject(tx.error ?? new Error('IndexedDB load transaction aborted'));
    };
  });
}

export async function deleteProjectFromDb(projectId: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    tx.oncomplete = () => {
      closeDbQuietly(db);
      resolve();
    };
    tx.onerror = () => {
      closeDbQuietly(db);
      reject(tx.error ?? new Error('Failed to delete project from IndexedDB'));
    };
    tx.onabort = () => {
      closeDbQuietly(db);
      reject(tx.error ?? new Error('IndexedDB delete transaction aborted'));
    };
  });
}

export async function getLastActiveProjectId(): Promise<string | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get('lastActiveProjectId');
    let settled = false;
    req.onsuccess = () => {
      settled = true;
      const val = req.result?.value ?? null;
      closeDbQuietly(db);
      resolve(val);
    };
    req.onerror = () => {
      settled = true;
      closeDbQuietly(db);
      reject(req.error ?? new Error('Failed to read active project metadata'));
    };
    tx.oncomplete = () => {
      closeDbQuietly(db);
    };
    tx.onabort = () => {
      closeDbQuietly(db);
      if (!settled) reject(tx.error ?? new Error('IndexedDB metadata read aborted'));
    };
  });
}

export async function saveCustomEquipmentToDb(tpl: EquipmentTemplate): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EQUIPMENT, 'readwrite');
    tx.objectStore(STORE_EQUIPMENT).put({ ...tpl, isCustom: true });
    tx.oncomplete = () => {
      closeDbQuietly(db);
      resolve();
    };
    tx.onerror = () => {
      closeDbQuietly(db);
      reject(tx.error ?? new Error('Failed to save custom equipment'));
    };
    tx.onabort = () => {
      closeDbQuietly(db);
      reject(tx.error ?? new Error('IndexedDB equipment save aborted'));
    };
  });
}

export async function loadCustomEquipmentFromDb(): Promise<EquipmentTemplate[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EQUIPMENT, 'readonly');
    const req = tx.objectStore(STORE_EQUIPMENT).getAll();
    let settled = false;
    req.onsuccess = () => {
      settled = true;
      const res = (req.result || []) as EquipmentTemplate[];
      closeDbQuietly(db);
      resolve(res);
    };
    req.onerror = () => {
      settled = true;
      closeDbQuietly(db);
      reject(req.error ?? new Error('Failed to load custom equipment'));
    };
    tx.oncomplete = () => {
      closeDbQuietly(db);
    };
    tx.onabort = () => {
      closeDbQuietly(db);
      if (!settled) reject(tx.error ?? new Error('IndexedDB equipment load aborted'));
    };
  });
}

export async function deleteCustomEquipmentFromDb(id: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EQUIPMENT, 'readwrite');
    tx.objectStore(STORE_EQUIPMENT).delete(id);
    tx.oncomplete = () => {
      closeDbQuietly(db);
      resolve();
    };
    tx.onerror = () => {
      closeDbQuietly(db);
      reject(tx.error ?? new Error('Failed to delete custom equipment'));
    };
    tx.onabort = () => {
      closeDbQuietly(db);
      reject(tx.error ?? new Error('IndexedDB equipment delete aborted'));
    };
  });
}

export function migrateProjectSchema(raw: unknown): ProjectData {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid project JSON: expected an object.');
  }
  const obj = raw as Record<string, unknown>;
  if (!obj.id || !obj.name || !obj.factory) {
    throw new Error('Missing required project fields (id, name, or factory).');
  }

  const factory = obj.factory as Record<string, unknown>;
  if (
    typeof factory.lengthM !== 'number' ||
    !Number.isFinite(factory.lengthM) ||
    factory.lengthM <= 0 ||
    typeof factory.widthM !== 'number' ||
    !Number.isFinite(factory.widthM) ||
    factory.widthM <= 0 ||
    typeof factory.heightM !== 'number' ||
    !Number.isFinite(factory.heightM) ||
    factory.heightM <= 0
  ) {
    throw new Error('Invalid factory dimensions.');
  }

  // A simulationConfig that is present must carry its engineering inputs as finite numbers. These are not guessed:
  // a missing planned-units value (0 means unlimited), shift duration or arrival interval would change results.
  if (obj.simulationConfig && typeof obj.simulationConfig === 'object') {
    const cfg = obj.simulationConfig as Record<string, unknown>;
    const bad = ['durationSec', 'arrivalIntervalSec', 'maxPlannedUnits', 'randomSeed'].filter(
      (k) => typeof cfg[k] !== 'number' || !Number.isFinite(cfg[k] as number)
    );
    if (bad.length > 0) {
      throw new Error(
        `Invalid project JSON: simulationConfig is missing or has a non-numeric value for ${bad.join(', ')}. Add the value(s) to the file and import again.`
      );
    }
  }

  return {
    schemaVersion: String(obj.schemaVersion || '1.0.0'),
    id: String(obj.id),
    name: String(obj.name),
    factoryName: String(obj.factoryName || obj.name),
    industryType: String(obj.industryType || 'General Manufacturing'),
    description: String(obj.description || ''),
    createdAt: String(obj.createdAt || new Date().toISOString()),
    updatedAt: String(obj.updatedAt || new Date().toISOString()),
    factory: {
      name: String(factory.name || 'Main Hall'),
      lengthM: Number(factory.lengthM),
      widthM: Number(factory.widthM),
      heightM: Number(factory.heightM),
      unit: (factory.unit as 'm' | 'cm' | 'mm') || 'm',
      gridSizeM: Number(factory.gridSizeM || 0.5),
      snapToGrid: Boolean(factory.snapToGrid ?? true),
      columns: Array.isArray(factory.columns) ? factory.columns : [],
      openings: Array.isArray(factory.openings) ? factory.openings : [],
      zones: Array.isArray(factory.zones) ? factory.zones : [],
      ...(Array.isArray(factory.structures) ? { structures: factory.structures } : {}),
      ...(factory.blueprintUnderlay &&
      typeof factory.blueprintUnderlay === 'object' &&
      typeof (factory.blueprintUnderlay as Record<string, unknown>).dataUrl === 'string' &&
      String((factory.blueprintUnderlay as Record<string, unknown>).dataUrl).startsWith('data:image/')
        ? {
            blueprintUnderlay: {
              dataUrl: String((factory.blueprintUnderlay as Record<string, unknown>).dataUrl),
              opacity: Number.isFinite(Number((factory.blueprintUnderlay as Record<string, unknown>).opacity))
                ? Math.max(0.05, Math.min(1, Number((factory.blueprintUnderlay as Record<string, unknown>).opacity)))
                : 0.34,
              visible: (factory.blueprintUnderlay as Record<string, unknown>).visible !== false,
            },
          }
        : {}),
    },
    productionLines: Array.isArray(obj.productionLines) ? obj.productionLines : [],
    layoutObjects: Array.isArray(obj.layoutObjects)
      ? obj.layoutObjects.map((lo, idx) => {
          const rec = (lo && typeof lo === 'object' ? lo : {}) as Record<string, unknown>;
          const ops = (rec.operations && typeof rec.operations === 'object'
            ? rec.operations
            : {}) as Record<string, unknown>;
          const geom = (rec.geometry && typeof rec.geometry === 'object'
            ? rec.geometry
            : {}) as Record<string, unknown>;
          const pos = (geom.position && typeof geom.position === 'object'
            ? geom.position
            : {}) as Record<string, unknown>;
          const dims = (geom.dimensions && typeof geom.dimensions === 'object'
            ? geom.dimensions
            : {}) as Record<string, unknown>;
          const rend = (rec.rendering && typeof rec.rendering === 'object'
            ? rec.rendering
            : {}) as Record<string, unknown>;
          const breakPolicy =
            ops.breakPolicy === 'stop_immediately' ||
            ops.breakPolicy === 'finish_current_cycle' ||
            ops.breakPolicy === 'continue_during_break'
              ? ops.breakPolicy
              : ops.runDuringBreaks
              ? 'continue_during_break'
              : undefined;
          return {
            ...rec,
            id: typeof rec.id === 'string' && rec.id ? rec.id : `obj_imported_${idx + 1}`,
            name: typeof rec.name === 'string' && rec.name ? rec.name : `Object ${idx + 1}`,
            connectedToIds: Array.isArray(rec.connectedToIds)
              ? rec.connectedToIds.map(String)
              : [],
            geometry: {
              ...geom,
              position: {
                x: Number.isFinite(Number(pos.x)) ? Number(pos.x) : 1,
                y: Number.isFinite(Number(pos.y)) ? Number(pos.y) : 0,
                z: Number.isFinite(Number(pos.z)) ? Number(pos.z) : 1,
              },
              dimensions: {
                length: Number(dims.length) > 0 ? Number(dims.length) : 1.5,
                width: Number(dims.width) > 0 ? Number(dims.width) : 1.2,
                height: Number(dims.height) > 0 ? Number(dims.height) : 1.5,
              },
              rotationDeg: Number.isFinite(Number(geom.rotationDeg)) ? Number(geom.rotationDeg) : 0,
              clearanceM: Number.isFinite(Number(geom.clearanceM)) ? Number(geom.clearanceM) : 0.3,
            },
            operations: {
              processingTimeSec: 0,
              setupTimeSec: 0,
              loadingTimeSec: 0,
              unloadingTimeSec: 0,
              capacity: 1,
              availability: 1,
              requiredOperators: 0,
              ...ops,
              ...(breakPolicy ? { breakPolicy } : {}),
            },
            rendering: {
              color: typeof rend.color === 'string' && rend.color ? rend.color : '#64748B',
              visible: rend.visible !== false,
              locked: Boolean(rend.locked),
              layer: typeof rend.layer === 'string' && rend.layer ? rend.layer : 'equipment',
            },
          };
        }) as ProjectData['layoutObjects']
      : [],
    products: Array.isArray(obj.products)
      ? obj.products.map((p) => {
          const rec = p as Record<string, unknown>;
          // A missing key keeps the legacy default (1). An explicit null, blank or non-numeric value is rejected, not coerced to 0.
          for (const key of ['priority', 'mixWeight', 'cycleTimeMultiplier']) {
            const v = rec[key];
            if (v === undefined) continue;
            const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
            if (!Number.isFinite(n)) {
              throw new Error(
                `Invalid project JSON: product "${String(rec.name ?? rec.id ?? '?')}" has a non-numeric value for ${key}. Fix the value or remove the field, then import again.`
              );
            }
          }
          const dims = (rec.dimensions && typeof rec.dimensions === 'object'
            ? rec.dimensions
            : {}) as Record<string, unknown>;
          return {
            ...rec,
            dimensions: {
              length: Number(dims.length) > 0 ? Number(dims.length) : 0.5,
              width: Number(dims.width) > 0 ? Number(dims.width) : 0.4,
              height: Number(dims.height) > 0 ? Number(dims.height) : 0.3,
            },
            priority: rec.priority !== undefined ? Number(rec.priority) : 1,
            mixWeight: rec.mixWeight !== undefined ? Number(rec.mixWeight) : 1,
            cycleTimeMultiplier:
              rec.cycleTimeMultiplier !== undefined ? Number(rec.cycleTimeMultiplier) : 1,
            // Older files can omit the route list; an empty list means "all stages" and is filled by syncProductRoutes.
            routeStageIds: Array.isArray(rec.routeStageIds) ? rec.routeStageIds.map(String) : [],
            ...(Array.isArray(rec.entryStageIds)
              ? { entryStageIds: rec.entryStageIds.map(String) }
              : {}),
          };
        }) as ProjectData['products']
      : [],
    stages: Array.isArray(obj.stages)
      ? obj.stages.map((st, idx) => {
          const rec = (st && typeof st === 'object' ? st : {}) as Record<string, unknown>;
          return {
            ...rec,
            id: typeof rec.id === 'string' && rec.id ? rec.id : `stg_imported_${idx + 1}`,
            predecessorIds: Array.isArray(rec.predecessorIds) ? rec.predecessorIds.map(String) : [],
            successorIds: Array.isArray(rec.successorIds) ? rec.successorIds.map(String) : [],
            assignedObjectIds: Array.isArray(rec.assignedObjectIds)
              ? rec.assignedObjectIds.map(String)
              : [],
            defectModel: rec.defectModel === 'batch' ? 'batch' : 'unit',
          };
        }) as ProjectData['stages']
      : [],
    routes: Array.isArray(obj.routes)
      ? obj.routes.map((rt, idx) => {
          const rec = (rt && typeof rt === 'object' ? rt : {}) as Record<string, unknown>;
          return {
            ...rec,
            id: typeof rec.id === 'string' && rec.id ? rec.id : `route_imported_${idx + 1}`,
            stageIds: Array.isArray(rec.stageIds) ? rec.stageIds.map(String) : [],
          };
        }) as ProjectData['routes']
      : [],
    workers: Array.isArray(obj.workers)
      ? obj.workers.map((w, idx) => {
          const rec = (w && typeof w === 'object' ? w : {}) as Record<string, unknown>;
          const rot = Number(rec.rotation ?? rec.rotationDeg ?? 0);
          const targetId =
            typeof rec.assignedTo === 'string' && rec.assignedTo
              ? rec.assignedTo
              : typeof rec.assignedStationId === 'string' && rec.assignedStationId
              ? rec.assignedStationId
              : undefined;
          const validSides = new Set(['north', 'south', 'east', 'west', 'custom']);
          const placementSide =
            typeof rec.placementSide === 'string' && validSides.has(rec.placementSide)
              ? (rec.placementSide as ProjectData['workers'][number]['placementSide'])
              : undefined;
          const segRaw = rec.assignedConveyorSegment as Record<string, unknown> | undefined;
          const migratedSeg =
            segRaw && typeof segRaw === 'object'
              ? {
                  ...segRaw,
                  side: segRaw.side === -1 ? (-1 as const) : (1 as const),
                }
              : undefined;
          const pos = (rec.position && typeof rec.position === 'object'
            ? rec.position
            : {}) as Record<string, unknown>;
          return {
            ...rec,
            id: typeof rec.id === 'string' && rec.id ? rec.id : `wrk_imported_${idx + 1}`,
            position: {
              x: Number.isFinite(Number(pos.x)) ? Number(pos.x) : 1,
              y: Number.isFinite(Number(pos.y)) ? Number(pos.y) : 0,
              z: Number.isFinite(Number(pos.z)) ? Number(pos.z) : 1,
            },
            assignedStageIds: Array.isArray(rec.assignedStageIds)
              ? rec.assignedStageIds.map(String)
              : [],
            rotation: rot,
            rotationDeg: rot,
            ...(placementSide ? { placementSide } : {}),
            ...(targetId ? { assignedTo: targetId, assignedStationId: targetId } : {}),
            ...(migratedSeg ? { assignedConveyorSegment: migratedSeg } : {}),
          };
        }) as ProjectData['workers']
      : [],
    simulationConfig: (() => {
      const sc = (obj.simulationConfig as ProjectData['simulationConfig']) || {
        durationSec: 28800,
        arrivalIntervalSec: 35,
        maxPlannedUnits: 500,
        speedMultiplier: 30,
        enableBreakdowns: false,
        randomSeed: 4219,
        shifts: [
          {
            id: 'shift_day',
            name: 'Day Shift',
            startSec: 0,
            durationSec: 28800,
            breaks: [],
          },
        ],
        maintenanceWindows: [],
      };
      return {
        ...sc,
        // A missing shifts field (older files) becomes one day shift over the whole duration; an explicit empty array is kept.
        shifts: Array.isArray(sc.shifts)
          ? sc.shifts.map((sh) => {
              const rawBreaks = Array.isArray(sh.breaks) ? sh.breaks : [];
              // U14: Older cached copies of the built-in Reference Mega-Factory could carry a stranded break
              // outside its shift window. Repair those bounds cleanly on load without modifying user projects.
              if (obj.id === 'proj_mega_factory_ref' && rawBreaks.length > 0 && sh.durationSec > 0) {
                const sStart = Number(sh.startSec) || 0;
                const sEnd = sStart + Number(sh.durationSec);
                return {
                  ...sh,
                  breaks: rawBreaks.map((b) => {
                    const bDur = Math.min(Math.max(60, Number(b.durationSec) || 900), Math.max(60, sh.durationSec - 60));
                    const bStart = Number(b.startSec) || sStart;
                    if (bStart < sStart || bStart + bDur > sEnd) {
                      return {
                        ...b,
                        startSec: Math.round(sStart + (sh.durationSec - bDur) / 2),
                        durationSec: bDur,
                      };
                    }
                    return b;
                  }),
                };
              }
              return {
                ...sh,
                breaks: rawBreaks,
              };
            })
          : [
              {
                id: 'shift_day',
                name: 'Day Shift',
                startSec: 0,
                durationSec: Number(sc.durationSec) > 0 ? Number(sc.durationSec) : 28800,
                breaks: [],
              },
            ],
        maintenanceWindows: Array.isArray(sc.maintenanceWindows) ? sc.maintenanceWindows : [],
      };
    })(),
    ...(obj.economics && typeof obj.economics === 'object'
      ? { economics: obj.economics as ProjectData['economics'] }
      : {}),
    ...(Array.isArray(obj.calibrationHistory)
      ? { calibrationHistory: obj.calibrationHistory as ProjectData['calibrationHistory'] }
      : {}),
    lastSimulationResult: obj.lastSimulationResult as ProjectData['lastSimulationResult'],
    ...(obj.cadImportMeta && typeof obj.cadImportMeta === 'object'
      ? { cadImportMeta: obj.cadImportMeta as ProjectData['cadImportMeta'] }
      : {}),
    ...(obj.provenanceRecord && typeof obj.provenanceRecord === 'object'
      ? { provenanceRecord: obj.provenanceRecord as ProjectData['provenanceRecord'] }
      : {}),
    ...(typeof obj.operatorName === 'string' && obj.operatorName.trim()
      ? { operatorName: obj.operatorName }
      : {}),
    ...(() => {
      const prior = Array.isArray(obj.importNotes) ? (obj.importNotes as unknown[]).map(String) : [];
      const merged = Array.from(new Set([...prior, ...detectImportNotes(obj)]));
      return merged.length > 0 ? { importNotes: merged } : {};
    })(),
    scenarios: Array.isArray(obj.scenarios)
      ? obj.scenarios.map((rawSc, idx) => {
          const sc = (rawSc && typeof rawSc === 'object' ? rawSc : {}) as Record<string, unknown>;
          const ov = (sc.overrides && typeof sc.overrides === 'object'
            ? sc.overrides
            : {}) as Record<string, unknown>;
          const simCfg = (obj.simulationConfig && typeof obj.simulationConfig === 'object'
            ? obj.simulationConfig
            : {}) as Record<string, unknown>;
          const rawWorkers = Array.isArray(obj.workers) ? obj.workers : [];
          const rawObjects = Array.isArray(obj.layoutObjects) ? obj.layoutObjects : [];
          const firstConv = rawObjects.find(
            (o) => o && typeof o === 'object' && (o as Record<string, unknown>).kind === 'conveyor'
          ) as Record<string, unknown> | undefined;
          const defaultSpeed = Number(
            (firstConv?.operations as Record<string, unknown> | undefined)?.speedMps ?? 0.25
          );
          const rawProducts = Array.isArray(obj.products) ? obj.products : [];
          const defaultTarget =
            rawProducts.reduce((sum, p) => {
              const tq = Number((p as Record<string, unknown> | undefined)?.targetQuantity ?? 0);
              return sum + (Number.isFinite(tq) && tq > 0 ? tq : 0);
            }, 0) ||
            Number(simCfg.maxPlannedUnits ?? 500) ||
            500;
          return {
            ...sc,
            id: typeof sc.id === 'string' && sc.id ? sc.id : `scn_imported_${idx + 1}`,
            name: typeof sc.name === 'string' && sc.name ? sc.name : `Scenario ${idx + 1}`,
            description: typeof sc.description === 'string' ? sc.description : '',
            createdAt:
              typeof sc.createdAt === 'string' && sc.createdAt
                ? sc.createdAt
                : new Date().toISOString(),
            isBaseline: Boolean(sc.isBaseline),
            overrides: {
              workerCount: Number.isFinite(Number(ov.workerCount))
                ? Number(ov.workerCount)
                : rawWorkers.length,
              processingTimeScale:
                Number(ov.processingTimeScale) > 0 ? Number(ov.processingTimeScale) : 1.0,
              conveyorSpeedMps:
                Number(ov.conveyorSpeedMps) > 0
                  ? Number(ov.conveyorSpeedMps)
                  : Number.isFinite(defaultSpeed) && defaultSpeed > 0
                  ? defaultSpeed
                  : 0.25,
              ...(ov.bufferCapacity !== undefined && Number.isFinite(Number(ov.bufferCapacity))
                ? { bufferCapacity: Number(ov.bufferCapacity) }
                : {}),
              shiftDurationSec:
                Number(ov.shiftDurationSec) > 0
                  ? Number(ov.shiftDurationSec)
                  : Number(simCfg.durationSec) > 0
                  ? Number(simCfg.durationSec)
                  : 28800,
              enableBreakdowns:
                ov.enableBreakdowns !== undefined
                  ? Boolean(ov.enableBreakdowns)
                  : Boolean(simCfg.enableBreakdowns),
              targetProduction:
                Number(ov.targetProduction) > 0 ? Number(ov.targetProduction) : defaultTarget,
              ...(ov.capexCost !== undefined && Number.isFinite(Number(ov.capexCost))
                ? { capexCost: Number(ov.capexCost) }
                : {}),
            },
          };
        }) as ProjectData['scenarios']
      : [],
  };
}

export interface LibraryArchivePayload {
  kind: 'mk_linesim_library_archive';
  version: 1;
  appVersion: string;
  exportedAt: string;
  projectCount: number;
  projects: ProjectData[];
  customEquipment: EquipmentTemplate[];
}

export function serializeLibraryArchive(
  projects: ProjectData[],
  customEquipment: EquipmentTemplate[] = [],
  appVersion = '2.1.0-consultancy'
): string {
  const payload: LibraryArchivePayload = {
    kind: 'mk_linesim_library_archive',
    version: 1,
    appVersion,
    exportedAt: new Date().toISOString(),
    projectCount: projects.length,
    projects,
    customEquipment,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseLibraryArchive(rawJson: string): {
  projects: ProjectData[];
  customEquipment: EquipmentTemplate[];
  skippedCount: number;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid library JSON archive.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Library archive must be a JSON object.');
  }
  const rec = parsed as Record<string, unknown>;
  if (rec.kind !== 'mk_linesim_library_archive' || !Array.isArray(rec.projects)) {
    throw new Error('File is not a valid MK-LineSim full library archive (missing mk_linesim_library_archive header).');
  }
  const projects: ProjectData[] = [];
  let skippedCount = 0;
  for (const item of rec.projects) {
    try {
      projects.push(migrateProjectSchema(item));
    } catch {
      skippedCount++;
    }
  }
  const customEquipment = Array.isArray(rec.customEquipment)
    ? (rec.customEquipment as EquipmentTemplate[])
    : [];
  return { projects, customEquipment, skippedCount };
}

export async function exportFullLibraryFromDb(appVersion = '2.1.0-consultancy'): Promise<{
  json: string;
  projectCount: number;
  equipmentCount: number;
}> {
  const [projects, customEquipment] = await Promise.all([
    loadAllProjectsFromDb(),
    loadCustomEquipmentFromDb(),
  ]);
  return {
    json: serializeLibraryArchive(projects, customEquipment, appVersion),
    projectCount: projects.length,
    equipmentCount: customEquipment.length,
  };
}

export async function importFullLibraryToDb(rawJson: string): Promise<{
  importedProjects: number;
  importedEquipment: number;
  skippedCount: number;
}> {
  const { projects, customEquipment, skippedCount } = parseLibraryArchive(rawJson);
  for (const proj of projects) {
    await saveProjectToDb(proj);
  }
  for (const eq of customEquipment) {
    await saveCustomEquipmentToDb(eq);
  }
  return {
    importedProjects: projects.length,
    importedEquipment: customEquipment.length,
    skippedCount,
  };
}

export interface StoragePersistenceStatus {
  supported: boolean;
  persisted: boolean;
  status: 'granted' | 'denied' | 'unsupported';
}

export async function requestPersistentStorage(): Promise<StoragePersistenceStatus> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage) {
      return { supported: false, persisted: false, status: 'unsupported' };
    }
    const already = typeof navigator.storage.persisted === 'function'
      ? await navigator.storage.persisted()
      : false;
    if (already) {
      return { supported: true, persisted: true, status: 'granted' };
    }
    if (typeof navigator.storage.persist === 'function') {
      const granted = await navigator.storage.persist();
      return {
        supported: true,
        persisted: granted,
        status: granted ? 'granted' : 'denied',
      };
    }
    return { supported: false, persisted: false, status: 'unsupported' };
  } catch {
    return { supported: false, persisted: false, status: 'denied' };
  }
}

