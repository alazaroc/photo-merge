/** Supported output image formats */
export type OutputFormat = "jpg" | "webp";

/**
 * Metadata handling for output images.
 * - 'keep': preserve GPS location and all EXIF data (default)
 * - 'strip': remove GPS location and all other metadata (smaller files, more privacy)
 */
export type MetadataMode = "keep" | "strip";

/** Configuration options for the photo-merge process */
export interface MergeConfig {
  /** One or more input directories containing source files */
  inputDirs: string[];
  /** Output directory for processed files */
  outputDir: string;
  /** Whether to include the person's name in output filenames */
  includePerson: boolean;
  /** Whether to run in simulation mode (no actual file operations) */
  dryRun: boolean;
  /** Whether to separate photos and videos into subfolders */
  separateMediaTypes: boolean;
  /** Input structure: 'flat' (all files together) or 'by-person' (subfolder per person) */
  inputStructure: "flat" | "by-person";
  /** Output filename pattern template */
  outputPattern: string;
  /** Output image format */
  outputFormat: OutputFormat;
  /** How to handle GPS/EXIF metadata in output images */
  metadataMode: MetadataMode;
  /** Number of files to process in parallel */
  concurrency: number;
  /**
   * Videos shorter than this (in seconds) go into a separate "short-videos"
   * folder instead of "videos". Set to 0 to disable this separation.
   */
  shortVideoThresholdSeconds: number;
}

/** Default output pattern: date + person name */
export const DEFAULT_OUTPUT_PATTERN = "{date}_{person}";

/** Default output image format */
export const DEFAULT_OUTPUT_FORMAT: OutputFormat = "jpg";

/** Default number of files processed in parallel */
export const DEFAULT_CONCURRENCY = 4;

/** Default threshold (seconds) below which videos go into "short-videos" instead of "videos" */
export const DEFAULT_SHORT_VIDEO_THRESHOLD = 5;

/** Supported image extensions */
export const IMAGE_EXTENSIONS = [
  ".heic",
  ".heif",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
] as const;

/** Supported video extensions */
export const VIDEO_EXTENSIONS = [
  ".mov",
  ".mp4",
  ".m4v",
  ".avi",
  ".mkv",
  ".mts",
  ".3gp",
] as const;

/** Processing result for a single file */
export interface ProcessResult {
  type:
    | "image"
    | "video"
    | "duplicate"
    | "unsupported"
    | "error"
    | "aborted"
    | "resumed";
  source: string;
  destination?: string;
  person?: string;
  error?: string;
  /** How long this file took to process, in milliseconds (conversion only) */
  durationMs?: number;
}

/** Summary of the entire processing run */
export interface ProcessingSummary {
  totalFiles: number;
  imagesProcessed: number;
  videosProcessed: number;
  duplicatesFound: number;
  unsupportedSkipped: number;
  errors: number;
  resumedFromPreviousRun: number;
  dryRun: boolean;
  outputDir: string;
  /** Total wall-clock time for this run, in milliseconds */
  elapsedMs: number;
  /** Slowest single file conversion (image or video), in milliseconds */
  slowestFileMs: number;
  /** Path of the slowest file, for reference */
  slowestFilePath: string;
}
