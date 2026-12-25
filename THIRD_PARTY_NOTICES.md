# Third-party notices

Exifusion redistributes the following third-party components in its Windows
release. Their license texts are bundled in the `licenses/` directory of the
release ZIP.

## ExifTool

- Component: ExifTool (official Windows x64 distribution)
- Purpose: reads and writes photo/video metadata
- License: Perl Artistic License (with a GPL option)
- Upstream: https://exiftool.org/
- Bundled license: `licenses/exiftool-LICENSE`

The official Windows distribution also bundles a Strawberry Perl runtime.
Its license texts ship inside the distribution's
`exiftool_files/Licenses_Strawberry_Perl.zip` and are not modified.

## Wails

- Component: Wails v2 desktop application framework
- Purpose: native shell hosting the frontend
- License: MIT
- Upstream: https://wails.io/

## Frontend tooling (build-time only, not redistributed)

- Vite — MIT — https://vite.dev/
- TypeScript — Apache-2.0 — https://www.typescriptlang.org/
- Vitest — MIT — https://vitest.dev/

These tools are used to build the Exifusion frontend; they are not shipped in
the release ZIP.
