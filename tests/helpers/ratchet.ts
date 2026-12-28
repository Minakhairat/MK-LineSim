import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export interface KnownFailureEntry {
  id: string;
  finding: string;
  note: string;
}

const KNOWN_FAILURES_PATH = path.resolve(process.cwd(), 'tests/known-failures.txt');

export function loadKnownFailures(): Map<string, KnownFailureEntry> {
  const map = new Map<string, KnownFailureEntry>();
  if (!fs.existsSync(KNOWN_FAILURES_PATH)) return map;
  const raw = fs.readFileSync(KNOWN_FAILURES_PATH, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(/\s+/);
    const id = parts[0];
    const finding = parts[1] || '-';
    const note = parts.slice(2).join(' ');
    map.set(id, { id, finding, note });
  }
  return map;
}

/**
 * Enforces the Step 0 merge ratchet:
 * - If `id` is NOT in tests/known-failures.txt, the test must pass (normal regression failure).
 * - If `id` IS in tests/known-failures.txt, the test is expected to fail until its fix PR lands.
 *   If it passes while still listed, this throws a RATCHET VIOLATION so npm test fails until the
 *   entry is removed from tests/known-failures.txt.
 */
export function ratchetTest(
  id: string,
  name: string,
  fn: () => void | Promise<void>
): void {
  const known = loadKnownFailures();
  const entry = known.get(id);
  test(`${id}: ${name}`, async () => {
    if (!entry) {
      await fn();
      return;
    }
    let passed = false;
    try {
      await fn();
      passed = true;
    } catch (err) {
      // Expected failure on unfixed finding — recorded cleanly in test output
      const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
      console.log(`  [KNOWN-FAILURE ${id} / ${entry.finding}] ${msg}`);
    }
    if (passed) {
      assert.fail(
        `RATCHET VIOLATION: ${id} (${entry.finding}) now PASSES — remove "${id}" from tests/known-failures.txt!`
      );
    }
  });
}
