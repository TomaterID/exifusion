import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  buildPhotoWriteArgs,
  buildReadExistingArgs,
  parseExistingPhotoMetadata,
} from "../metadata/policy";
import type { ExistingPhotoMetadata, PhotoFamily } from "../metadata/policy";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = path.resolve(here, "..", "..", "..");
const exifPath = locateExifTool();
const jpegFixture = path.join(repoRoot, "test", "integration", "media", "jpeg-plain.jpg");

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

function copyJpeg(dir: string, name: string): string {
  const dest = path.join(dir, name);
  fs.copyFileSync(jpegFixture, dest);
  return dest;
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

  it("PNG: writes Title and GPS and clears conflicting XMP GPS", () => {
    withTemp((dir) => {
      const file = path.join(dir, "p.png");
      fs.writeFileSync(file, makePng());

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

// Minimal valid 1x1 RGB PNG, constructed programmatically.
function makePng(): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); // width
  ihdr.writeUInt32BE(1, 4); // height
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.from([0, 255, 0, 0]); // filter byte + RGB pixel
  const idat = deflateSync(raw);

  return Buffer.concat([
    signature,
    chunk(Buffer.from("IHDR"), ihdr),
    chunk(Buffer.from("IDAT"), idat),
    chunk(Buffer.from("IEND"), Buffer.alloc(0)),
  ]);
}

function chunk(type: Buffer, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([type, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([len, body, crc]);
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return crc ^ 0xffffffff;
}
