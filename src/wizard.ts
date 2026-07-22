import { input, confirm, select } from "@inquirer/prompts";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { MergeConfig, MetadataMode, OutputFormat } from "./types.js";
import {
  DEFAULT_OUTPUT_PATTERN,
  DEFAULT_OUTPUT_FORMAT,
  DEFAULT_SHORT_VIDEO_THRESHOLD,
} from "./types.js";
import { normalizePromptPath, getDefaultConcurrency } from "./utils.js";

/**
 * Prompt for one or more input directories.
 * Supports multiple paths separated by commas. Each path is normalized
 * individually to handle surrounding quotes or drag-and-drop escaping
 * (e.g. pasting a folder dragged into the terminal, which inserts
 * backslash-escaped spaces like `/path/with\ spaces`).
 */
async function promptInputDirs(): Promise<string[]> {
  const raw = await input({
    message:
      "Where are your photos/videos? (path, or multiple paths separated by commas):",
    validate: (value) => {
      if (!value.trim()) return "Please provide at least one path";
      const paths = value
        .split(",")
        .map((p) => normalizePromptPath(p))
        .filter(Boolean);
      for (const p of paths) {
        if (!existsSync(p)) return `Directory not found: ${p}`;
      }
      return true;
    },
  });

  return raw
    .split(",")
    .map((p) => normalizePromptPath(p))
    .filter(Boolean);
}

/** True when the error is @inquirer/prompts' Ctrl+C / Ctrl+D cancellation */
function isPromptExitError(error: unknown): boolean {
  return error instanceof Error && error.name === "ExitPromptError";
}

export async function runWizard(): Promise<MergeConfig> {
  try {
    return await runWizardSteps();
  } catch (error) {
    if (isPromptExitError(error)) {
      console.log("\nCancelled. No files were modified.");
      process.exit(0);
    }
    throw error;
  }
}

async function runWizardSteps(): Promise<MergeConfig> {
  console.log("");
  console.log("📸 photo-merge — Let's merge your photos & videos!");
  console.log("");

  const inputDirs = await promptInputDirs();

  // When there's a single input folder, default to a sibling "output"
  // folder next to it (e.g. input "/trip/photos" -> output "/trip/output"),
  // so the user can just hit Enter instead of typing a path.
  const suggestedOutputDir =
    inputDirs.length === 1 ? join(dirname(inputDirs[0]!), "output") : undefined;

  const outputMessage = suggestedOutputDir
    ? `Where should the merged files go? (Enter for "${suggestedOutputDir}"):`
    : "Where should the merged files go? (output path):";

  const outputDirRaw = await input({
    message: outputMessage,
    validate: (value) => {
      if (!normalizePromptPath(value) && !suggestedOutputDir) {
        return "Please provide a path";
      }
      return true;
    },
  });
  const outputDir = normalizePromptPath(outputDirRaw) || suggestedOutputDir!;

  // Key question: is the input organized by person?
  const inputStructure = await select<"flat" | "by-person">({
    message: "Are photos from different people in separate folders?",
    default: "by-person",
    choices: [
      {
        value: "by-person",
        name: "Yes — each person has their own folder (e.g. photos/alex/, photos/raquel/)",
        description:
          'Tip: rename each folder to the actual person\'s name first (e.g. "alex", "mom") — ' +
          "that exact folder name is what gets used, whatever it is",
      },
      {
        value: "flat",
        name: "No — everything is mixed together",
        description: "All files are in one place, no per-person separation",
      },
    ],
  });

  let includePerson = false;
  if (inputStructure === "by-person") {
    includePerson = await confirm({
      message:
        "Add the person's name to output filenames? (e.g. 2024-06-15_14-30-00_alex.jpg)",
      default: true,
    });
  }

  const separateMediaTypes = await select<boolean>({
    message: "How should output be organized?",
    default: false,
    choices: [
      {
        value: false,
        name: "Everything together — photos and videos sorted by date (default)",
      },
      {
        value: true,
        name: "Separate folders — photos/ and videos/ apart",
      },
    ],
  });

  let shortVideoThresholdSeconds = 0;
  if (separateMediaTypes) {
    const wantsShortVideos = await confirm({
      message: `Put short video clips in their own folder too? (e.g. under ${DEFAULT_SHORT_VIDEO_THRESHOLD}s — handy for making a highlight reel later)`,
      default: false,
    });
    if (wantsShortVideos) {
      const thresholdRaw = await input({
        message: 'Videos shorter than how many seconds count as "short"?',
        default: String(DEFAULT_SHORT_VIDEO_THRESHOLD),
        validate: (value) => {
          const n = Number.parseFloat(value);
          return Number.isFinite(n) && n > 0 ? true : "Enter a positive number";
        },
      });
      shortVideoThresholdSeconds = Number.parseFloat(thresholdRaw);
    }
  }

  const outputFormat = await select<OutputFormat>({
    message: "Output image format:",
    default: DEFAULT_OUTPUT_FORMAT,
    choices: [
      {
        value: "jpg",
        name: "JPEG — works everywhere: TVs, printers, all devices (default)",
      },
      {
        value: "webp",
        name: "WebP — ~25% smaller, great for phones/computers, less compatible",
      },
    ],
  });

  const metadataMode = await select<MetadataMode>({
    message: "What should happen to GPS location & metadata in your photos?",
    default: "keep",
    choices: [
      {
        value: "keep",
        name: "Keep it — preserve GPS location, camera info, everything (default)",
        description:
          "Best if you want to see photos on a map or keep camera details",
      },
      {
        value: "strip",
        name: "Remove it — strip GPS and all metadata",
        description:
          "Smaller files and more privacy, but no location data afterwards",
      },
    ],
  });

  const dryRun = await confirm({
    message:
      "Preview mode? (see what would happen without actually changing anything)",
    default: false,
  });

  const patternExample = includePerson
    ? "2024-06-15_14-30-00_alex.jpg"
    : "2024-06-15_14-30-00.jpg";

  const useDefaultPattern = await confirm({
    message: `Use default filename format? (${patternExample})`,
    default: true,
  });

  let outputPattern = DEFAULT_OUTPUT_PATTERN;
  if (!useDefaultPattern) {
    outputPattern = await input({
      message: "Custom filename pattern (tokens: {date}, {person}):",
      default: DEFAULT_OUTPUT_PATTERN,
    });
  }

  // Summary
  console.log("");
  console.log("─── Your settings ──────────────────────────");
  console.log(`  Input:       ${inputDirs.join(", ")}`);
  console.log(`  Output:      ${outputDir}`);
  console.log(
    `  Per-person:  ${inputStructure === "by-person" ? "yes (each subfolder's name is used as the person's name)" : "no"}`,
  );
  console.log(
    `  Person name: ${includePerson ? "included in filename" : "not included"}`,
  );
  console.log(
    `  Organize:    ${separateMediaTypes ? "photos/ and videos/ separate" : "all together"}`,
  );
  if (shortVideoThresholdSeconds > 0) {
    console.log(
      `  Short clips: videos under ${shortVideoThresholdSeconds}s go in short-videos/`,
    );
  }
  console.log(`  Format:      ${outputFormat}`);
  console.log(
    `  Metadata:    ${metadataMode === "keep" ? "preserved (GPS + EXIF)" : "stripped (no GPS/EXIF)"}`,
  );
  console.log(
    `  Preview:     ${dryRun ? "yes (no files modified)" : "no (real processing)"}`,
  );
  console.log(`  Pattern:     ${outputPattern}`);
  console.log("────────────────────────────────────────────");
  console.log("");

  const proceed = await confirm({
    message: "Looks good? Start processing?",
    default: true,
  });

  if (!proceed) {
    console.log("Cancelled. No files were modified.");
    process.exit(0);
  }

  return {
    inputDirs,
    outputDir,
    includePerson,
    dryRun,
    separateMediaTypes,
    inputStructure,
    outputPattern,
    outputFormat,
    metadataMode,
    concurrency: getDefaultConcurrency(),
    shortVideoThresholdSeconds,
  };
}
