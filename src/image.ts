import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { OutputFormat } from "./types.js";

const execFileAsync = promisify(execFile);

/**
 * Convert an image to the target format (JPEG or WebP).
 * Uses ImageMagick to auto-orient, normalize sampling, and compress.
 *
 * ImageMagick preserves EXIF/GPS metadata by default (no -strip flag here),
 * so location data survives conversion unless explicitly removed afterwards
 * via stripImageMetadata().
 */
export async function convertImage(
  inputPath: string,
  outputPath: string,
  format: OutputFormat,
  signal?: AbortSignal,
): Promise<boolean> {
  const args: string[] = [inputPath, "-auto-orient"];

  if (format === "jpg") {
    args.push(
      "-sampling-factor",
      "4:2:0",
      "-interlace",
      "Plane",
      "-quality",
      "85",
    );
  } else {
    // WebP: quality 80 gives good size/quality balance
    args.push("-quality", "80");
  }

  args.push(outputPath);

  try {
    await execFileAsync("magick", args, { signal });
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove all metadata from an image file (GPS, EXIF, XMP, IPTC, thumbnails).
 * Used when the user opts for smaller files / more privacy over keeping
 * location and camera data.
 */
export async function stripImageMetadata(filePath: string): Promise<boolean> {
  try {
    await execFileAsync("exiftool", ["-all=", "-overwrite_original", filePath]);
    return true;
  } catch {
    return false;
  }
}
