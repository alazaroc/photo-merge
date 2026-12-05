<div align="center">

# photo-merge

**One trip, five phones, one clean folder.** Merge, normalize and deduplicate everyone's photos & videos into a single organized library — same format, sorted by date, no duplicates, and clear who took what.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/alazaroc/photo-merge/actions/workflows/ci.yml/badge.svg)](https://github.com/alazaroc/photo-merge/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A526-brightgreen)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

</div>

Built for trips where each person took photos on their own phone (iPhone, Android, whatever) and you want to combine everyone's photos and videos afterwards: same format, sorted by date, no duplicates, and it's clear who took what.

## What it does

- Converts all images to JPEG or WebP (from HEIC, PNG, WebP, etc.)
- Converts all videos to MP4 (from MOV, AVI, MKV, MTS, 3GP, etc.)
- Renames everything using the actual capture date from metadata
- Detects and removes duplicates automatically (SHA-256)
- Optionally tags each file with who took it (see [How person names work](#how-person-names-work))
- Preserves GPS location and EXIF by default — optionally strip it for privacy/smaller files
- Works in preview mode so you can see what would happen before processing
- Resumes automatically if interrupted — no need to reprocess everything from scratch (see [Crashes and interruptions](#crashes-and-interruptions))

## Requirements

photo-merge is a Node.js CLI, but the actual photo/video conversion is done by three well-known command-line tools. `npm install` does **not** install these for you — install them separately first:

```bash
# macOS
brew install ffmpeg exiftool imagemagick

# Ubuntu/Debian
sudo apt install ffmpeg libimage-exiftool-perl imagemagick

# Windows (chocolatey)
choco install ffmpeg exiftool imagemagick
```

Also needed: Node.js >= 26.

Runs on macOS, Linux and Windows. Capture dates are read via ExifTool with filesystem timestamp as a fallback — no OS-specific tools required.

If a required tool is missing, photo-merge tells you exactly which one before doing anything else.

## Installation

```bash
npm install -g photo-merge
```

This installs the `photo-merge` command itself. Remember: FFmpeg, ExifTool and ImageMagick (above) are separate and still required.

Or skip the install and run it directly:

```bash
npx photo-merge
```

## Usage

### Interactive mode (recommended for first use)

```bash
photo-merge
```

The wizard asks you step by step — every question has a sensible default so you can just hit Enter if you're happy with it:

```
📸 photo-merge — Let's merge your photos & videos!

? Where are your photos/videos? ./vacation
? Where should the merged files go? ./merged
? Are photos from different people in separate folders? Yes
? Add the person's name to output filenames? Yes
? How should output be organized? Everything together
? Output image format: JPEG
? Remove location & metadata from photos? No
? Preview mode? No
? Use default filename format? Yes

─── Your settings ──────────────────────────
  Input:       ./vacation
  Output:      ./merged
  Per-person:  yes (folder name = person)
  Person name: included in filename
  ...
────────────────────────────────────────────

? Looks good? Start processing? Yes
```

### Direct mode (for scripts or power users)

```bash
photo-merge <input...> <output> [options]
```

The **last argument is always the output**. Everything before it is an input.

```bash
# One input folder
photo-merge ./vacation ./merged

# Multiple input folders (they all get merged into one output)
photo-merge ./alex-phone ./raquel-phone ./camera-sd ./merged

# Flat input (no per-person folders)
photo-merge ./all-mixed-photos ./output --flat --no-person

# Use WebP format and strip metadata
photo-merge ./input ./output --format webp --strip-metadata

# Preview what would happen (no files modified)
photo-merge ./input ./output --dry-run
```

#### Options

| Flag                    | Description                                                   | Default           |
| ----------------------- | ------------------------------------------------------------- | ----------------- |
| `--dry-run`             | Preview mode: see what would happen without modifying files   | off               |
| `--no-person`           | Don't add person name to filenames                            | includes name     |
| `--separate`            | Put photos and videos in separate subfolders                  | off               |
| `--flat`                | Input has no per-person subfolders                            | per-person        |
| `--format <f>`          | Output image format: `jpg` or `webp`                          | `jpg`             |
| `--strip-metadata`      | Remove GPS/EXIF from output images (default: keep it)         | off               |
| `--pattern <p>`         | Custom filename pattern                                       | `{date}_{person}` |
| `--concurrency <n>`     | Number of files processed in parallel                         | auto (CPU cores)  |
| `--short-videos <secs>` | Put videos shorter than this many seconds in their own folder | disabled          |

## How person names work

photo-merge doesn't know anyone's name — it uses **the name of the subfolder each file is in**. If you organize photos by putting each person's files into their own folder, that folder name becomes the "person" tag on every output filename.

```
vacation/
├── alex/          ← everything inside here is tagged "alex"
│   ├── IMG_1234.HEIC
│   └── MOV_0042.MOV
└── raquel/        ← everything inside here is tagged "raquel"
    ├── 20240615_143000.jpg
    └── PXL_20240615_180000.mp4
```

Output:

```
merged/
├── 2024-06-15_14-30-00_alex.jpg
├── 2024-06-15_18-00-00_alex.mp4
├── 2024-06-15_14-30-00_raquel.jpg
└── 2024-06-15_18-00-00_raquel.mp4
```

So rename the folders to whatever name you want to appear in the output (e.g. `alex/`, `mom/`, `camera-sd-card/`) — there's no separate "who is this person" question.

### Flat input (--flat)

If everything is already mixed together in one folder (or you don't care who took what), use `--flat` and no name is added:

```
all-photos/
├── IMG_1234.HEIC
├── 20240615_143000.jpg
├── MOV_0042.MOV
└── PXL_20240615_180000.mp4
```

Output:

```
merged/
├── 2024-06-15_14-30-00.jpg
├── 2024-06-15_14-30-00_1.jpg
├── 2024-06-15_18-00-00.mp4
└── 2024-06-15_18-00-00_1.mp4
```

### Multiple input directories

You can also pass multiple completely separate folders (they don't need to share a parent directory). Each one is still treated as "one person" if you're using the per-person mode:

```bash
photo-merge ./alex-phone ./raquel-phone ./merged
```

## Output options

### Separated (--separate)

```
merged/
├── photos/
│   ├── 2024-06-15_14-30-00_alex.jpg
│   └── 2024-06-15_15-00-00_raquel.jpg
└── videos/
    ├── 2024-06-15_18-00-00_raquel.mp4
    └── 2024-06-16_09-15-33_alex.mp4
```

### WebP format (--format webp)

~25% smaller files than JPEG at similar quality. Great if you'll only view them on modern devices (phones, computers). Less compatible with TVs, printers, or older software.

### Short videos in their own folder (--short-videos)

Handy if you use quick clips to build a trip highlight reel later. Videos shorter than the given number of seconds go into `short-videos/` instead of `videos/` (requires `--separate`):

```bash
photo-merge ./input ./output --separate --short-videos 3
```

```
merged/
├── photos/
├── videos/           ← clips 3s and longer
│   └── 2024-06-15_18-00-00.mp4
└── short-videos/      ← clips under 3s
    └── 2024-06-15_18-05-12.mp4
```

### GPS location & metadata

By default, **GPS location and all EXIF data are preserved** in output photos (camera model, exposure settings, timestamps, everything). This is the same metadata your phone originally recorded.

Use `--strip-metadata` if you'd rather have smaller files and more privacy — for example before sharing photos publicly:

```bash
photo-merge ./input ./output --strip-metadata
```

This removes GPS coordinates and all other EXIF/XMP/IPTC data from the output images. The filename still contains the correct date, since it's extracted from the original file before metadata is stripped.

## Supported formats

| Input                             | Output              |
| --------------------------------- | ------------------- |
| HEIC, HEIF, JPG, JPEG, PNG, WebP  | → `.jpg` or `.webp` |
| MOV, MP4, M4V, AVI, MKV, MTS, 3GP | → `.mp4`            |

Videos with compatible codecs (H.264/HEVC + AAC) are remuxed instantly without re-encoding.

## Performance

Files are processed concurrently. By default, concurrency is picked automatically based on your CPU (cores - 1, capped at 8), so it scales with your machine instead of a fixed number. Override it with `--concurrency <n>` if you want to force a specific value (e.g. lower it if you're running other heavy tasks at the same time).

Capture dates are read in a handful of batched calls to ExifTool instead of one process per file, and video codec/duration probing reuses a single `ffprobe` call per video. Videos with compatible codecs (H.264/HEVC + AAC) are remuxed instantly instead of fully re-encoded — this is usually the biggest time saver for phone videos.

After each run, the summary shows how long it took overall, the average time per file, and the slowest file — useful for spotting an unusually large or problematic file:

```
  Total time        : 3m 42s
  Average per file  : 520ms
  Slowest file      : 8s (IMG_4821.MOV)
```

## Crashes and interruptions

Files are processed concurrently. If the process is interrupted — Ctrl+C, crash, power loss, whatever — you don't need to start over:

- Every file successfully converted is recorded in a small manifest file inside the output folder (`.photo-merge-manifest.jsonl`).
- Just **run the exact same command again**. Already-processed files are detected and skipped; only the remaining files are converted.
- Files that failed with an error are retried automatically (they're not marked as done).
- Any leftover temporary file from the interrupted run is cleaned up automatically before processing resumes.

This also means running the same command twice by mistake won't duplicate anything or waste time reconverting videos you already have.

If you used the interactive wizard and the run ends with errors, photo-merge prints the exact direct-mode command equivalent to what the wizard just ran. Copy-paste it to retry — only the pending/failed files will be processed, everything already done is skipped:

```
3 file(s) failed. Run this exact command to retry only the pending files:
  photo-merge ./vacation ./merged --separate --format webp --strip-metadata --concurrency 6
```

## Logs

After processing, a `logs/` folder is created in the output directory (only if there's something to report):

- `errors.log` — files that couldn't be processed
- `duplicates.log` — files detected as duplicates (skipped)
- `unsupported.log` — files with unsupported extensions (skipped)

## Development

```bash
git clone https://github.com/alazaroc/photo-merge.git
cd photo-merge
npm install
npm run dev -- ./input ./output --dry-run
```

Build:

```bash
npm run build
```

## Documentation

| Document | Content |
| --- | --- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to contribute and run the CLI locally |
| [SECURITY.md](SECURITY.md) | How to report a vulnerability |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Community guidelines |

## License

MIT
