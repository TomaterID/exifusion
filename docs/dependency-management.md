# Dependency management

## What is pinned where

| Dependency | Pin location | Resolver |
|---|---|---|
| ExifTool | [`packaging/exiftool-manifest.json`](../packaging/exiftool-manifest.json:1) — `version`, `url`, `sha256` | [`scripts/fetch-exiftool.mjs`](../scripts/fetch-exiftool.mjs:1) |
| Go modules | [`go.mod`](../go.mod:1) + [`go.sum`](../go.sum:1) | `go mod tidy` |
| Frontend tooling | [`frontend/package.json`](../frontend/package.json:1) + `package-lock.json` | `npm install` |

The ExifTool manifest is the single source of truth for the redistributed
distribution. The download cache lives in the gitignored `build/downloads/`
directory; the cached file name embeds the version, so a version bump always
yields a fresh download.

## ExifTool version upgrade

Upgrading ExifTool is an explicit maintainer step. The fetch script owns the
mechanical part:

```powershell
node scripts/fetch-exiftool.mjs --version 13.70
```

This one command:

1. downloads the official archive and computes its SHA-256;
2. replaces `version`/`url`/`sha256` in
   [`packaging/exiftool-manifest.json`](../packaging/exiftool-manifest.json:1);
3. refreshes the cached license snapshot
   [`licenses/exiftool-LICENSE.txt`](../licenses/exiftool-LICENSE.txt:1) from
   the archive's `exiftool_files/LICENSE` (the Strawberry Perl license ZIP
   stays inside `exiftool_files/` and travels with the distribution);
4. stages the new distribution into `build/staging/runtime/`.

Without `--version`, the same script just ensures the currently pinned
distribution is present.

## Verify after upgrade

Running the tests is a documented instruction step, not a script
responsibility. After the bump, run:

```powershell
# Frontend unit + ExifTool integration tests (use the newly staged ExifTool)
cd frontend
npm test

# Go ExifTool transport tests against the new binary
cd ..
set EXIFUSION_EXIFTOOL=%CD%\build\staging\runtime\exiftool.exe
go test ./...
```

If any test fails, do not commit the manifest bump until the metadata policy
or the test expectations are corrected. Then commit the manifest change and
the refreshed [`licenses/exiftool-LICENSE.txt`](../licenses/exiftool-LICENSE.txt:1).

## What the release build does

[`scripts/package-release-windows.ps1`](../scripts/package-release-windows.ps1:1) only
**consumes** this state: it invokes the fetch script (without `--version`) to
ensure the pinned distribution is present, and assembles the already-refreshed
`licenses/` snapshot into the release. It never mutates the manifest or the
cached license.

## Why tests must run on upgrade

The ExifTool integration tests and the Go transport tests assert exact command
behavior (raw argument transport, stdout/stderr/exit handling, cancellation,
and the full metadata policy round-trip). Running them against a new ExifTool
version is the only way to verify the application still behaves as intended
after the bump.
