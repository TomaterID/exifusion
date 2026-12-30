# Exifusion

**Put your cloud-export metadata back into your photos and videos.**

Exifusion is a portable Windows desktop utility that restores the dates, places,
and descriptions that cloud photo services keep in separate metadata files —
directly into the media files themselves.

![Windows](https://img.shields.io/badge/Windows-required-blue)
![License](https://img.shields.io/badge/license-MIT-green)

![Exifusion combines exported media with JSON metadata and restores dates, locations, and descriptions](docs/assets/exifusion-banner.webp)

## The problem

Cloud exports separate media from the metadata you edited online. Google Takeout,
for example, ships each photo with a JSON sidecar that holds the corrected
capture time, GPS location, and description. Photo software that reads the files
themselves never sees those values.

To make corrected dates, places, and descriptions available to
[Tonfotos](https://tonfotos.com/) and other photo management software, the values must be
written back into the media files. Exifusion does exactly that — automatically.

## Quick start

1. Download the latest `Exifusion-<version>-win-x64.zip` from the project's
   GitHub Releases page.
2. Extract the ZIP **into the unpacked cloud export**.
3. Run `Exifusion.exe`.
4. Wait for completion and open the report.

No installation, no account, no upload, no command line.

## Supported exports

| Provider | Export format | Status |
|---|---|---|
| Google Takeout | `*.supplemental-metadata.json` sidecars (current) | ✅ Supported |
| Facebook | `your_facebook_activity` / `your_activity_across_facebook` posts JSONs | ✅ Supported |
| iCloud | — | Planned — no fixture yet |

Facebook metadata is merged across the album, uncategorized-photos, videos,
and posts JSON files by media path, under either `your_facebook_activity` or
`your_activity_across_facebook`. Facebook captions are restored as titles.
Facebook photo location is restored only when the export JSON carries exact
coordinates in `media_metadata.photo_metadata.exif_data[0]`; Facebook provides
no altitude, so altitude is never written from a Facebook export. iCloud is
intentionally not listed as supported until a real, anonymized fixture and
tests exist.

## Restored metadata

| What | Photos | Videos |
|---|---|---|
| Capture date and timezone | ✅ | ✅ |
| Filesystem create/modify dates | ✅ | ✅ |
| Location and altitude | ✅ | — |
| Title and description | ✅ | — |

Unchanged metadata is preserved. An empty Google description never clears an
existing one, and a fully empty Google location means "no change".

## Privacy and safety

- **Local only.** All processing happens on your machine. Exifusion never
  uploads, never phones home, and has no update checker.
- **In place.** Media files are modified where they are. Keep your original
  downloaded archive until you have verified the results.
- **Transparent.** Every file is reported as restored, skipped, or failed, and
  a plain-text report is written next to the executable.

## Why Exifusion

- Field mapping based on real-world compatibility work from
  [Tonfotos](https://tonfotos.com/), including its date, timezone, title, and
  GPS semantics.
- Handles provider naming quirks and timezone preservation rather than just
  stamping "all dates".
- ExifTool underneath for broad, battle-tested format support (JPEG, PNG, HEIC,
  TIFF, WebP, MP4/MOV).
- A portable, signed Windows release with no runtime to install.

## Limitations

- Windows only; macOS is a future option.
- The current release supports the current Google Takeout sidecar format
  represented by the repository fixtures.
- People/face metadata is not restored (impossible since Google does not export face regions, only people names).
- Video description, GPS, and altitude are not changed in this release.
- The export must be extracted first; Exifusion does not read ZIP archives.

## Development

Stack: Wails v2 + Go (thin native host) + vanilla TypeScript/Vite.

Prerequisites: Go 1.23+, Node.js 20+, and the Wails CLI.

### Setup (first checkout)

Resolve Go modules:

```powershell
go mod tidy
```

Fetch the pinned ExifTool distribution:

```powershell
node scripts\fetch-exiftool.mjs
```

Install frontend dependencies:

```powershell
cd frontend
npm install
cd ..
```

### Tests

Frontend:

```powershell
cd frontend
npm test
```

Go native-host tests:

```powershell
$env:EXIFUSION_EXIFTOOL = "$PWD\build\staging\runtime\exiftool.exe"
go test ./...
```

### Build (unsigned)

```powershell
wails build
```

### Dev mode

```powershell
wails dev
```

### Release

The release version comes from [`wails.json`](wails.json:1) (`info.productVersion`),
which is committed to the repository.

Signed (PIN is entered on the token):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package-release-windows.ps1
```

Unsigned:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package-release-windows.ps1 -SkipSign
```

The architecture plan lives in [`docs/architecture.md`](docs/architecture.md:1).

Fixture privacy rule: before committing data from a real export, keep only the
smallest required tree, replace personal media with synthetic media of the same
format, and replace personal values (names, IDs, URLs, timestamps, coordinates)
with synthetic ones.

## License and acknowledgements

Exifusion is licensed under the MIT License — see [`LICENSE`](LICENSE:1),
Copyright (c) 2026 Andrey Isaev.

The release bundles the official [ExifTool](https://exiftool.org/) Windows
distribution under its own license (see `licenses/` in the release). See
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md:1) for the complete list of
redistributed and build-time components.
