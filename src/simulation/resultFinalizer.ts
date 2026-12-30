import { ProjectData, SimulationResult } from '../types/project';
import { computeReplicatedStudySummary } from '../engineering/monteCarloEngine';
import { buildRunProvenanceMetadata } from '../utils/appVersion';

export interface FinalizeResultOptions {
  shouldCancel?: () => boolean;
  skipReplications?: boolean;
  skipReason?: string;
}

/**
 * Single authoritative post-run finalizer shared by ALL simulation execution paths:
 * - Web Worker (`src/workers/simWorker.ts`)
 * - Synchronous / no-worker fallback (`src/simulation/workerClient.ts`)
 * - Interactive live-clock completion (`useAppStore.ts:tickSimulation`, non-blocking single-seed + provenance)
 * - Manual stop completion (`useAppStore.ts:stopSimulation`, non-blocking single-seed + provenance)
 *
 * Guarantees every completed result carries `provenanceRecord`, plus either `replicatedSummary`
 * (N-replication 95% CI) or an explicit `replicatedSummarySkippedReason` disclosure when single-seed.
 */
export function finalizeSimulationResult(
  project: ProjectData,
  result: SimulationResult,
  options?: FinalizeResultOptions
): SimulationResult {
  const totalSec = Math.max(1e-6, project.simulationConfig.durationSec || 28800);
  const executedEvents = result.totalEventsExecuted ?? 0;
  const stageComplexityFactor = Math.max(1, project.stages.length / 20);
  const weightedEventWork = executedEvents * stageComplexityFactor;
  if (!result.replicatedSummary) {
    if (options?.skipReplications) {
      result.replicatedSummarySkippedReason =
        options.skipReason ||
        'Single-seed interactive run — click Run Full Shift or Decision Lab Monte Carlo for N-replication 95% CI.';
    } else if (executedEvents > 150_000 || (project.stages.length >= 50 && weightedEventWork > 180_000)) {
      result.replicatedSummarySkippedReason = `Single-seed run (${executedEvents.toLocaleString()} events across ${project.stages.length} stages exceeded auto-replication budget — run Monte Carlo in Decision Lab for 95% CI).`;
    } else {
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
        result.replicatedSummarySkippedReason = undefined;
      } catch {
        result.replicatedSummarySkippedReason =
          'Single-seed run (replicated summary unavailable for this configuration).';
      }
    }
  }
  result.provenanceRecord = buildRunProvenanceMetadata(project, result);
  return result;
}
