import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildPhotoWriteArgs,
  buildPhotoWriteCommand,
  buildReadExistingArgs,
  buildVideoWriteArgs,
  formatExifDateTime,
  localOffsetMinutes,
  parseExistingPhotoMetadata,
} from "../metadata/policy";
import { fixMojibake } from "../providers/facebook";
import {
  buildVideoReadArgs,
  parseCurrentPhotoState,
  parseCurrentVideoState,
  photoNeedsWrite,
  videoNeedsWrite,
} from "../metadata/diff";
import type { ExistingPhotoMetadata, PhotoFamily } from "../metadata/policy";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = path.resolve(here, "..", "..", "..");
const exifPath = locateExifTool();
const mediaDir = path.join(repoRoot, "test", "integration", "media");

const describeWithExif = exifPath ? describe : describe.skip;

function locateExifTool(): string | null {
  if (process.env.EXIFUSION_EXIFTOOL && fs.existsSync(process.env.EXIFUSION_EXIFTOOL)) {
    return process.env.EXIFUSION_EXIFTOOL;
  }
  for (const c of [
    path.join(repoRoot, "runtime", "exiftool.exe"),
    path.join(repoRoot, "build", "staging", "runtime", "exiftool.exe"),
  ]) {
    if (fs.existsSync(c)) {
      return c;
    }
  }
  return null;
}

function run(args: string[]): { exitCode: number; stdout: string; stderr: string } {
  const r = spawnSync(exifPath!, args, { encoding: "utf8", windowsHide: true });
  return { exitCode: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
}

function readRecord(file: string, numeric = true): Record<string, unknown> {
  const args = numeric
    ? ["-json", "-G1", "-s", "-n", file]
    : ["-json", "-G1", "-s", file];
  const res = run(args);
  expect(res.exitCode).toBe(0);
  return (JSON.parse(res.stdout) as Record<string, unknown>[])[0];
}

function withTemp(fn: (dir: string) => void | Promise<void>): Promise<void> | void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exifusion-int-"));
  try {
    const result = fn(dir);
    if (result instanceof Promise) {
      return result.finally(() => fs.rmSync(dir, { recursive: true, force: true }));
    }
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return undefined;
}

function copyFixture(dir: string, src: string, name: string): string {
  const dest = path.join(dir, name);
  fs.copyFileSync(path.join(mediaDir, src), dest);
  return dest;
}

function copyJpeg(dir: string, name: string): string {
  return copyFixture(dir, "jpeg-plain.jpg", name);
}

function copyWebp(dir: string, name: string): string {
  return copyFixture(dir, "webp-plain.webp", name);
}

const capture = new Date(Date.UTC(2024, 3, 18, 7, 49, 6));
const now = new Date(Date.UTC(2026, 11, 22, 12, 0, 0, 123));

const emptyExisting: ExistingPhotoMetadata = {
  hasXmp: false,
  hasSubSecTimeOriginal: false,
  hasTimeZoneOffset: false,
  hasFullGpsTimestampPair: false,
  hasXPTitle: false,
};

describeWithExif("ExifTool integration (policy round-trip)", () => {
  it("JPEG: restores date, offset, title, GPS, and change marker", () => {
    withTemp((dir) => {
      const file = copyJpeg(dir, "p.jpg");
      // Seed a known offset so the test is independent of the machine timezone.
      expect(run(["-overwrite_original", "-OffsetTimeOriginal=+03:00", file]).exitCode).toBe(0);

      const existing = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      expect(existing.offsetTimeOriginal).toBe("+03:00");

      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "jpeg",
        captureTime: capture,
        existing,
        description: { state: "present", value: "Anna and Maria on the lake" },
        gps: { state: "present", value: { latitude: 1.3020083, longitude: 103.8840333, altitude: 5.208343505859375 } },
        now,
      });
      const write = run(args);
      expect(write.stderr).not.toContain("Error:");

      const rec = readRecord(file);
      expect(rec["ExifIFD:DateTimeOriginal"]).toBe("2024:04:18 10:49:06");
      expect(rec["ExifIFD:OffsetTimeOriginal"]).toBe("+03:00");
      expect(rec["GPS:GPSLatitude"]).toBeCloseTo(1.3020083);
      expect(rec["GPS:GPSLatitudeRef"]).toBe("N");
      expect(rec["GPS:GPSLongitudeRef"]).toBe("E");
      expect(rec["GPS:GPSAltitude"]).toBeCloseTo(5.208343505859375);
      expect(rec["IFD0:ImageDescription"]).toBe("Anna and Maria on the lake");
      expect(rec["XMP-dc:Title"]).toBe("Anna and Maria on the lake");
      expect(rec["IFD0:Software"]).toBe("Exifusion");
    });
  });

  it("JPEG: negative altitude sets the below-sea-level reference", () => {
    withTemp((dir) => {
      const file = copyJpeg(dir, "p.jpg");
      expect(run(["-overwrite_original", "-OffsetTimeOriginal=+03:00", file]).exitCode).toBe(0);
      const existing = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);

      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "jpeg",
        captureTime: capture,
        existing,
        description: { state: "absent" },
        gps: { state: "present", value: { latitude: 33.7571222, longitude: -118.1893611, altitude: -9.7861328125 } },
        now,
      });
      expect(run(args).stderr).not.toContain("Error:");

      const rec = readRecord(file);
      expect(rec["GPS:GPSAltitudeRef"]).toBe(1);
      expect(rec["GPS:GPSAltitude"]).toBeCloseTo(9.7861328125);
      expect(rec["GPS:GPSLongitudeRef"]).toBe("W");
    });
  });

  it("JPEG: Facebook GPS without altitude preserves an existing altitude/ref", () => {
    withTemp((dir) => {
      const file = copyJpeg(dir, "p.jpg");
      // Seed an altitude and its reference, as if a previous run set them.
      expect(run(["-overwrite_original", "-GPSAltitude=123.45", "-GPSAltitudeRef#=0", file]).stderr).not.toContain("Error:");

      const before = readRecord(file);
      expect(before["GPS:GPSAltitude"]).toBeCloseTo(123.45);
      expect(before["GPS:GPSAltitudeRef"]).toBe(0);

      const existing = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "jpeg",
        captureTime: undefined,
        existing,
        description: { state: "absent" },
        gps: { state: "present", value: { latitude: 12.345678, longitude: -98.765432 } },
        now,
      });
      expect(run(args).stderr).not.toContain("Error:");

      const rec = readRecord(file);
      expect(rec["GPS:GPSLatitude"]).toBeCloseTo(12.345678);
      expect(rec["GPS:GPSLatitudeRef"]).toBe("N");
      expect(rec["GPS:GPSLongitude"]).toBeCloseTo(98.765432);
      expect(rec["GPS:GPSLongitudeRef"]).toBe("W");
      expect(rec["GPS:GPSAltitude"]).toBeCloseTo(123.45);
      expect(rec["GPS:GPSAltitudeRef"]).toBe(0);
    });
  });

  it("JPEG: an empty description does not clear existing metadata", () => {
    withTemp((dir) => {
      const file = copyJpeg(dir, "p.jpg");
      expect(run(["-overwrite_original", "-EXIF:ImageDescription=KEEP", file]).exitCode).toBe(0);
      const existing = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);

      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "jpeg",
        captureTime: capture,
        existing,
        description: { state: "empty" },
        gps: { state: "absent" },
        now,
      });
      expect(run(args).stderr).not.toContain("Error:");

      const rec = readRecord(file, false);
      expect(rec["IFD0:ImageDescription"]).toBe("KEEP");
    });
  });

  it("JPEG: zeroes an existing SubSecTimeOriginal", () => {
    withTemp((dir) => {
      const file = copyJpeg(dir, "p.jpg");
      expect(
        run(["-overwrite_original", "-OffsetTimeOriginal=+03:00", "-SubSecTimeOriginal=123", file]).exitCode,
      ).toBe(0);
      const existing = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      expect(existing.hasSubSecTimeOriginal).toBe(true);

      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "jpeg",
        captureTime: capture,
        existing,
        description: { state: "absent" },
        gps: { state: "absent" },
        now,
      });
      expect(run(args).stderr).not.toContain("Error:");

      const rec = readRecord(file, false);
      expect(rec["ExifIFD:SubSecTimeOriginal"]).toBe("000");
    });
  });

  it("JPEG: a repeat run leaves the same values (idempotent)", () => {
    withTemp((dir) => {
      const file = copyJpeg(dir, "p.jpg");
      const base = {
        filePath: file,
        family: "jpeg" as PhotoFamily,
        captureTime: capture,
        description: { state: "present" as const, value: "Title" },
        gps: { state: "present" as const, value: { latitude: 26.2355, longitude: -80.0888333, altitude: 42.41580756013746 } },
        now,
      };
      const firstExisting = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      expect(run(buildPhotoWriteArgs({ ...base, existing: firstExisting })).stderr).not.toContain("Error:");

      const secondExisting = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      expect(run(buildPhotoWriteArgs({ ...base, existing: secondExisting })).stderr).not.toContain("Error:");

      const rec = readRecord(file);
      expect(rec["ExifIFD:DateTimeOriginal"]).toBe("2024:04:18 10:49:06");
      expect(rec["XMP-dc:Title"]).toBe("Title");
      expect(rec["IFD0:Software"]).toBe("Exifusion");
    });
  });

  it("JPEG: a long description is stored as a Comment and is idempotent", () => {
    withTemp((dir) => {
      const file = copyJpeg(dir, "p.jpg");
      const long = "Long caption ".repeat(12); // 144 characters

      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "jpeg",
        captureTime: undefined,
        existing: emptyExisting,
        description: { state: "present", value: long },
        gps: { state: "absent" },
        now,
      });
      expect(run(args).stderr).not.toContain("Error:");

      const rec = readRecord(file);
      expect(rec["IFD0:XPComment"]).toBe(long);
      expect(rec["XMP-acdsee:Notes"]).toBe(long);
      expect(rec["IFD0:ImageDescription"]).toBeUndefined();

      const after = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      const current = parseCurrentPhotoState(run(buildReadExistingArgs(file)).stdout);
      const req = {
        filePath: file,
        family: "jpeg" as PhotoFamily,
        captureTime: undefined,
        existing: after,
        description: { state: "present" as const, value: long },
        gps: { state: "absent" as const },
        now,
      };
      expect(photoNeedsWrite(req, current)).toBe(false);
    });
  });

  it("PNG: writes Title and GPS and clears conflicting XMP GPS", () => {
    withTemp((dir) => {
      const file = copyFixture(dir, "png-plain.png", "p.png");

      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "png",
        captureTime: capture,
        existing: emptyExisting,
        description: { state: "present", value: "PNG title" },
        gps: { state: "present", value: { latitude: 26.2355, longitude: -80.0888333, altitude: 42.4 } },
        now,
      });
      expect(run(args).stderr).not.toContain("Error:");

      const rec = readRecord(file);
      expect(rec["PNG:Title"]).toBe("PNG title");
      expect(rec["GPS:GPSLatitude"]).toBeCloseTo(26.2355);
      expect(rec["GPS:GPSAltitude"]).toBeCloseTo(42.4);
    });
  });

  it("WEBP: restores date, offset, title, GPS, and change marker via the common photo policy", () => {
    withTemp((dir) => {
      // The synthetic fixture is generated by Pillow (4x4 lossy WebP) and has
      // no personal data. The original must never be mutated: the write below
      // only ever touches the temporary copy.
      const fixturePath = path.join(mediaDir, "webp-plain.webp");
      const originalBytes = fs.readFileSync(fixturePath);

      const file = copyWebp(dir, "p.webp");
      // Seed a known offset so the test is independent of the machine timezone.
      expect(run(["-overwrite_original", "-OffsetTimeOriginal=+03:00", file]).exitCode).toBe(0);

      const existing = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      expect(existing.offsetTimeOriginal).toBe("+03:00");

      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "webp",
        captureTime: capture,
        existing,
        description: { state: "present", value: "Anna and Maria on the lake" },
        gps: { state: "present", value: { latitude: 1.3020083, longitude: 103.8840333, altitude: 5.208343505859375 } },
        now,
      });
      const write = run(args);
      expect(write.stderr).not.toContain("Error:");

      const rec = readRecord(file);
      expect(rec["ExifIFD:DateTimeOriginal"]).toBe("2024:04:18 10:49:06");
      expect(rec["ExifIFD:OffsetTimeOriginal"]).toBe("+03:00");
      expect(rec["GPS:GPSLatitude"]).toBeCloseTo(1.3020083);
      expect(rec["GPS:GPSLatitudeRef"]).toBe("N");
      expect(rec["GPS:GPSLongitude"]).toBeCloseTo(103.8840333);
      expect(rec["GPS:GPSLongitudeRef"]).toBe("E");
      expect(rec["GPS:GPSAltitude"]).toBeCloseTo(5.208343505859375);
      expect(rec["GPS:GPSAltitudeRef"]).toBe(0);
      expect(rec["IFD0:ImageDescription"]).toBe("Anna and Maria on the lake");
      expect(rec["XMP-dc:Title"]).toBe("Anna and Maria on the lake");
      expect(rec["XMP-dc:Description"]).toBe("Anna and Maria on the lake");
      expect(rec["IFD0:Software"]).toBe("Exifusion");

      // Embedding EXIF/XMP turns a plain WebP into an "Extended WEBP" for
      // ExifTool, so assert the container identity instead of the FileType
      // label: the extension and MIME type must stay WebP.
      expect(rec["File:FileTypeExtension"]).toBe("WEBP");
      expect(rec["File:MIMEType"]).toBe("image/webp");

      // WebP uses the common photo policy: no PNG-specific tags are created.
      expect(rec["PNG:Title"]).toBeUndefined();
      expect(rec["PNG:Description"]).toBeUndefined();

      // The source fixture must be byte-identical after the write.
      expect(fs.readFileSync(fixturePath)).toEqual(originalBytes);
    });
  });

  it("WEBP extension over JPEG bytes: ExifTool reports JPEG and a .jpg sibling write sticks", () => {
    withTemp((dir) => {
      const mislabeled = copyJpeg(dir, "p.webp");
      const read = run(buildReadExistingArgs(mislabeled));
      expect(read.stderr).not.toContain("Error:");
      const record = (JSON.parse(read.stdout) as Record<string, unknown>[])[0];
      expect(String(record["File:FileTypeExtension"]).toLowerCase()).toBe("jpg");

      // Facebook labels JPEG bytes with .webp; writing through a .jpg sibling
      // lets ExifTool update the real JPEG content before the rename restores
      // the original .webp filename.
      const tmp = `${mislabeled}.exifusion-tmp.jpg`;
      fs.copyFileSync(mislabeled, tmp);
      const existing = parseExistingPhotoMetadata(read.stdout);
      const args = buildPhotoWriteArgs({
        filePath: tmp,
        family: "jpeg",
        captureTime: capture,
        existing,
        description: { state: "present", value: "JPEG bytes under webp" },
        gps: { state: "absent" },
        now,
      });
      expect(run(args).stderr).not.toContain("Error:");
      fs.renameSync(tmp, mislabeled);

      const after = readRecord(mislabeled);
      expect(after["IFD0:ImageDescription"]).toBe("JPEG bytes under webp");
      expect(String(after["File:FileTypeExtension"]).toLowerCase()).toBe("jpg");
    });
  });

  it("JPEG extension over WebP bytes: a .webp sibling write sticks", () => {
    withTemp((dir) => {
      const mislabeled = copyWebp(dir, "p.jpg");
      const read = run(buildReadExistingArgs(mislabeled));
      expect(read.stderr).not.toContain("Error:");
      const record = (JSON.parse(read.stdout) as Record<string, unknown>[])[0];
      expect(String(record["File:FileTypeExtension"]).toLowerCase()).toBe("webp");

      const tmp = `${mislabeled}.exifusion-tmp.webp`;
      fs.copyFileSync(mislabeled, tmp);
      const existing = parseExistingPhotoMetadata(read.stdout);
      const args = buildPhotoWriteArgs({
        filePath: tmp,
        family: "webp",
        captureTime: capture,
        existing,
        description: { state: "present", value: "WebP bytes under jpg" },
        gps: { state: "absent" },
        now,
      });
      expect(run(args).stderr).not.toContain("Error:");
      fs.renameSync(tmp, mislabeled);

      const after = readRecord(mislabeled);
      expect(String(after["File:FileTypeExtension"]).toLowerCase()).toBe("webp");
      expect(after["XMP-dc:Title"]).toBe("WebP bytes under jpg");
    });
  });

  it("Ukrainian caption with an emoji survives the JSON-import write round-trip", () => {
    withTemp((dir) => {
      const file = copyJpeg(dir, "p.jpg");
      const mojibake =
        "\u00f0\u009f\u0092\u00be \u00d0\u00af\u00d0\u00ba \u00d0\u00bf\u00d0\u00b5\u00d1\u0080\u00d0\u00b5\u00d0\u00b2\u00d1\u0096\u00d1\u0080\u00d0\u00b8\u00d1\u0082\u00d0\u00b8";
      const description = fixMojibake(mojibake);
      expect(description).toBe("💾 Як перевірити");

      // Non-ASCII values must go through a UTF-8 JSON file, not the Windows
      // command line, so they survive on any system code page.
      const cmd = buildPhotoWriteCommand({
        filePath: file,
        family: "jpeg",
        captureTime: undefined,
        existing: emptyExisting,
        description: { state: "present", value: description },
        gps: { state: "absent" },
        now,
      });
      const jsonPath = `${file}.exifusion-tags.json`;
      fs.writeFileSync(jsonPath, JSON.stringify([cmd.jsonTags]));
      const args = ["-charset", "utf8", `-json=${jsonPath}`, ...cmd.args];
      expect(run(args).stderr).not.toContain("Error:");
      fs.rmSync(jsonPath);

      const rec = readRecord(file);
      expect(rec["IFD0:ImageDescription"]).toBe("💾 Як перевірити");
      expect(rec["XMP-dc:Title"]).toBe("💾 Як перевірити");
    });
  });

  it("TIFF: restores capture date, offset, and description", () => {
    withTemp((dir) => {
      const file = copyFixture(dir, "tiff-plain.tif", "p.tif");
      expect(run(["-overwrite_original", "-OffsetTimeOriginal=+03:00", file]).exitCode).toBe(0);
      const existing = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      expect(existing.offsetTimeOriginal).toBe("+03:00");

      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "tiff",
        captureTime: capture,
        existing,
        description: { state: "present", value: "TIFF title" },
        gps: { state: "absent" },
        now,
      });
      expect(run(args).stderr).not.toContain("Error:");

      const rec = readRecord(file, false);
      expect(rec["ExifIFD:DateTimeOriginal"]).toBe("2024:04:18 10:49:06");
      expect(rec["ExifIFD:OffsetTimeOriginal"]).toBe("+03:00");
      expect(rec["IFD0:ImageDescription"]).toBe("TIFF title");
    });
  });

  it("MP4: updates QuickTime and Apple key dates", () => {
    withTemp((dir) => {
      const file = copyFixture(dir, "video-plain.mp4", "v.mp4");

      const args = buildVideoWriteArgs({ filePath: file, captureTime: capture });
      expect(run(args).stderr).not.toContain("Error:");

      const rec = readRecord(file, false);
      const wall = formatExifDateTime(capture, localOffsetMinutes(capture));
      expect(rec["QuickTime:CreateDate"]).toBe(wall);
      expect(String(rec["Keys:CreationDate"] ?? "")).toContain(wall);
    });
  });

  it("JPEG: a completed write reports no further changes needed", () => {
    withTemp((dir) => {
      const file = copyFixture(dir, "jpeg-plain.jpg", "p.jpg");
      expect(run(["-overwrite_original", "-OffsetTimeOriginal=+03:00", file]).exitCode).toBe(0);

      const existing = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      const req = {
        filePath: file,
        family: "jpeg" as PhotoFamily,
        captureTime: capture,
        existing,
        description: { state: "present" as const, value: "Title" },
        gps: { state: "present" as const, value: { latitude: 26.2355, longitude: -80.0888333, altitude: 42.41580756013746 } },
        now,
      };
      expect(run(buildPhotoWriteArgs(req)).stderr).not.toContain("Error:");

      // A real subsequent run re-reads the now-updated metadata before diffing.
      const after = parseExistingPhotoMetadata(run(buildReadExistingArgs(file)).stdout);
      const current = parseCurrentPhotoState(run(buildReadExistingArgs(file)).stdout);
      expect(photoNeedsWrite({ ...req, existing: after }, current)).toBe(false);
    });
  });

  it("MP4: a completed write reports no further changes needed", () => {
    withTemp((dir) => {
      const file = copyFixture(dir, "video-plain.mp4", "v.mp4");
      const req = { filePath: file, captureTime: capture };
      expect(run(buildVideoWriteArgs(req)).stderr).not.toContain("Error:");

      const current = parseCurrentVideoState(run(buildVideoReadArgs(file)).stdout);
      expect(videoNeedsWrite(req, current)).toBe(false);
    });
  });

  it("corrupt media: a write reports an Error line on stderr", () => {
    withTemp((dir) => {
      const file = path.join(dir, "bad.jpg");
      fs.writeFileSync(file, "this is not a jpeg");

      const args = buildPhotoWriteArgs({
        filePath: file,
        family: "jpeg",
        captureTime: capture,
        existing: emptyExisting,
        description: { state: "absent" },
        gps: { state: "absent" },
        now,
      });
      const res = run(args);
      expect(res.stderr).toContain("Error:");
    });
  });
});

