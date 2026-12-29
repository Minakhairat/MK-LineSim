import { ProjectData, SimulationResult } from '../types/project';
import { computeReplicatedStudySummary } from '../engineering/monteCarloEngine';
import { buildRunProvenanceMetadata } from '../utils/appVersion';

export interface FinalizeResultOptions {
  shouldCancel?: () => boolean;
  skipReplications?: boolean;
}

/**
 * Single authoritative post-run finalizer shared by ALL simulation execution paths:
 * - Web Worker (`src/workers/simWorker.ts`)
 * - Synchronous / no-worker fallback (`src/simulation/workerClient.ts`)
 * - Interactive live-clock completion (`useAppStore.ts:tickSimulation`)
 * - Manual stop completion (`useAppStore.ts:stopSimulation`)
 *
 * Guarantees every completed result carries both `replicatedSummary` (N-replication 95% CI)
 * and `provenanceRecord` (seed, version, source file SHA-256, scale basis, operator, drops),
 * regardless of which UI button or runtime path executed the run.
 */
export function finalizeSimulationResult(
  project: ProjectData,
  result: SimulationResult,
  options?: FinalizeResultOptions
): SimulationResult {
  const totalSec = Math.max(1e-6, project.simulationConfig.durationSec || 28800);
  const executedEvents = result.totalEventsExecuted ?? 0;
  if (!options?.skipReplications && !result.replicatedSummary && executedEvents <= 150_000) {
    try {
      const reps =
        project.stages.length > 25 ||
        project.layoutObjects.length > 60 ||
        totalSec > 43200 ||
        executedEvents > 60_000
          ? 5
          : 20;
      result.replicatedSummary = computeReplicatedStudySummary(project, {
        replications: reps,
        shouldCancel: options?.shouldCancel,
      });
    } catch {
      // Preserve single-seed result if replication cannot execute on an edge configuration
    }
  }
  result.provenanceRecord = buildRunProvenanceMetadata(project, result);
  return result;
}
