import { readdir, mkdir, rm, rename, writeFile } from "node:fs/promises";
import { join, extname, resolve, basename } from "node:path";
import { existsSync } from "node:fs";
import ora from "ora";
import pLimit from "p-limit";
import { getImageDates, getVideoDates } from "./dates.js";
import { convertImage, stripImageMetadata } from "./image.js";
import { convertVideo, probeVideoInfo } from "./video.js";
import { checkDuplicate, resetHashStore, seedHashStore } from "./dedup.js";
import {
  buildOutputName,
  buildReproCommand,
  getPersonFromPath,
  getOutputSubdir,
  safeOutputPath,
} from "./utils.js";
import {
  loadManifest,
  recordManifestEntry,
  cleanupStaleTempFiles,
  ensureManifestReady,
} from "./manifest.js";
import { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS } from "./types.js";
import type { MergeConfig, ProcessResult, ProcessingSummary } from "./types.js";
import type { LoadedManifest } from "./manifest.js";

interface FileEntry {
  file: string;
  baseDir: string;
}

/** Recursively collect all files from a directory */
async function collectFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(fullPath)));
    } else if (entry.isFile() && !entry.name.startsWith(".")) {
      files.push(fullPath);
    }
  }

  return files;
}

/** Collect files from multiple input directories */
async function collectAllFiles(inputDirs: string[]): Promise<FileEntry[]> {
  const results: FileEntry[] = [];
  for (const dir of inputDirs) {
    const resolvedDir = resolve(dir);
    const files = await collectFiles(resolvedDir);
    for (const file of files) {
      results.push({ file, baseDir: resolvedDir });
    }
  }
  return results;
}

function isImageFile(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase();
  return (IMAGE_EXTENSIONS as readonly string[]).includes(ext);
}

function isVideoFile(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase();
  return (VIDEO_EXTENSIONS as readonly string[]).includes(ext);
}

/** Process a single image file. Date must be pre-resolved (batched upfront). */
async function processImage(
  entry: FileEntry,
  date: string | undefined,
  config: MergeConfig,
  signal: AbortSignal,
): Promise<ProcessResult> {
  const person = getPersonFromPath(
    entry.file,
    entry.baseDir,
    config.inputStructure,
  );
  // The person's name is still tracked for the "files per person" breakdown
  // and the manifest, but only appears in the filename if the user opted in.
  const personForFilename = config.includePerson ? person : "";

  if (!date) {
    return {
      type: "error",
      source: entry.file,
      person,
      error: "Could not extract date",
    };
  }

  const ext = config.outputFormat;
  const outputSubdir = getOutputSubdir(
    config.outputDir,
    "image",
    config.separateMediaTypes,
  );
  const filename = buildOutputName(
    config.outputPattern,
    date,
    personForFilename,
    ext,
  );
  const desiredPath = join(outputSubdir, filename);

  if (config.dryRun) {
    return {
      type: "image",
      source: entry.file,
      destination: safeOutputPath(desiredPath),
      person,
    };
  }

  await mkdir(outputSubdir, { recursive: true });

  const startedAt = performance.now();
  const tmpPath = `${desiredPath}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}.${ext}`;
  const success = await convertImage(
    entry.file,
    tmpPath,
    config.outputFormat,
    signal,
  );

  if (!success) {
    if (existsSync(tmpPath)) await rm(tmpPath, { force: true });
    if (signal.aborted) return { type: "aborted", source: entry.file, person };
    return {
      type: "error",
      source: entry.file,
      person,
      error: "Image conversion failed",
    };
  }

  if (config.metadataMode === "strip") {
    await stripImageMetadata(tmpPath);
  }
  const durationMs = performance.now() - startedAt;

  const { isDuplicate, hash } = await checkDuplicate(tmpPath);
  if (isDuplicate) {
    await rm(tmpPath, { force: true });
    return { type: "duplicate", source: entry.file, person };
  }

  const finalPath = safeOutputPath(desiredPath);
  await rename(tmpPath, finalPath);

  await recordManifestEntry(config.outputDir, {
    source: entry.file,
    status: "done",
    hash,
  });

  return {
    type: "image",
    source: entry.file,
    destination: finalPath,
    person,
    durationMs,
  };
}

/** Process a single video file. Date must be pre-resolved (batched upfront). */
async function processVideo(
  entry: FileEntry,
  date: string | undefined,
  config: MergeConfig,
  signal: AbortSignal,
): Promise<ProcessResult> {
  const person = getPersonFromPath(
    entry.file,
    entry.baseDir,
    config.inputStructure,
  );
  // The person's name is still tracked for the "files per person" breakdown
  // and the manifest, but only appears in the filename if the user opted in.
  const personForFilename = config.includePerson ? person : "";

  if (!date) {
    return {
      type: "error",
      source: entry.file,
      person,
      error: "Could not extract date",
    };
  }

  // Probe once for duration + codec info: decides both the destination
  // folder (short-videos vs videos) and the remux-vs-reencode strategy.
  const videoInfo = await probeVideoInfo(entry.file);
  const isShort =
    config.shortVideoThresholdSeconds > 0 &&
    videoInfo.durationSeconds !== null &&
    videoInfo.durationSeconds < config.shortVideoThresholdSeconds;

  const outputSubdir = getOutputSubdir(
    config.outputDir,
    isShort ? "short-video" : "video",
    config.separateMediaTypes,
  );
  const filename = buildOutputName(
    config.outputPattern,
    date,
    personForFilename,
    "mp4",
  );
  const desiredPath = join(outputSubdir, filename);

  if (config.dryRun) {
    return {
      type: "video",
      source: entry.file,
      destination: safeOutputPath(desiredPath),
      person,
    };
  }

  await mkdir(outputSubdir, { recursive: true });

  const startedAt = performance.now();
  const tmpPath = `${desiredPath}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}.mp4`;
  const success = await convertVideo(entry.file, tmpPath, videoInfo, signal);

  if (!success) {
    if (existsSync(tmpPath)) await rm(tmpPath, { force: true });
    if (signal.aborted) return { type: "aborted", source: entry.file, person };
    return {
      type: "error",
      source: entry.file,
      person,
      error: "Video conversion failed",
    };
  }
  const durationMs = performance.now() - startedAt;

  const { isDuplicate, hash } = await checkDuplicate(tmpPath);
  if (isDuplicate) {
    await rm(tmpPath, { force: true });
    return { type: "duplicate", source: entry.file, person };
  }

  const finalPath = safeOutputPath(desiredPath);
  await rename(tmpPath, finalPath);

  await recordManifestEntry(config.outputDir, {
    source: entry.file,
    status: "done",
    hash,
  });

  return {
    type: "video",
    source: entry.file,
    destination: finalPath,
    person,
    durationMs,
  };
}

/** Format a millisecond duration as a compact human string, e.g. "3m 12s" or "820ms" */
function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;

  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (minutes === 0) return `${seconds}s`;
  return `${minutes}m ${seconds}s`;
}

function printSummary(summary: ProcessingSummary): void {
  const totalConverted = summary.imagesProcessed + summary.videosProcessed;

  console.log("");
  console.log("═══════════════════ SUMMARY ═══════════════════");
  if (summary.resumedFromPreviousRun > 0) {
    console.log(`  Resumed (already done): ${summary.resumedFromPreviousRun}`);
  }
  console.log(`  Images processed  : ${summary.imagesProcessed}`);
  console.log(`  Videos processed  : ${summary.videosProcessed}`);
  console.log(`  Duplicates found  : ${summary.duplicatesFound}`);
  console.log(`  Unsupported files : ${summary.unsupportedSkipped}`);
  console.log(`  Errors            : ${summary.errors}`);
  console.log(`  Total saved       : ${totalConverted}`);
  console.log(`  Output directory  : ${summary.outputDir}`);
  console.log(`  Dry-run           : ${summary.dryRun ? "yes" : "no"}`);
  console.log("─────────────────────────────────────────────");
  console.log(`  Total time        : ${formatDuration(summary.elapsedMs)}`);
  if (totalConverted > 0) {
    console.log(
      `  Average per file  : ${formatDuration(summary.elapsedMs / totalConverted)}`,
    );
  }
  if (summary.slowestFileMs > 0) {
    console.log(
      `  Slowest file      : ${formatDuration(summary.slowestFileMs)} (${basename(summary.slowestFilePath)})`,
    );
  }
  console.log("═══════════════════════════════════════════════");
  console.log("");
}

async function writeLogs(
  results: ProcessResult[],
  outputDir: string,
): Promise<void> {
  const errors = results.filter((r) => r.type === "error");
  const duplicates = results.filter((r) => r.type === "duplicate");
  const unsupported = results.filter((r) => r.type === "unsupported");

  if (
    errors.length === 0 &&
    duplicates.length === 0 &&
    unsupported.length === 0
  )
    return;

  const logsDir = join(outputDir, "logs");
  await mkdir(logsDir, { recursive: true });

  if (errors.length > 0) {
    const content = errors
      .map((r) => `${r.source} | ${r.error ?? "unknown"}`)
      .join("\n");
    await writeFile(join(logsDir, "errors.log"), content + "\n");
  }
  if (duplicates.length > 0) {
    const content = duplicates.map((r) => r.source).join("\n");
    await writeFile(join(logsDir, "duplicates.log"), content + "\n");
  }
  if (unsupported.length > 0) {
    const content = unsupported.map((r) => r.source).join("\n");
    await writeFile(join(logsDir, "unsupported.log"), content + "\n");
  }
}

/** Main entry point — orchestrates the entire workflow */
export async function processFiles(config: MergeConfig): Promise<void> {
  resetHashStore();

  const outputDir = resolve(config.outputDir);

  console.log("");
  console.log(`Input:  ${config.inputDirs.join(", ")}`);
  console.log(`Output: ${outputDir}`);
  console.log(`Mode:   ${config.dryRun ? "preview (dry-run)" : "processing"}`);
  console.log("");

  const scanSpinner = ora("Scanning input directories...").start();
  const allFiles = await collectAllFiles(config.inputDirs);
  scanSpinner.succeed(`Found ${allFiles.length} files`);

  if (allFiles.length === 0) {
    console.log("No files found in input directories.");
    return;
  }

  // Resume support: if a previous run on this output directory was
  // interrupted, skip files already processed successfully and seed the
  // dedup store with their hashes, instead of reconverting everything.
  let manifest: LoadedManifest = { skippable: new Map(), knownHashes: [] };
  if (!config.dryRun) {
    await ensureManifestReady(outputDir);
    manifest = await loadManifest(outputDir);
    seedHashStore(manifest.knownHashes);

    const removedTemp = await cleanupStaleTempFiles(outputDir);
    if (removedTemp > 0) {
      console.log(
        `Removed ${removedTemp} leftover temporary file(s) from a previous run.`,
      );
    }
    if (manifest.skippable.size > 0) {
      console.log(
        `Resuming: ${manifest.skippable.size} file(s) already processed in a previous run will be skipped.`,
      );
    }
  }

  // Batch-resolve capture dates upfront: a handful of exiftool calls
  // instead of one process per file. Skip files already resolved by a
  // previous run — no point reading their metadata again.
  const pendingFiles = allFiles.filter((e) => !manifest.skippable.has(e.file));
  const imageFiles = pendingFiles
    .filter((e) => isImageFile(e.file))
    .map((e) => e.file);
  const videoFiles = pendingFiles
    .filter((e) => isVideoFile(e.file))
    .map((e) => e.file);

  const totalDateFiles = imageFiles.length + videoFiles.length;
  let dateProgress = { images: 0, videos: 0 };
  const dateSpinner = ora("Reading capture dates...").start();
  const updateDateSpinner = () => {
    const done = dateProgress.images + dateProgress.videos;
    dateSpinner.text = `Reading capture dates... (${done}/${totalDateFiles})`;
  };

  const [imageDates, videoDates] = await Promise.all([
    getImageDates(imageFiles, (done) => {
      dateProgress.images = done;
      updateDateSpinner();
    }),
    getVideoDates(videoFiles, (done) => {
      dateProgress.videos = done;
      updateDateSpinner();
    }),
  ]);
  dateSpinner.succeed(`Capture dates resolved (${totalDateFiles} files)`);

  // Abort controller wired to SIGINT so in-flight ffmpeg/magick child
  // processes are killed cleanly instead of left orphaned. If interrupted,
  // files already recorded in the manifest can be skipped on the next run.
  const abortController = new AbortController();
  let interrupted = false;
  const onInterrupt = () => {
    interrupted = true;
    abortController.abort();
  };
  process.on("SIGINT", onInterrupt);

  const limit = pLimit(config.concurrency);
  const results: ProcessResult[] = [];
  let processed = 0;
  const processingStartedAt = performance.now();

  const progressSpinner = ora("Processing files...").start();

  const tasks = allFiles.map((entry) =>
    limit(async () => {
      const previousStatus = manifest.skippable.get(entry.file);
      if (previousStatus) {
        const person = getPersonFromPath(
          entry.file,
          entry.baseDir,
          config.inputStructure,
        );
        return { type: "resumed", source: entry.file, person } as ProcessResult;
      }

      if (abortController.signal.aborted) {
        return { type: "aborted", source: entry.file } as ProcessResult;
      }

      let result: ProcessResult;
      if (isImageFile(entry.file)) {
        result = await processImage(
          entry,
          imageDates.get(entry.file),
          config,
          abortController.signal,
        );
      } else if (isVideoFile(entry.file)) {
        result = await processVideo(
          entry,
          videoDates.get(entry.file),
          config,
          abortController.signal,
        );
      } else {
        const person = getPersonFromPath(
          entry.file,
          entry.baseDir,
          config.inputStructure,
        );
        result = { type: "unsupported", source: entry.file, person };
      }

      // Record non-transient outcomes so a rerun after a crash/interruption
      // can skip this file instead of reconverting it. Errors and aborts are
      // deliberately not recorded here — they're retried on the next run.
      if (
        !config.dryRun &&
        (result.type === "duplicate" || result.type === "unsupported")
      ) {
        await recordManifestEntry(config.outputDir, {
          source: entry.file,
          status: result.type,
        });
      }

      processed++;
      progressSpinner.text = `[${processed}/${allFiles.length}] ${basename(entry.file)}`;
      return result;
    }),
  );

  results.push(...(await Promise.all(tasks)));

  process.off("SIGINT", onInterrupt);

  if (interrupted) {
    progressSpinner.warn(
      `Interrupted by user. Processed ${processed}/${pendingFiles.length} pending files before stopping. Rerun the same command to resume.`,
    );
  } else {
    progressSpinner.succeed(`Processed ${allFiles.length} files`);
  }

  if (!config.dryRun) {
    await writeLogs(results, outputDir);
  }

  let slowestFileMs = 0;
  let slowestFilePath = "";
  for (const r of results) {
    if (r.durationMs && r.durationMs > slowestFileMs) {
      slowestFileMs = r.durationMs;
      slowestFilePath = r.source;
    }
  }

  const summary: ProcessingSummary = {
    totalFiles: allFiles.length,
    imagesProcessed: results.filter((r) => r.type === "image").length,
    videosProcessed: results.filter((r) => r.type === "video").length,
    duplicatesFound: results.filter((r) => r.type === "duplicate").length,
    unsupportedSkipped: results.filter((r) => r.type === "unsupported").length,
    errors: results.filter((r) => r.type === "error").length,
    resumedFromPreviousRun: results.filter((r) => r.type === "resumed").length,
    dryRun: config.dryRun,
    outputDir,
    elapsedMs: performance.now() - processingStartedAt,
    slowestFileMs,
    slowestFilePath,
  };

  printSummary(summary);

  // Per-person breakdown
  if (config.inputStructure === "by-person" && config.includePerson) {
    const people = new Map<string, number>();
    for (const r of results) {
      if (r.person && (r.type === "image" || r.type === "video")) {
        people.set(r.person, (people.get(r.person) ?? 0) + 1);
      }
    }
    if (people.size > 0) {
      console.log("Files per person:");
      for (const [name, count] of [...people.entries()].sort()) {
        console.log(`  ${name}: ${count}`);
      }
      console.log("");
    }
  }

  // Dry-run plan
  if (config.dryRun) {
    const planPath = join(outputDir, "dry-run-plan.txt");
    const planned = results.filter((r) => r.destination);
    const content = planned
      .map((r) => `${r.type} | ${r.source} → ${r.destination}`)
      .join("\n");
    await mkdir(outputDir, { recursive: true });
    await writeFile(planPath, content + "\n");
    console.log(`Dry-run plan saved to: ${planPath}`);
    console.log("");
  }

  if (summary.errors > 0) {
    console.log(
      `${summary.errors} file(s) failed. Run this exact command to retry only the pending files:`,
    );
    console.log(`  ${buildReproCommand(config)}`);
    console.log("");
  }
}
