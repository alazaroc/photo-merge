import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/;

/**
 * Maximum number of files passed to a single exiftool invocation.
 * Kept small so progress feedback updates frequently and a single slow/stuck
 * file only holds up a small batch (which then gets retried file-by-file)
 * rather than a large one.
 */
const EXIFTOOL_BATCH_SIZE = 25;

/** Date tags to try, in priority order */
const IMAGE_DATE_TAGS = ["DateTimeOriginal", "CreateDate", "ModifyDate"];
const VIDEO_DATE_TAGS = [
  "MediaCreateDate",
  "CreateDate",
  "DateTimeOriginal",
  "ModifyDate",
];

interface ExiftoolJsonEntry {
  SourceFile: string;
  [tag: string]: unknown;
}

/** Check if a date string is valid (not zeroed out or malformed) */
function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || value.trim() === "") return false;
  if (value.startsWith("0000")) return false;
  return DATE_REGEX.test(value);
}

/** Format a Date object to our standard format: YYYY-MM-DD_HH-MM-SS */
function formatDate(date: Date): string {
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const h = String(date.getHours()).padStart(2, "0");
  const mi = String(date.getMinutes()).padStart(2, "0");
  const s = String(date.getSeconds()).padStart(2, "0");
  return `${y}-${mo}-${d}_${h}-${mi}-${s}`;
}

/** Fallback: get date from filesystem modification time */
async function getDateFromFilesystem(filePath: string): Promise<string | null> {
  try {
    const stats = await stat(filePath);
    return formatDate(stats.mtime);
  } catch {
    return null;
  }
}

/** Split an array into chunks of a given size */
function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** Safety timeout for a single exiftool batch call. A hung/corrupt file
 * (rare, but seen with some damaged videos) could otherwise block the whole
 * batch indefinitely with no feedback. */
const EXIFTOOL_BATCH_TIMEOUT_MS = 60_000;

/**
 * Run exiftool once (JSON output) against a batch of files, requesting
 * a prioritized list of date tags. JSON output pairs each result with its
 * exact SourceFile, avoiding any ambiguity from custom text formatting.
 *
 * @param onBatchDone - called after each batch completes, for progress feedback
 */
async function batchExtractDates(
  files: string[],
  tags: string[],
  onBatchDone?: (count: number) => void,
): Promise<Map<string, string>> {
  const results = new Map<string, string>();
  if (files.length === 0) return results;

  const batches = chunk(files, EXIFTOOL_BATCH_SIZE);

  for (const batch of batches) {
    try {
      const { stdout } = await execFileAsync(
        "exiftool",
        [
          "-fast2",
          "-j",
          "-d",
          "%Y-%m-%d_%H-%M-%S",
          ...tags.map((t) => `-${t}`),
          ...batch,
        ],
        { maxBuffer: 1024 * 1024 * 64, timeout: EXIFTOOL_BATCH_TIMEOUT_MS },
      );

      const entries = JSON.parse(stdout) as ExiftoolJsonEntry[];
      for (const entry of entries) {
        for (const tag of tags) {
          if (isValidDate(entry[tag])) {
            results.set(entry.SourceFile, entry[tag] as string);
            break;
          }
        }
      }
    } catch {
      // Batch failed entirely (including timeout) — leave unresolved,
      // filesystem fallback handles it below. If a batch times out, retry
      // it file-by-file so one bad file doesn't sacrifice the whole batch.
      if (batch.length > 1) {
        for (const singleFile of batch) {
          try {
            const { stdout } = await execFileAsync(
              "exiftool",
              [
                "-fast2",
                "-j",
                "-d",
                "%Y-%m-%d_%H-%M-%S",
                ...tags.map((t) => `-${t}`),
                singleFile,
              ],
              {
                maxBuffer: 1024 * 1024 * 16,
                timeout: EXIFTOOL_BATCH_TIMEOUT_MS,
              },
            );
            const entries = JSON.parse(stdout) as ExiftoolJsonEntry[];
            for (const entry of entries) {
              for (const tag of tags) {
                if (isValidDate(entry[tag])) {
                  results.set(entry.SourceFile, entry[tag] as string);
                  break;
                }
              }
            }
          } catch {
            // This specific file is unreadable/hung — filesystem fallback handles it
          }
        }
      }
    }

    onBatchDone?.(batch.length);
  }

  return results;
}

/**
 * Extract capture dates for a batch of files using a prioritized list of
 * exiftool tags, falling back to filesystem mtime when no tag matches.
 * Runs one batched exiftool invocation per chunk (not one process per file).
 *
 * @param onProgress - called with the running total of files processed so far
 */
async function extractDates(
  files: string[],
  tags: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<Map<string, string>> {
  let done = 0;
  const results = await batchExtractDates(files, tags, (count) => {
    done += count;
    onProgress?.(done, files.length);
  });

  // Fallback to filesystem mtime for anything unresolved
  for (const file of files) {
    if (results.has(file)) continue;
    const fsDate = await getDateFromFilesystem(file);
    if (fsDate) results.set(file, fsDate);
  }

  return results;
}

/**
 * Extract capture dates for a batch of image files.
 * Runs batched exiftool calls instead of one process per file.
 * `-fast2` skips MakerNotes and any trailing metadata scan, which matters
 * most for large video files where exiftool would otherwise scan to the
 * end of a multi-GB file just to look for trailing metadata.
 */
export async function getImageDates(
  files: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<Map<string, string>> {
  return extractDates(files, IMAGE_DATE_TAGS, onProgress);
}

/**
 * Extract capture dates for a batch of video files.
 * Runs batched exiftool calls instead of one process per file.
 */
export async function getVideoDates(
  files: string[],
  onProgress?: (done: number, total: number) => void,
): Promise<Map<string, string>> {
  return extractDates(files, VIDEO_DATE_TAGS, onProgress);
}
