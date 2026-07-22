import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

interface ProbeResult {
  videoCodec: string;
  audioCodec: string;
  durationSeconds: number | null;
}

/**
 * Probe video once to get codecs (for remux decision) and duration
 * (for the short-video threshold), in a single ffprobe call.
 */
async function probeVideo(filePath: string): Promise<ProbeResult> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_name,codec_type",
      "-show_entries",
      "format=duration",
      "-of",
      "json",
      filePath,
    ]);

    const data = JSON.parse(stdout) as {
      streams?: { codec_name?: string; codec_type?: string }[];
      format?: { duration?: string };
    };

    let videoCodec = "";
    let audioCodec = "";
    for (const stream of data.streams ?? []) {
      if (stream.codec_type === "video" && !videoCodec) {
        videoCodec = stream.codec_name ?? "";
      }
      if (stream.codec_type === "audio" && !audioCodec) {
        audioCodec = stream.codec_name ?? "";
      }
    }

    const durationRaw = data.format?.duration;
    const durationSeconds = durationRaw ? Number.parseFloat(durationRaw) : null;

    return {
      videoCodec,
      audioCodec,
      durationSeconds: Number.isFinite(durationSeconds)
        ? durationSeconds
        : null,
    };
  } catch {
    return { videoCodec: "", audioCodec: "", durationSeconds: null };
  }
}

/** Check if video can be fast-remuxed (copy streams without re-encoding) */
function canRemuxFastFromProbe(probe: ProbeResult): boolean {
  const fastVideoCodecs = ["h264", "hevc"];
  const fastAudioCodecs = ["", "aac", "mp3", "alac"];

  return (
    fastVideoCodecs.includes(probe.videoCodec) &&
    fastAudioCodecs.includes(probe.audioCodec)
  );
}

export interface VideoInfo {
  durationSeconds: number | null;
  canRemuxFast: boolean;
}

/**
 * Probe a video once to get its duration and whether it can be fast-remuxed.
 * Call this first to decide where the output should go (e.g. regular vs.
 * short-videos folder) before starting the actual conversion.
 */
export async function probeVideoInfo(filePath: string): Promise<VideoInfo> {
  const probe = await probeVideo(filePath);
  return {
    durationSeconds: probe.durationSeconds,
    canRemuxFast: canRemuxFastFromProbe(probe),
  };
}

/**
 * Convert a video to MP4, using previously-probed info to decide between
 * fast remux (stream copy) and full re-encode. Takes the probe result as
 * a parameter so the file is never probed twice.
 *
 * Accepts an optional AbortSignal so processing can be cancelled cleanly
 * (e.g. on Ctrl+C) without leaving orphaned ffmpeg processes.
 */
export async function convertVideo(
  inputPath: string,
  outputPath: string,
  info: VideoInfo,
  signal?: AbortSignal,
): Promise<boolean> {
  const baseArgs = [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    inputPath,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
  ];

  const codecArgs = info.canRemuxFast
    ? ["-c", "copy"]
    : [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
      ];

  const args = [
    ...baseArgs,
    ...codecArgs,
    "-movflags",
    "+faststart",
    outputPath,
  ];

  try {
    await execFileAsync("ffmpeg", args, { timeout: 300_000, signal });
    return true;
  } catch {
    return false;
  }
}
