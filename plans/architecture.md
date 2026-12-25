# Exifusion MVP Architecture Plan

## 1. Product goal

Exifusion restores metadata after migration from cloud photo services. Cloud exports commonly place media files and user-edited metadata in separate files. Exifusion matches them and writes the metadata back into photos and videos through ExifTool.

MVP constraints:

- Windows is required; macOS remains a future option.
- No installation, account, Store, cloud service, or external runtime.
- The user extracts the release ZIP into an unpacked cloud export and runs `Exifusion.exe`.
- Processing starts automatically when a supported export is found.
- Media files are modified in place. ExifTool owns the physical write/replacement behavior.
- Exifusion remains offline and does not implement an update checker.

## 2. Technology choices

- Wails desktop shell.
- Go as a thin native host.
- Vanilla TypeScript for all application and provider logic.
- Vanilla HTML/CSS/DOM for the minimal UI.
- Vite as a bundler and development server only.
- `tsc --noEmit` as a separate type-check step.
- Official ExifTool Windows distribution bundled in `runtime/`.
- MIT License, `Copyright (c) 2026 Andrey Isaev`.

Release layout:

```text
Exifusion.exe
runtime/
  exiftool.exe
  exiftool_files/
licenses/
README.txt
```

Only `Exifusion.exe` is shown at the top level alongside supporting directories.

## 3. Repository structure

```text
/
  main.go
  app.go
  wails.json
  go.mod
  go.sum

  internal/
    exiftool/        Generic ExifTool process transport
    filesystem/      Generic filesystem operations
    platform/        Dialogs, launch context, shell integration
    bridge/          Wails transport DTOs only

  frontend/
    index.html
    package.json
    package-lock.json
    tsconfig.json
    vite.config.ts
    src/
      main.ts
      app/            Workflow orchestration and state machine
      providers/      Google, Facebook, iCloud adapters
      metadata/       Shared metadata policy and ExifTool command builders
      native/         Adapter over generated Wails bindings
      ui/             DOM rendering and UI state projection
      model/          Provider-neutral TypeScript types
      styles/

  test/
    fixtures/
      google/
        Nov2026/
          Takeout/...
      facebook/
        <MonthYear>/...
      icloud/
        <MonthYear>/...
    integration/

  scripts/
    fetch-exiftool.*
    package-release.*

  packaging/
    exiftool-manifest.json

  licenses/
  plans/
  README.md
  LICENSE
  THIRD_PARTY_NOTICES.md
```

No CI configuration, contribution guide, issue templates, PR templates, changelog, security policy, or ADR collection is required for the MVP.

## 4. Go and TypeScript boundary

### 4.1 Core rule

TypeScript owns all business logic, including exact ExifTool arguments. Go is a generic native equivalent of a small Node native module.

Go must not know:

- Google, Facebook, or iCloud schemas;
- sidecar matching rules;
- EXIF/XMP/QuickTime tag policy;
- Tonfotos compatibility rules;
- processing stages or report semantics.

### 4.2 Generic Go host API

The public Wails boundary contains only generic primitives in these groups:

```text
Environment
  launch arguments
  executable directory
  platform information

Filesystem
  recursive file listing with batched delivery
  text file reading
  report/log writing
  basic stat information

ExifTool
  execute args[] without a shell
  return raw stdout, stderr, and exit status
  cancel the active operation

Dialogs
  select a directory

Shell
  open a file or directory
```

Exact method names and batch sizes are implementation details. The semantic boundary is fixed.

Go locates the bundled ExifTool and may transparently use `-stay_open`. TypeScript must not depend on whether each command starts a process or uses a persistent process.

### 4.3 TypeScript responsibilities

TypeScript:

- detects the provider;
- scans and matches sidecars to media using generic filesystem primitives;
- parses provider JSON/CSV;
- normalizes provider data;
- reads existing media metadata by building ExifTool read commands;
- applies the shared metadata policy;
- builds complete ExifTool write argument arrays;
- interprets ExifTool output and errors;
- owns processing progress and cancellation state;
- writes the final report through the generic Go filesystem API;
- renders the UI.

The provider, metadata, and workflow modules must not import DOM or Wails bindings. Only `frontend/src/native/` talks to Go. Only `frontend/src/ui/` manipulates DOM.

## 5. User workflow

```text
Launch
  -> verify bundled ExifTool
  -> inspect the executable directory for a supported export
  -> if found, start processing immediately
  -> if not found, show a directory picker
  -> process and show status/progress
  -> show final summary and report path
```

There is no preflight or confirmation screen. The user already chose to run an in-place migration utility on an unpacked archive.

The UI is one screen with these states:

- initializing;
- selecting a directory;
- scanning;
- processing;
- cancelling;
- completed;
- fatal error.

MVP controls:

- select a directory only when automatic detection fails;
- cancel;
- open the report;
- close.

No provider settings, per-tag checkboxes, metadata editor, routing, or advanced settings.

## 6. Provider model

Each TypeScript provider adapter owns:

- structural detection of its current export format;
- sidecar filename rules;
- matching sidecars to media;
- parsing and validation;
- conversion to a provider-neutral metadata model;
- provider-specific diagnostics.

Shared metadata policy owns the conversion from provider-neutral values to exact ExifTool commands for each media family.

Provider-neutral values distinguish:

- absent value;
- empty value that means no change;
- present value;
- unsupported value.

No generic framework should be built beyond what the Google implementation and the next real provider require.

## 7. Agreed metadata policy

Tonfotos behavior is the source of truth for field compatibility. The Google batch script is a reference for Takeout naming, sidecar structure, and practical ExifTool usage, not the final field policy.

### 7.1 Common rules

- Preserve an existing reliable `OffsetTimeOriginal`.
- If the original offset is unknown, use the computer's local offset for the capture date. Do not ask the user.
- Restore `FileCreateDate` and `FileModifyDate` from the capture time.
- A non-empty provider description is a Tonfotos Title.
- An empty provider description does not clear existing metadata.
- Google `title`, `creationTime`, `imageViews`, URL, origin information, and people are ignored.
- Google `title` is not used for matching.
- People are not converted into `dc:subject` keywords.

### 7.2 Photos

- Follow Tonfotos `modify_creation_date`, not Google script `AllDates` behavior.
- Write capture time to `DateTimeOriginal` and `OffsetTimeOriginal`.
- If `SubSecTimeOriginal` exists but the provider has no subseconds, write `000` as Tonfotos does.
- Remove `TimeZoneOffset` when writing `OffsetTimeOriginal`.
- Remove `GPSDateStamp` and `GPSTimeStamp` only when the complete pair exists, matching Tonfotos literally.
- Update XMP date fields only when XMP already exists; do not create XMP solely for a date.
- Apply Tonfotos `modify_title` semantics: XMP `dc:title` and `dc:description`, EXIF `ImageDescription` or an existing `XPTitle`, and PNG `Title`.
- Write GPS to EXIF and remove conflicting XMP GPS, including for PNG, matching current Tonfotos behavior.
- Fully zero Google `geoData` means no change, not GPS deletion.
- When `geoData` is present, transfer altitude including valid zero and negative altitude with the correct reference.
- Google `geoData` is the desired Google state. `geoDataExif` is original metadata and may help identify unchanged values, but is not more authoritative.
- On a real embedded metadata change, write `Software=Exifusion` and set EXIF `ModifyDate`, `OffsetTime`, and `SubSecTime` to the processing time, matching Tonfotos `mark_exif_changed` semantics.

### 7.3 Videos

- Update QuickTime container, track, and media create/modify dates.
- Also update Apple `Keys:CreationDate` / `com.apple.quicktime.creationdate`, because Tonfotos prioritizes it when reading.
- Restore filesystem create/modify dates.
- Do not change video description, GPS/altitude, or software/encoder fields in the MVP.

### 7.4 Google matching

- Match from sidecar filenames and known current Google suffix behavior.
- Do not use JSON `title` for matching.
- Support only export variants represented by current repository fixtures. Do not reconstruct obsolete formats without a current user need.

## 8. Test strategy

### 8.1 Self-contained fixture corpus

All test data required by the project lives in the repository. There is no private fixture suite and no external test-data dependency.

Fixtures are grouped by provider and approximate observation period:

```text
test/fixtures/google/Nov2026/...
test/fixtures/facebook/Dec2026/...
test/fixtures/icloud/Jan2027/...
```

The folder contains the actual minimal export tree. It does not contain `fixture.json` manifests or per-fixture documentation. Test names and assertions explain the case.

The existing Google Takeout sample is synthetic and can become the initial Google fixture after path cleanup.

### 8.2 Adding real Facebook/iCloud exports

Before committing data from a real export:

1. Keep only the smallest directory tree required by a test.
2. Replace personal media with generated synthetic media of the same relevant format.
3. Preserve the real sidecar schema, field types, directory layout, encoding, and naming behavior.
4. Manually replace names, IDs, URLs, timestamps, captions, coordinates, and other personal values with synthetic values.
5. Review every file in the fixture before committing.

Do not build an automatic sanitizer until repeated fixture additions demonstrate a need.

### 8.3 TypeScript tests

Use Vitest because the frontend already uses Vite and TypeScript.

Test:

- provider detection;
- current sidecar naming and matching behavior;
- Unicode, long names, and truncated suffixes represented by actual fixtures;
- JSON/CSV parsing and malformed known fields;
- normalization of absent/empty/present values;
- timezone and offset policy;
- exact ExifTool argument arrays;
- workflow state transitions and report totals.

Do not test hypothetical historical formats or build a generic schema-drift framework.

### 8.4 Go tests

Test only native infrastructure:

- raw ExifTool argument transport;
- stdout/stderr/exit status;
- persistent-process lifecycle if used;
- cancellation and process death;
- recursive listing and text I/O;
- launch context and shell operations where practical.

No provider or metadata-tag tests belong in Go.

### 8.5 ExifTool integration tests

For each relevant media format:

1. Copy a synthetic source fixture to a temporary directory.
2. Build commands through the real TypeScript metadata policy.
3. Apply them using the pinned bundled ExifTool.
4. Read metadata back through ExifTool JSON.
5. Compare exact relevant fields with a golden expectation.
6. Verify unrelated seeded metadata remains intact.

Initial format/field cases:

- JPEG with and without EXIF/XMP;
- PNG date/title/GPS policy;
- HEIC/HEIF;
- TIFF;
- QuickTime MP4/MOV dates;
- existing and missing offsets;
- subseconds;
- full and partial GPS timestamp pairs;
- zero and negative altitude;
- empty and non-empty descriptions;
- filesystem create/modify dates;
- repeat-run behavior;
- corrupt media, malformed sidecar, and ExifTool failure.

Full GUI automation is not required. The UI is a thin projection of tested workflow state.

## 9. Packaging, signing, and release

A public local release script:

1. checks a clean Git tree and release version;
2. runs TypeScript type checks/tests/build and Go tests/build;
3. creates staging from scratch;
4. obtains the pinned official ExifTool distribution and verifies SHA-256;
5. assembles the portable layout and required third-party licenses;
6. signs an explicit allowlist containing only Exifusion-owned PE files;
7. uses SignTool `/a`, SHA-256, the existing hardware token/PIN flow, and the GlobalSign RFC 3161 timestamp service;
8. verifies the final Authenticode status, actual signer, and timestamp;
9. does not sign ExifTool, Perl, or third-party DLLs with the Exifusion certificate;
10. creates the release ZIP and checksum.

The maintainer creates the Git tag and GitHub Release manually. There are no GitHub Actions, signing secrets, private release repositories, Stores, or package registries in the MVP workflow.

## 10. README specification

The README is written in English and serves as the project landing page.

Required sections:

1. **Hero** — name, concise value proposition, Windows/MIT/release badges, screenshot when available, and a clear release download link.
2. **The problem** — cloud exports separate media from edited metadata. To make corrected dates, places, and descriptions available to [Tonfotos](https://tonfotos.com/) and other photo software, the values must be written back into the media files.
3. **Quick start** — download ZIP, extract into the unpacked export, run `Exifusion.exe`, wait for completion. Emphasize no installation, account, upload, or command line.
4. **Supported exports** — honest release-specific table. Never label Facebook/iCloud supported before fixtures and tests pass.
5. **Restored metadata** — user-facing table of dates/timezones, filesystem dates, photo location/altitude, title/description, and video dates. Do not lead with tag names.
6. **Privacy and safety** — local processing, no uploads, no network/update checks, in-place modification, keep the original downloaded archive until results are verified, errors are reported.
7. **Why Exifusion** — practical field mapping based on real-world compatibility work from [Tonfotos](https://tonfotos.com/), provider naming quirks, timezone preservation, ExifTool format support, portable signed Windows release.
8. **Limitations** — only current release limitations: providers/export periods, unsupported people/faces, unsupported video fields, Windows/macOS status, archive extraction requirement.
9. **Development** — short stack summary, prerequisites, build/test commands, fixture privacy rule, and link to this architecture plan if it remains useful publicly.
10. **License and acknowledgements** — Exifusion MIT License; separate ExifTool license/upstream link; required third-party notices.

README rules:

- English only.
- User value before implementation details.
- Short paragraphs, tables, and a screenshot.
- No unsupported promises.
- No troubleshooting/FAQ section until real questions exist.
- No manual Authenticode/checksum verification tutorial for ordinary users.
- No generic OSS boilerplate or decorative CI badges.
- Keep support and limitations current for every release.

## 11. Minimal documentation set

- `README.md` — product landing page and basic development entry point.
- `LICENSE` — MIT, `Copyright (c) 2026 Andrey Isaev`.
- `THIRD_PARTY_NOTICES.md` and bundled license texts required for redistribution.
- This architecture plan as implementation context.

Additional documents are added only after a demonstrated need.

## 12. Implementation order

1. Remove or isolate research prototypes from the product source layout.
2. Create the Wails + vanilla TypeScript + Vite skeleton.
3. Implement the generic Go host boundary and generated TypeScript adapter.
4. Normalize the synthetic Google Takeout fixture under `test/fixtures/google/Nov2026/`.
5. Implement the Google provider and TypeScript command-building policy with tests.
6. Add pinned ExifTool integration tests and media golden expectations.
7. Add the automatic workflow state machine and minimal UI.
8. Add cancellation, report writing, and error classification.
9. Add Facebook after committing a manually anonymized current fixture.
10. Add iCloud after obtaining and anonymizing a real current CSV export.
11. Implement the local packaging/signing script, MIT License, notices, and README.
12. Build a signed Windows release candidate and perform a clean-machine smoke test.

## 13. Explicitly deferred

- Exact Wails method names and batch sizes.
- Performance optimizations until measured on a large current export.
- Historical provider formats not represented by current fixtures.
- People/face metadata.
- Video description, GPS, altitude, and software fields.
- macOS packaging, signing, and notarization.
- UI settings and advanced controls.
- CI, issue templates, contribution guides, private fixture corpora, schema fingerprints, and automated sanitizers.
