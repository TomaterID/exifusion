# Exifusion Architecture

Concise reference for the implemented system.

## Stack

- Wails v2 desktop shell.
- Go as a thin native host (generic primitives only).
- Vanilla TypeScript for all application, provider, and metadata logic.
- Vanilla HTML/CSS/DOM for the single-screen UI.
- Vite as bundler/dev server, `tsc --noEmit` as the type-check step.
- Official ExifTool Windows distribution bundled in `runtime/`.

## Boundary

TypeScript owns all business logic, including exact ExifTool arguments. Go is
a generic native module and must not know about providers, schemas, or EXIF
tag policy.

The Wails boundary exposes only these groups:

- **Environment** — launch args, executable dir, platform.
- **Filesystem** — recursive listing (paginated), text read/write, stat.
- **ExifTool** — execute `args[]` without a shell; return raw stdout/stderr/
  exit code; cancel the active invocation.
- **Dialogs** — select a directory.
- **Shell** — open a file or directory.

Go locates the bundled ExifTool and may run each command as its own process or
transparently use `-stay_open`; TypeScript must not depend on which.

## Layout

```text
Exifusion.exe
runtime/
  exiftool.exe
  exiftool_files/
licenses/
README.txt
```

Only `Exifusion.exe` sits at the top level alongside supporting directories.

## Modules

| Directory | Responsibility |
|---|---|
| `internal/bridge` | Wails transport DTOs only |
| `internal/exiftool` | Generic ExifTool process transport |
| `internal/filesystem` | Generic filesystem operations |
| `internal/platform` | Dialogs, launch context, shell integration |
| `frontend/src/native` | Adapter over the generated Wails bindings (only here talks to Go) |
| `frontend/src/providers` | Provider detection, sidecar matching, parsing, normalization |
| `frontend/src/metadata` | Shared metadata policy and ExifTool command builders |
| `frontend/src/app` | Workflow state machine and report generation |
| `frontend/src/ui` | DOM rendering (only here touches the DOM) |

Provider, metadata, and workflow modules never import DOM or Wails bindings.

## Providers

- **Google Takeout** — structural detection of `Takeout/Google Photos`, current
  `*.supplemental-metadata.json` sidecars, JSON parsing/normalization. A
  non-empty `description` becomes a Title (or a Comment when longer than 100
  characters); fully-zero `geoData` means "no change"; `taken` date comes from
  `photoTakenTime`.
- **Facebook** — structural detection of `your_facebook_activity` and
  `your_activity_across_facebook` (two current roots with the same posts
  layout). Media metadata is merged across `posts/album/*.json`,
  `your_uncategorized_photos.json`, `your_videos.json`, and the posts timeline
  by media `uri`. Capture date is `taken_timestamp` falling back to
  `creation_timestamp`; the `description` caption (repaired from Facebook's
  broken UTF-8-as-Latin-1 encoding) becomes a Title or, when longer than 100
  characters, a Comment. GPS latitude/longitude come only from
  `media_metadata.photo_metadata.exif_data[0].latitude`/`.longitude` (both
  required, finite, in range; `(0,0)` is valid). Facebook provides no altitude,
  so altitude is optional in the model and is never written from Facebook.

## Metadata policy

- The real media format is read from ExifTool's `File:FileTypeExtension` during
  the per-file metadata read, never from the filename. WebP is a first-class
  photo family that uses the common non-PNG photo policy, so it receives the
  shared EXIF/XMP date, title, and GPS fields but never the PNG-specific
  `PNG:Title`/`PNG:Description` tags.
- When the filename disagrees with the real format (Facebook mislabels bytes,
  e.g. JPEG under `.avif` or `.webp`), the write is staged through a temporary
  sibling with the canonical extension and then moved back, preserving the
  original filename. Files ExifTool cannot recognize are skipped, since a write
  would fail anyway.
- Tag values containing non-ASCII characters or newlines are sent to ExifTool
  through a UTF-8 JSON file (`-json=<file>`), never through the Windows command
  line, so Cyrillic/emoji captions survive regardless of the system code page.
  ASCII-only arguments (deletions, dates, numbers, file paths) stay on the
  command line.
- A non-empty caption is written as a **Title** (`XMP-dc:Title`/`Description`,
  `EXIF:ImageDescription`/`XPTitle`, PNG `Title`). Captions longer than 100
  characters are written as a **Comment** (`XMP-acdsee:Notes`,
  `EXIF:XPComment`, PNG `Description`) instead, matching Tonfotos semantics.
- A rewrite is triggered only when a primary Tonfotos-read field would change;
  ride-along cleanups and filesystem dates never trigger a write on their own.
- When a capture date is restored, the file creation date mirrors the capture
  date while the modification date is left to the actual rewrite time.
- GPS latitude/longitude and their references are written whenever the desired
  location is present. The altitude and its reference are written only when the
  provider supplies an altitude (Google); when the desired altitude is
  undefined (Facebook), only latitude/longitude/ref are written and existing
  EXIF/XMP altitude fields are left untouched.

## Workflow

```text
Launch -> verify ExifTool -> scan executable dir
  -> export found: process immediately
  -> export not found: show directory picker, then process
  -> show status/progress -> final summary + report path
```

One screen, states: initializing, selecting, scanning, processing, cancelling,
completed, fatal error. Controls: cancel, open report, close (plus a folder
picker only when automatic detection fails).

## Tests

- Vitest for provider detection, sidecar matching, parsing/normalization,
  timezone/offset policy, exact ExifTool argument arrays, and workflow state
  transitions/report totals.
- Go `testing` for the raw ExifTool transport, cancellation, listing, and text
  I/O.
- ExifTool integration tests copy synthetic media to a temporary directory,
  build commands through the real policy, apply them with the pinned ExifTool,
  and read results back as JSON. Fixture sources are never mutated.

## Packaging and signing

The local [`scripts/package-release-windows.ps1`](../scripts/package-release-windows.ps1:1)
checks a clean tree, runs all tests and `wails build`, obtains the pinned
ExifTool, assembles the portable layout, signs **only** the Exifusion-owned PE
allowlist (`Exifusion.exe`), verifies Authenticode, and produces a ZIP plus a
SHA-256 checksum. ExifTool, Perl, and third-party DLLs are never signed.

## Dependency management

See [`docs/dependency-management.md`](dependency-management.md:1) for how the
pinned ExifTool version, its license snapshot, and the upgrade procedure work.
