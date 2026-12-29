import { describe, expect, it } from "vitest";
import {
  buildPhotoWriteArgs,
  buildPhotoWriteCommand,
  buildReadExistingArgs,
  buildVideoWriteArgs,
  detectMediaFamily,
  formatExifDateTime,
  formatOffset,
  parseExistingPhotoMetadata,
  parseOffset,
  splitWriteArgs,
  type ExistingPhotoMetadata,
} from "./policy";

const capture = new Date(Date.UTC(2024, 3, 18, 7, 49, 6)); // 2024-04-18T07:49:06Z
const now = new Date(Date.UTC(2026, 11, 22, 12, 0, 0, 123));

const baseExisting: ExistingPhotoMetadata = {
  hasXmp: false,
  hasSubSecTimeOriginal: false,
  hasTimeZoneOffset: false,
  hasFullGpsTimestampPair: false,
  hasXPTitle: false,
};

describe("detectMediaFamily", () => {
  it("detects .webp and uppercase .WEBP as the webp photo family", () => {
    expect(detectMediaFamily("C:\\photos\\IMG_0001.webp")).toBe("webp");
    expect(detectMediaFamily("C:\\photos\\IMG_0001.WEBP")).toBe("webp");
  });

  it("rejects unsupported extensions", () => {
    expect(detectMediaFamily("C:\\photos\\IMG_0001.webm")).toBeNull();
    expect(detectMediaFamily("C:\\photos\\IMG_0001")).toBeNull();
  });
});

describe("offset helpers", () => {
  it("parses and formats signed offsets", () => {
    expect(parseOffset("+03:00")).toBe(180);
    expect(parseOffset("-05:30")).toBe(-330);
    expect(parseOffset("+0300")).toBe(180);
    expect(parseOffset("garbage")).toBeNull();
    expect(formatOffset(180)).toBe("+03:00");
    expect(formatOffset(-330)).toBe("-05:30");
  });

  it("formats an instant in a chosen offset", () => {
    expect(formatExifDateTime(capture, 180)).toBe("2024:04:18 10:49:06");
    expect(formatExifDateTime(capture, -330)).toBe("2024:04:18 02:19:06");
  });
});

describe("buildPhotoWriteArgs", () => {
  it("writes capture time, creation date, and the change marker", () => {
    const args = buildPhotoWriteArgs({
      filePath: "C:\\p.jpg",
      family: "jpeg",
      captureTime: capture,
      existing: { ...baseExisting, offsetTimeOriginal: "+03:00" },
      description: { state: "absent" },
      gps: { state: "absent" },
      now,
    });
    expect(args[0]).toBe("-overwrite_original");
    expect(args).toContain("-DateTimeOriginal=2024:04:18 10:49:06");
    expect(args).toContain("-OffsetTimeOriginal=+03:00");
    expect(args).toContain("-FileCreateDate=2024:04:18 10:49:06+03:00");
    expect(args.some((a) => a.startsWith("-FileModifyDate"))).toBe(false);
    expect(args).toContain("-EXIF:Software=Exifusion");
    expect(args[args.length - 1]).toBe("C:\\p.jpg");
  });

  it("writes subseconds only when they already exist", () => {
    const withSub = buildPhotoWriteArgs({
      filePath: "p.jpg",
      family: "jpeg",
      captureTime: capture,
      existing: { ...baseExisting, hasSubSecTimeOriginal: true, offsetTimeOriginal: "+03:00" },
      description: { state: "absent" },
      gps: { state: "absent" },
      now,
    });
    expect(withSub).toContain("-SubSecTimeOriginal=000");

    const withoutSub = buildPhotoWriteArgs({
      filePath: "p.jpg",
      family: "jpeg",
      captureTime: capture,
      existing: { ...baseExisting, offsetTimeOriginal: "+03:00" },
      description: { state: "absent" },
      gps: { state: "absent" },
      now,
    });
    expect(withoutSub).not.toContain("-SubSecTimeOriginal=000");
  });

  it("removes TimeZoneOffset and full GPS timestamp pairs", () => {
    const args = buildPhotoWriteArgs({
      filePath: "p.jpg",
      family: "jpeg",
      captureTime: capture,
      existing: {
        ...baseExisting,
        hasTimeZoneOffset: true,
        hasFullGpsTimestampPair: true,
        offsetTimeOriginal: "+03:00",
      },
      description: { state: "absent" },
      gps: { state: "absent" },
      now,
    });
    expect(args).toContain("-TimeZoneOffset=");
    expect(args).toContain("-GPSDateStamp=");
    expect(args).toContain("-GPSTimeStamp=");
  });

  it("updates XMP dates only when XMP already exists", () => {
    const withXmp = buildPhotoWriteArgs({
      filePath: "p.jpg",
      family: "jpeg",
      captureTime: capture,
      existing: { ...baseExisting, hasXmp: true, offsetTimeOriginal: "+03:00" },
      description: { state: "absent" },
      gps: { state: "absent" },
      now,
    });
    expect(withXmp).toContain("-XMP-exif:DateTimeOriginal=2024-04-18T10:49:06");
  });

  it("writes title/description tags for a non-empty description", () => {
    const args = buildPhotoWriteArgs({
      filePath: "p.png",
      family: "png",
      captureTime: undefined,
      existing: { ...baseExisting, hasXPTitle: true },
      description: { state: "present", value: "Hello" },
      gps: { state: "absent" },
      now,
    });
    expect(args).toContain("-XMP-dc:Title=Hello");
    expect(args).toContain("-XMP-dc:Description=Hello");
    expect(args).toContain("-EXIF:ImageDescription=Hello");
    expect(args).toContain("-EXIF:XPTitle=Hello");
    expect(args).toContain("-PNG:Title=Hello");
  });

  it("writes a long description as a Comment, not a Caption", () => {
    const long = "x".repeat(101);
    const args = buildPhotoWriteArgs({
      filePath: "p.jpg",
      family: "jpeg",
      captureTime: undefined,
      existing: baseExisting,
      description: { state: "present", value: long },
      gps: { state: "absent" },
      now,
    });
    expect(args).toContain(`-XMP-acdsee:notes=${long}`);
    expect(args).toContain(`-EXIF:XPComment=${long}`);
    expect(args).not.toContain(`-XMP-dc:Title=${long}`);
    expect(args).not.toContain(`-EXIF:ImageDescription=${long}`);
  });

  it("writes a long PNG description to PNG Description", () => {
    const long = "y".repeat(150);
    const args = buildPhotoWriteArgs({
      filePath: "p.png",
      family: "png",
      captureTime: undefined,
      existing: baseExisting,
      description: { state: "present", value: long },
      gps: { state: "absent" },
      now,
    });
    expect(args).toContain(`-PNG:Description=${long}`);
    expect(args).not.toContain(`-PNG:Title=${long}`);
  });

  it("does not clear existing metadata for an empty description", () => {
    const args = buildPhotoWriteArgs({
      filePath: "p.jpg",
      family: "jpeg",
      captureTime: undefined,
      existing: baseExisting,
      description: { state: "empty" },
      gps: { state: "absent" },
      now,
    });
    expect(args.filter((a) => a.includes("Title") || a.includes("Description"))).toEqual([]);
  });

  it("writes GPS with a below-sea-level reference and clears XMP GPS", () => {
    const args = buildPhotoWriteArgs({
      filePath: "p.jpg",
      family: "jpeg",
      captureTime: undefined,
      existing: baseExisting,
      description: { state: "absent" },
      gps: { state: "present", value: { latitude: -33.7, longitude: 118.1, altitude: -9.786 } },
      now,
    });
    expect(args).toContain("-GPSLatitude=33.7");
    expect(args).toContain("-GPSLatitudeRef=S");
    expect(args).toContain("-GPSLongitudeRef=E");
    expect(args).toContain("-GPSAltitude=9.786");
    expect(args).toContain("-GPSAltitudeRef#=1");
    expect(args).toContain("-XMP:GPSLatitude=");
  });

  it("writes Facebook GPS lat/lon without touching altitude fields", () => {
    const args = buildPhotoWriteArgs({
      filePath: "p.jpg",
      family: "jpeg",
      captureTime: undefined,
      existing: baseExisting,
      description: { state: "absent" },
      gps: { state: "present", value: { latitude: 12.345678, longitude: -98.765432 } },
      now,
    });
    expect(args).toContain("-GPSLatitude=12.345678");
    expect(args).toContain("-GPSLatitudeRef=N");
    expect(args).toContain("-GPSLongitude=98.765432");
    expect(args).toContain("-GPSLongitudeRef=W");
    expect(args).toContain("-XMP:GPSLatitude=");
    expect(args).toContain("-XMP:GPSLongitude=");
    expect(args.some((a) => a.startsWith("-GPSAltitude"))).toBe(false);
    expect(args.some((a) => a.startsWith("-XMP:GPSAltitude"))).toBe(false);
  });

  it("writes WebP with the common date/title/GPS args", () => {
    const args = buildPhotoWriteArgs({
      filePath: "C:\\p.webp",
      family: "webp",
      captureTime: capture,
      existing: { ...baseExisting, offsetTimeOriginal: "+03:00" },
      description: { state: "present", value: "WebP title" },
      gps: { state: "present", value: { latitude: 1.3020083, longitude: 103.8840333, altitude: 5.2 } },
      now,
    });
    expect(args[0]).toBe("-overwrite_original");
    expect(args).toContain("-DateTimeOriginal=2024:04:18 10:49:06");
    expect(args).toContain("-OffsetTimeOriginal=+03:00");
    expect(args).toContain("-FileCreateDate=2024:04:18 10:49:06+03:00");
    expect(args).toContain("-XMP-dc:Title=WebP title");
    expect(args).toContain("-XMP-dc:Description=WebP title");
    expect(args).toContain("-EXIF:ImageDescription=WebP title");
    expect(args).toContain("-GPSLatitude=1.3020083");
    expect(args).toContain("-GPSLatitudeRef=N");
    expect(args).toContain("-GPSLongitude=103.8840333");
    expect(args).toContain("-GPSLongitudeRef=E");
    expect(args).toContain("-GPSAltitude=5.2");
    expect(args).toContain("-EXIF:Software=Exifusion");
    expect(args[args.length - 1]).toBe("C:\\p.webp");
  });

  it("never writes PNG-specific tags for WebP", () => {
    const args = buildPhotoWriteArgs({
      filePath: "p.webp",
      family: "webp",
      captureTime: undefined,
      existing: baseExisting,
      description: { state: "present", value: "Hello" },
      gps: { state: "absent" },
      now,
    });
    expect(args.some((a) => a.startsWith("-PNG:"))).toBe(false);
    expect(args).not.toContain("-PNG:Title=Hello");
    expect(args).not.toContain("-PNG:Description=Hello");

    const longArgs = buildPhotoWriteArgs({
      filePath: "p.webp",
      family: "webp",
      captureTime: undefined,
      existing: baseExisting,
      description: { state: "present", value: "x".repeat(101) },
      gps: { state: "absent" },
      now,
    });
    expect(longArgs.some((a) => a.startsWith("-PNG:"))).toBe(false);
    expect(longArgs).toContain(`-EXIF:XPComment=${"x".repeat(101)}`);
    expect(longArgs).toContain(`-XMP-acdsee:notes=${"x".repeat(101)}`);
  });
});

describe("buildVideoWriteArgs", () => {
  it("updates QuickTime, Apple key, and creation date", () => {
    const args = buildVideoWriteArgs({ filePath: "v.mp4", captureTime: capture });
    expect(args).toContain("-QuickTime:CreateDate=2024:04:18 10:49:06");
    expect(args).toContain("-Keys:CreationDate=2024:04:18 10:49:06");
    expect(args).toContain("-FileCreateDate=2024:04:18 10:49:06+03:00");
    expect(args.some((a) => a.startsWith("-FileModifyDate"))).toBe(false);
  });
});

describe("parseExistingPhotoMetadata", () => {
  it("reads flags and the existing offset from ExifTool JSON", () => {
    const stdout = JSON.stringify([
      {
        "EXIF:OffsetTimeOriginal": "+03:00",
        "EXIF:SubSecTimeOriginal": "123",
        "EXIF:TimeZoneOffset": "+03:00",
        "EXIF:GPSDateStamp": "2024:04:18",
        "EXIF:GPSTimeStamp": "07:49:06",
        "EXIF:XPTitle": "T",
        "XMP:Title": "T",
        "XMP:Description": "D",
      },
    ]);
    const meta = parseExistingPhotoMetadata(stdout);
    expect(meta.hasXmp).toBe(true);
    expect(meta.hasSubSecTimeOriginal).toBe(true);
    expect(meta.hasTimeZoneOffset).toBe(true);
    expect(meta.hasFullGpsTimestampPair).toBe(true);
    expect(meta.hasXPTitle).toBe(true);
    expect(meta.offsetTimeOriginal).toBe("+03:00");
  });

  it("treats a partial GPS timestamp pair as not removable", () => {
    const stdout = JSON.stringify([{ "EXIF:GPSDateStamp": "2024:04:18" }]);
    expect(parseExistingPhotoMetadata(stdout).hasFullGpsTimestampPair).toBe(false);
  });

  it("returns an empty snapshot for invalid JSON", () => {
    expect(parseExistingPhotoMetadata("not json").hasXmp).toBe(false);
  });
});

describe("buildPhotoWriteCommand / splitWriteArgs", () => {
  it("keeps ASCII values and empty deletions on the command line", () => {
    const cmd = splitWriteArgs([
      "-overwrite_original",
      "-DateTimeOriginal=2024:04:18 10:49:06",
      "-SubSecTimeOriginal=",
      "-GPSLatitude=1.3020083",
      "C:\\p.jpg",
    ]);
    expect(cmd.jsonTags).toEqual({});
    expect(cmd.args).toEqual([
      "-overwrite_original",
      "-DateTimeOriginal=2024:04:18 10:49:06",
      "-SubSecTimeOriginal=",
      "-GPSLatitude=1.3020083",
      "C:\\p.jpg",
    ]);
  });

  it("moves non-ASCII values to jsonTags under their Group:Tag key", () => {
    const cmd = splitWriteArgs([
      "-XMP-dc:Title=💾 Як перевірити",
      "-EXIF:ImageDescription=Зимние",
    ]);
    expect(cmd.args).toEqual([]);
    expect(cmd.jsonTags).toEqual({
      "XMP-dc:Title": "💾 Як перевірити",
      "EXIF:ImageDescription": "Зимние",
    });
  });

  it("moves values containing newlines to jsonTags", () => {
    const cmd = splitWriteArgs(["-XMP-acdsee:notes=line1\nline2"]);
    expect(cmd.args).toEqual([]);
    expect(cmd.jsonTags).toEqual({ "XMP-acdsee:notes": "line1\nline2" });
  });

  it("builds a photo write command from a request", () => {
    const cmd = buildPhotoWriteCommand({
      filePath: "p.jpg",
      family: "jpeg",
      captureTime: capture,
      existing: { ...baseExisting, offsetTimeOriginal: "+03:00" },
      description: { state: "present", value: "Зимние" },
      gps: { state: "absent" },
      now,
    });
    expect(cmd.jsonTags["XMP-dc:Title"]).toBe("Зимние");
    expect(cmd.jsonTags["EXIF:ImageDescription"]).toBe("Зимние");
    expect(cmd.args[0]).toBe("-overwrite_original");
    expect(cmd.args[cmd.args.length - 1]).toBe("p.jpg");
  });
});

describe("buildReadExistingArgs", () => {
  it("reads the tags the policy depends on", () => {
    const args = buildReadExistingArgs("p.jpg");
    expect(args).toContain("-json");
    expect(args).toContain("-XMP:all");
    expect(args).toContain("-File:FileType");
    expect(args).toContain("-File:FileTypeExtension");
    expect(args[args.length - 1]).toBe("p.jpg");
  });
});
