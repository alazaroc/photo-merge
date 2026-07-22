import { appendFile, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Name of the manifest file, stored inside the output directory */
const MANIFEST_FILENAME = '.photo-merge-manifest.jsonl';

/**
 * Outcomes that are safe to skip on a rerun because they are deterministic:
 * the same source file will always produce the same outcome.
 * 'error' and 'aborted' are NOT included here — those are retried, since the
 * failure may have been transient (disk full, interrupted mid-write, etc.).
 */
type SkippableStatus = 'done' | 'duplicate' | 'unsupported';

export interface ManifestEntry {
  source: string;
  status: SkippableStatus | 'error' | 'aborted';
  /** SHA-256 hash of the converted output, recorded for 'done' entries */
  hash?: string;
}

export interface LoadedManifest {
  /** Source file paths that can be skipped on this run, with their outcome */
  skippable: Map<string, SkippableStatus>;
  /** Hashes of already-produced output files, used to seed the dedup store */
  knownHashes: string[];
}

function manifestPath(outputDir: string): string {
  return join(outputDir, MANIFEST_FILENAME);
}

/**
 * Load a previous run's manifest, if present.
 * Malformed lines (e.g. from a crash mid-write) are skipped rather than
 * failing the whole load.
 */
export async function loadManifest(outputDir: string): Promise<LoadedManifest> {
  const skippable = new Map<string, SkippableStatus>();
  const knownHashes: string[] = [];

  const path = manifestPath(outputDir);
  if (!existsSync(path)) {
    return { skippable, knownHashes };
  }

  const content = await readFile(path, 'utf-8');
  for (const line of content.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as ManifestEntry;
      if (entry.status === 'done' || entry.status === 'duplicate' || entry.status === 'unsupported') {
        skippable.set(entry.source, entry.status);
      }
      if (entry.status === 'done' && entry.hash) {
        knownHashes.push(entry.hash);
      }
    } catch {
      // Ignore malformed/partial lines (e.g. process was killed mid-write)
    }
  }

  return { skippable, knownHashes };
}

/**
 * Append one entry to the manifest. Writes are queued so concurrent calls
 * from parallel file processing never interleave into a corrupt line.
 */
let writeQueue: Promise<void> = Promise.resolve();

export function recordManifestEntry(outputDir: string, entry: ManifestEntry): Promise<void> {
  const line = JSON.stringify(entry) + '\n';
  writeQueue = writeQueue.then(() => appendFile(manifestPath(outputDir), line));
  return writeQueue;
}

/**
 * Remove leftover temporary files from a previous run that crashed mid-conversion.
 * These are named "<final-name>.tmp-<pid>-<random>.<ext>".
 */
export async function cleanupStaleTempFiles(outputDir: string): Promise<number> {
  if (!existsSync(outputDir)) return 0;

  let removed = 0;
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.name.includes('.tmp-')) {
        await rm(fullPath, { force: true });
        removed++;
      }
    }
  }

  await walk(outputDir);
  return removed;
}

/** Ensure the output directory exists before writing the manifest into it */
export async function ensureManifestReady(outputDir: string): Promise<void> {
  await mkdir(outputDir, { recursive: true });
}
