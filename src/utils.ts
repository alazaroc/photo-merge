import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { cpus } from "node:os";
import { DEFAULT_OUTPUT_FORMAT, DEFAULT_OUTPUT_PATTERN } from "./types.js";
import type { MergeConfig } from "./types.js";

/** Required external dependencies */
const REQUIRED_COMMANDS = ["ffmpeg", "ffprobe", "exiftool", "magick"] as const;

/** Command used to locate executables, platform-specific */
const LOCATOR_COMMAND = process.platform === "win32" ? "where" : "which";

/**
 * Pick a sensible default concurrency based on the machine's CPU count.
 * Image/video conversion is CPU-bound, so this scales with available cores
 * instead of a fixed number that under-uses powerful machines or overloads
 * weaker ones. Capped at 8 to avoid saturating the system or overwhelming
 * disk I/O on very high core-count machines.
 */
export function getDefaultConcurrency(): number {
  const cores = cpus().length || 4;
  return Math.max(2, Math.min(8, cores - 1));
}

/** Check which required dependencies are missing */
export function checkDependencies(): string[] {
  const missing: string[] = [];
  for (const cmd of REQUIRED_COMMANDS) {
    try {
      execFileSync(LOCATOR_COMMAND, [cmd], { stdio: "pipe" });
    } catch {
      missing.push(cmd);
    }
  }
  return missing;
}

/** Generate a unique output path, appending _1, _2, etc. if file exists */
export function safeOutputPath(desired: string): string {
  if (!existsSync(desired)) return desired;

  const dotIndex = desired.lastIndexOf(".");
  const base = dotIndex > -1 ? desired.slice(0, dotIndex) : desired;
  const ext = dotIndex > -1 ? desired.slice(dotIndex) : "";

  let n = 1;
  let candidate = `${base}_${n}${ext}`;
  while (existsSync(candidate)) {
    n++;
    candidate = `${base}_${n}${ext}`;
  }
  return candidate;
}

/**
 * Build the output filename from a pattern template.
 *
 * Available tokens:
 * - {date}   → capture date (YYYY-MM-DD_HH-MM-SS)
 * - {person} → person name (from subfolder name)
 *
 * @param pattern - Template string with tokens
 * @param date - Formatted date string
 * @param person - Person name (empty string if not applicable)
 * @param ext - File extension without dot (e.g. "jpg", "mp4")
 */
export function buildOutputName(
  pattern: string,
  date: string,
  person: string,
  ext: string,
): string {
  let name = pattern.replace("{date}", date).replace("{person}", person);

  // Clean up trailing/leading underscores from empty tokens
  name = name.replace(/_{2,}/g, "_").replace(/^_|_$/g, "");

  return `${name}.${ext}`;
}

/**
 * Determine the person's name from the file path.
 * When input is organized by person, the first subfolder under the input
 * directory is treated as the person's name.
 *
 * Example: if inputDir is "./photos" and file is "./photos/alex/IMG_001.jpg",
 * this returns "alex".
 *
 * For 'flat' structure (everything mixed), returns empty string.
 */
export function getPersonFromPath(
  filePath: string,
  inputDir: string,
  structure: "flat" | "by-person",
): string {
  if (structure === "flat") return "";

  const relativePath = relative(resolve(inputDir), resolve(filePath));
  const segments = relativePath.split(sep);

  // If the file is directly in inputDir (no subfolder), no person
  return segments.length > 1 ? segments[0]! : "";
}

export type MediaCategory = "image" | "video" | "short-video";

const CATEGORY_FOLDER: Record<MediaCategory, string> = {
  image: "photos",
  video: "videos",
  "short-video": "short-videos",
};

/**
 * Get the output subdirectory based on media category and config.
 * Returns the appropriate path within outputDir.
 */
export function getOutputSubdir(
  outputDir: string,
  category: MediaCategory,
  separate: boolean,
): string {
  if (!separate) return outputDir;
  return join(outputDir, CATEGORY_FOLDER[category]);
}

/** Wrap a path in quotes if it contains characters that need escaping in a shell command */
function quoteArg(arg: string): string {
  return /[^A-Za-z0-9_\-./]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

/**
 * Reconstruct the exact direct-mode `photo-merge` command equivalent to a
 * given config. Used to show the user a copy-pasteable command after a
 * wizard run, so an interrupted/failed run can be resumed without going
 * through the wizard again (only options that differ from the flag's
 * default are included, matching how the CLI would be invoked by hand).
 */
export function buildReproCommand(config: MergeConfig): string {
  const parts = ["photo-merge"];

  for (const dir of config.inputDirs) parts.push(quoteArg(dir));
  parts.push(quoteArg(config.outputDir));

  if (config.dryRun) parts.push("--dry-run");
  if (!config.includePerson) parts.push("--no-person");
  if (config.separateMediaTypes) parts.push("--separate");
  if (config.inputStructure === "flat") parts.push("--flat");
  if (config.outputFormat !== DEFAULT_OUTPUT_FORMAT) {
    parts.push("--format", config.outputFormat);
  }
  if (config.metadataMode === "strip") parts.push("--strip-metadata");
  if (config.outputPattern !== DEFAULT_OUTPUT_PATTERN) {
    parts.push("--pattern", quoteArg(config.outputPattern));
  }
  parts.push("--concurrency", String(config.concurrency));
  if (config.shortVideoThresholdSeconds > 0) {
    parts.push("--short-videos", String(config.shortVideoThresholdSeconds));
  }

  return parts.join(" ");
}

/**
 * Clean up a path typed or pasted into an interactive prompt.
 *
 * CLI arguments are already unescaped by the shell before reaching the
 * program, but text typed into a prompt is read verbatim. Two common ways
 * of pasting a path with spaces don't work out of the box there:
 *
 * - Surrounding quotes, e.g. `'/path/with spaces'` or `"/path/with spaces"`
 * - Drag-and-drop escaping, e.g. `/path/with\ spaces` (what macOS Terminal
 *   inserts when you drag a folder into the window)
 *
 * This strips matching surrounding quotes and undoes shell-style backslash
 * escaping so both forms resolve to a real path.
 */
export function normalizePromptPath(raw: string): string {
  let value = raw.trim();

  const first = value[0];
  const last = value[value.length - 1];
  if (value.length >= 2 && (first === '"' || first === "'") && first === last) {
    value = value.slice(1, -1);
  }

  // Backslash is a legitimate path separator on Windows, so only undo
  // shell-style escaping on macOS/Linux. A backslash followed by any
  // character means "insert this character literally" in bash/zsh, so
  // undo that generally rather than only for a fixed set of characters.
  if (process.platform !== "win32") {
    value = value.replace(/\\(.)/g, "$1");
  }

  return value.trim();
}
