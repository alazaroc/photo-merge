#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { runWizard } from "./wizard.js";
import { processFiles } from "./processor.js";
import { checkDependencies, getDefaultConcurrency } from "./utils.js";
import type { MergeConfig, MetadataMode, OutputFormat } from "./types.js";
import { DEFAULT_OUTPUT_PATTERN, DEFAULT_OUTPUT_FORMAT } from "./types.js";

// Read the version from package.json instead of hardcoding it here, so
// there's a single source of truth (bumped only in package.json).
const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));
const { version } = JSON.parse(
  readFileSync(join(packageDir, "package.json"), "utf-8"),
) as { version: string };

const program = new Command();

program
  .name("photo-merge")
  .description(
    "Merge, normalize and deduplicate photos & videos from multiple sources into a single organized folder.\n\n" +
      "Run without arguments for an interactive wizard, or pass paths directly.\n" +
      "When using paths: all arguments except the last are inputs, the last is the output.",
  )
  .version(version)
  .argument(
    "[paths...]",
    "Input path(s) followed by output path (last argument is output)",
  )
  .option(
    "--dry-run",
    "Preview mode: see what would happen without modifying files",
    false,
  )
  .option("--no-person", "Do not include person name in output filenames")
  .option("--separate", "Put photos and videos in separate subfolders", false)
  .option("--flat", "All files are mixed (not organized by person)", false)
  .option(
    "--pattern <pattern>",
    "Output filename pattern",
    DEFAULT_OUTPUT_PATTERN,
  )
  .option(
    "--format <format>",
    "Output image format: jpg or webp",
    DEFAULT_OUTPUT_FORMAT,
  )
  .option(
    "--strip-metadata",
    "Remove GPS/EXIF metadata from output images (default: keep it)",
    false,
  )
  .option(
    "--concurrency <n>",
    "Number of files to process in parallel (default: auto, based on CPU cores)",
  )
  .option(
    "--short-videos <seconds>",
    'Put videos shorter than this many seconds in a separate "short-videos" folder (requires --separate)',
  )
  .addHelpText(
    "after",
    `
Examples:
  $ photo-merge                              # Interactive wizard
  $ photo-merge ./input ./output             # Merge one folder
  $ photo-merge ./alex ./raquel ./output     # Merge multiple folders
  $ photo-merge ./input ./output --flat      # Flat input (no per-person folders)
  $ photo-merge ./input ./output --format webp --strip-metadata
  $ photo-merge ./input ./output --dry-run   # Preview without changes

By default, GPS location and EXIF metadata are preserved in output photos.
Use --strip-metadata if you want smaller files and no location data.
  `,
  )
  .action(async (paths?: string[]) => {
    const missing = checkDependencies();
    if (missing.length > 0) {
      console.error(`\nMissing dependencies: ${missing.join(", ")}`);
      console.error(
        "Install them with: brew install ffmpeg exiftool imagemagick",
      );
      process.exit(1);
    }

    const opts = program.opts();

    let config: MergeConfig;

    if (paths && paths.length >= 2) {
      // Direct mode: last arg is output, rest are inputs
      const outputDir = paths[paths.length - 1]!;
      const inputDirs = paths.slice(0, -1);

      const format = opts.format as OutputFormat;
      if (format !== "jpg" && format !== "webp") {
        console.error(`Invalid format "${format}". Use "jpg" or "webp".`);
        process.exit(1);
      }

      const concurrency = opts.concurrency
        ? Number.parseInt(opts.concurrency, 10)
        : getDefaultConcurrency();
      if (!Number.isFinite(concurrency) || concurrency < 1) {
        console.error(
          `Invalid concurrency "${opts.concurrency}". Use a positive number.`,
        );
        process.exit(1);
      }

      const shortVideoThresholdSeconds = opts.shortVideos
        ? Number.parseFloat(opts.shortVideos)
        : 0;
      if (opts.shortVideos && !Number.isFinite(shortVideoThresholdSeconds)) {
        console.error(`Invalid --short-videos value "${opts.shortVideos}".`);
        process.exit(1);
      }

      const metadataMode: MetadataMode = opts.stripMetadata ? "strip" : "keep";

      config = {
        inputDirs,
        outputDir,
        dryRun: opts.dryRun,
        includePerson: opts.person !== false,
        separateMediaTypes: opts.separate,
        inputStructure: opts.flat ? "flat" : "by-person",
        outputPattern: opts.pattern,
        outputFormat: format,
        metadataMode,
        concurrency,
        shortVideoThresholdSeconds,
      };
    } else {
      // Interactive wizard
      config = await runWizard();
    }

    await processFiles(config);
  });

process.on("uncaughtException", (error) => {
  if (error instanceof Error && error.name === "ExitPromptError") {
    console.log("\nCancelled. No files were modified.");
    process.exit(0);
  }
  console.error(
    "\nUnexpected error:",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
});

program.parse();
