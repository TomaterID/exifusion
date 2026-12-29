/**
 * metadata/policy — shared metadata policy and ExifTool command builders.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * Converts provider-neutral values into exact ExifTool argument arrays.
 * Tonfotos field behavior is the compatibility source of truth; the accepted
 * rules are documented in docs/architecture.md. This module must not import
 * DOM or native bindings.
 */

import type { Field, GpsData } from "../model/types";

export type PhotoFamily = "jpeg" | "png" | "heic" | "tiff" | "webp";
export type MediaFamily = PhotoFamily | "quicktime";

/** Extension-derived media family, or null when unsupported. */
export function detectMediaFamily(path: string): MediaFamily | null {
  const dot = path.lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot + 1).toLowerCase() : "";
  switch (ext) {
    case "jpg":
    case "jpeg":
      return "jpeg";
    case "png":
      return "png";
    case "heic":
    case "heif":
    case "avif":
      // Facebook exports sometimes label JPEG bytes with an .avif extension.
      // The photo args are identical for every non-PNG family, and ExifTool
      // detects the real format by content, so "heic" is safe for both.
      return "heic";
    case "tif":
    case "tiff":
      return "tiff";
    case "webp":
      return "webp";
    case "mp4":
    case "mov":
    case "m4v":
      return "quicktime";
    default:
      return null;
  }
}

/** Snapshot of existing metadata needed to apply the photo policy. */
export interface ExistingPhotoMetadata {
  hasXmp: boolean;
  hasSubSecTimeOriginal: boolean;
  hasTimeZoneOffset: boolean;
  hasFullGpsTimestampPair: boolean;
  hasXPTitle: boolean;
  /** Raw OffsetTimeOriginal value when present. */
  offsetTimeOriginal?: string;
}

export interface PhotoWriteRequest {
  filePath: string;
  family: PhotoFamily;
  /** UTC instant of capture; absent means "do not touch dates". */
  captureTime?: Date;
  existing: ExistingPhotoMetadata;
  description: Field<string>;
  gps: Field<GpsData>;
  /** Processing instant used for the change marker. */
  now: Date;
}

export interface VideoWriteRequest {
  filePath: string;
  captureTime: Date;
}

/** Descriptions longer than this are stored as a Comment, not a Caption. */
export const COMMENT_THRESHOLD = 100;

/** True when a description is long enough to be stored as a Comment. */
export function isComment(description: string): boolean {
  return description.length > COMMENT_THRESHOLD;
}

/** ExifTool read command for existing photo metadata. */
export function buildReadExistingArgs(path: string): string[] {
  return [
    "-json",
    "-G1",
    "-s",
    "-a",
    "-n",
    "-EXIF:DateTimeOriginal",
    "-EXIF:OffsetTimeOriginal",
    "-EXIF:SubSecTimeOriginal",
    "-EXIF:TimeZoneOffset",
    "-EXIF:GPSDateStamp",
    "-EXIF:GPSTimeStamp",
    "-EXIF:GPSLatitude",
    "-EXIF:GPSLatitudeRef",
    "-EXIF:GPSLongitude",
    "-EXIF:GPSLongitudeRef",
    "-EXIF:ImageDescription",
    "-EXIF:XPTitle",
    "-EXIF:XPComment",
    "-PNG:Title",
    "-PNG:Description",
    "-Composite:GPSAltitude",
    "-XMP:all",
    "-File:FileType",
    "-File:FileTypeExtension",
    path,
  ];
}

/**
 * Parses the JSON record produced by buildReadExistingArgs. The record uses
 * group-prefixed keys such as "EXIF:OffsetTimeOriginal" or "XMP:Title".
 */
export function parseExistingPhotoMetadata(
  stdout: string,
): ExistingPhotoMetadata {
  const meta: ExistingPhotoMetadata = {
    hasXmp: false,
    hasSubSecTimeOriginal: false,
    hasTimeZoneOffset: false,
    hasFullGpsTimestampPair: false,
    hasXPTitle: false,
  };

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return meta;
  }
  const records = Array.isArray(parsed) ? parsed : [parsed];
  const record = (records[0] as Record<string, unknown> | undefined) ?? {};

  for (const key of Object.keys(record)) {
    const group = keyGroup(key);
    const tag = keyTag(key);
    const value = record[key];
    const has = value !== null && value !== undefined && value !== "";

    if (group.toUpperCase().startsWith("XMP")) {
      meta.hasXmp = true;
    }
    if (!has) {
      continue;
    }
    switch (tag) {
      case "SubSecTimeOriginal":
        meta.hasSubSecTimeOriginal = true;
        break;
      case "TimeZoneOffset":
        meta.hasTimeZoneOffset = true;
        break;
      case "OffsetTimeOriginal":
        meta.offsetTimeOriginal = String(value);
        break;
      case "XPTitle":
        meta.hasXPTitle = true;
        break;
      case "GPSDateStamp":
        meta.hasFullGpsTimestampPair = hasTag(record, "GPSTimeStamp");
        break;
    }
  }
  return meta;
}

/** Builds the exact ExifTool write arguments for one photo. */
export function buildPhotoWriteArgs(req: PhotoWriteRequest): string[] {
  const args: string[] = ["-overwrite_original"];
  let embeddedChange = false;

  if (req.captureTime) {
    const offset = resolveOffsetMinutes(req.captureTime, req.existing);
    const wall = formatExifDateTime(req.captureTime, offset);
    const offsetStr = formatOffset(offset);

    args.push(`-DateTimeOriginal=${wall}`, `-OffsetTimeOriginal=${offsetStr}`);
    embeddedChange = true;

    if (req.existing.hasSubSecTimeOriginal) {
      args.push("-SubSecTimeOriginal=000");
    }
    if (req.existing.hasTimeZoneOffset) {
      args.push("-TimeZoneOffset=");
    }
    if (req.existing.hasFullGpsTimestampPair) {
      args.push("-GPSDateStamp=", "-GPSTimeStamp=");
    }
    if (req.existing.hasXmp) {
      args.push(`-XMP-exif:DateTimeOriginal=${formatIsoDateTime(req.captureTime, offset)}`);
    }

    const fileDate = `${wall}${offsetStr}`;
    // Creation date mirrors the capture date; modification date is left to
    // ExifTool's default so it reflects the actual rewrite time.
    args.push(`-FileCreateDate=${fileDate}`);
  }

  if (req.gps.state === "present") {
    pushGpsArgs(args, req.gps.value);
    embeddedChange = true;
  }

  if (req.description.state === "present") {
    if (isComment(req.description.value)) {
      pushCommentArgs(args, req.family, req.description.value);
    } else {
      pushTitleArgs(args, req.family, req.existing.hasXPTitle, req.description.value);
    }
    embeddedChange = true;
  }

  if (embeddedChange) {
    const nowOffset = localOffsetMinutes(req.now);
    args.push(
      `-EXIF:Software=Exifusion`,
      `-EXIF:ModifyDate=${formatExifDateTime(req.now, nowOffset)}`,
      `-EXIF:OffsetTime=${formatOffset(nowOffset)}`,
      `-EXIF:SubSecTime=${String(req.now.getMilliseconds()).padStart(3, "0")}`,
    );
  }

  args.push(req.filePath);
  return args;
}

/**
 * A photo write split into command-line arguments and JSON tags. Tag values
 * that contain non-ASCII characters or newlines must not go through the
 * Windows command line (the ExifTool launcher may decode argv in the system
 * code page), so they are sent to ExifTool through a UTF-8 JSON file instead.
 */
export interface PhotoWriteCommand {
  /** ASCII-safe arguments: options, empty-value deletions, numbers, file path. */
  args: string[];
  /** Tag values (group-prefixed keys like "XMP-dc:Title") sent via JSON import. */
  jsonTags: Record<string, string>;
}

/** Builds the photo write command from a write request. */
export function buildPhotoWriteCommand(req: PhotoWriteRequest): PhotoWriteCommand {
  return splitWriteArgs(buildPhotoWriteArgs(req));
}

/**
 * Splits a generated argument array into command-line args and JSON tags.
 * `-Tag=value` pairs with an empty or pure-ASCII value stay in args; anything
 * else (non-ASCII or newlines) moves to jsonTags under its `Group:Tag` key.
 */
export function splitWriteArgs(args: string[]): PhotoWriteCommand {
  const cmd: PhotoWriteCommand = { args: [], jsonTags: {} };
  for (const arg of args) {
    if (!arg.startsWith("-")) {
      cmd.args.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    if (eq <= 1) {
      cmd.args.push(arg);
      continue;
    }
    const tag = arg.slice(1, eq);
    const value = arg.slice(eq + 1);
    if (value === "" || isAsciiClean(value)) {
      cmd.args.push(arg);
    } else {
      cmd.jsonTags[tag] = value;
    }
  }
  return cmd;
}

function isAsciiClean(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0x80 || c === 0x0a || c === 0x0d) {
      return false;
    }
  }
  return true;
}

/** Builds the exact ExifTool write arguments for one video. */
export function buildVideoWriteArgs(req: VideoWriteRequest): string[] {
  const offset = localOffsetMinutes(req.captureTime);
  const wall = formatExifDateTime(req.captureTime, offset);
  const fileDate = `${wall}${formatOffset(offset)}`;

  return [
    "-overwrite_original",
    `-QuickTime:CreateDate=${wall}`,
    `-QuickTime:ModifyDate=${wall}`,
    `-QuickTime:TrackCreateDate=${wall}`,
    `-QuickTime:TrackModifyDate=${wall}`,
    `-QuickTime:MediaCreateDate=${wall}`,
    `-QuickTime:MediaModifyDate=${wall}`,
    `-Keys:CreationDate=${wall}`,
    `-FileCreateDate=${fileDate}`,
    req.filePath,
  ];
}

function pushGpsArgs(args: string[], gps: GpsData): void {
  args.push(
    `-GPSLatitude=${Math.abs(gps.latitude)}`,
    `-GPSLatitudeRef=${gps.latitude >= 0 ? "N" : "S"}`,
    `-GPSLongitude=${Math.abs(gps.longitude)}`,
    `-GPSLongitudeRef=${gps.longitude >= 0 ? "E" : "W"}`,
    // Conflicting XMP GPS latitude/longitude must go, matching Tonfotos
    // (also for PNG).
    "-XMP:GPSLatitude=",
    "-XMP:GPSLongitude=",
  );
  if (gps.altitude !== undefined) {
    args.push(
      `-GPSAltitude=${Math.abs(gps.altitude)}`,
      `-GPSAltitudeRef#=${gps.altitude >= 0 ? "0" : "1"}`,
      // Conflicting XMP GPS altitude must go, matching Tonfotos.
      "-XMP:GPSAltitude=",
      "-XMP:GPSAltitudeRef=",
    );
  }
}

function pushTitleArgs(
  args: string[],
  family: PhotoFamily,
  hasXPTitle: boolean,
  description: string,
): void {
  args.push(
    `-XMP-dc:Title=${description}`,
    `-XMP-dc:Description=${description}`,
    `-EXIF:ImageDescription=${description}`,
  );
  if (hasXPTitle) {
    args.push(`-EXIF:XPTitle=${description}`);
  }
  if (family === "png") {
    args.push(`-PNG:Title=${description}`);
  }
}

function pushCommentArgs(args: string[], family: PhotoFamily, description: string): void {
  args.push(
    `-XMP-acdsee:notes=${description}`,
    `-EXIF:XPComment=${description}`,
  );
  if (family === "png") {
    args.push(`-PNG:Description=${description}`);
  }
}

/** The offset to use for a capture date: existing reliable offset or local. */
export function resolveOffsetMinutes(
  captureTime: Date,
  existing: ExistingPhotoMetadata,
): number {
  if (existing.offsetTimeOriginal !== undefined) {
    const parsed = parseOffset(existing.offsetTimeOriginal);
    if (parsed !== null) {
      return parsed;
    }
  }
  return localOffsetMinutes(captureTime);
}

/** Local UTC offset in minutes (positive east of Greenwich) for an instant. */
export function localOffsetMinutes(instant: Date): number {
  return -instant.getTimezoneOffset();
}

/** Parses "+03:00" / "+0300" / "-05:30" into minutes, or null. */
export function parseOffset(value: string): number | null {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(value.trim());
  if (!m) {
    return null;
  }
  const sign = m[1] === "-" ? -1 : 1;
  const hours = Number(m[2]);
  const minutes = Number(m[3]);
  if (hours > 23 || minutes > 59) {
    return null;
  }
  return sign * (hours * 60 + minutes);
}

/** Formats an instant in a given offset as "YYYY:MM:DD HH:MM:SS". */
export function formatExifDateTime(instant: Date, offsetMinutes: number): string {
  const shifted = new Date(instant.getTime() + offsetMinutes * 60_000);
  return (
    `${shifted.getUTCFullYear()}:` +
    `${pad(shifted.getUTCMonth() + 1)}:${pad(shifted.getUTCDate())} ` +
    `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`
  );
}

/** Formats an instant in a given offset as an ISO local date-time (no zone). */
export function formatIsoDateTime(instant: Date, offsetMinutes: number): string {
  const shifted = new Date(instant.getTime() + offsetMinutes * 60_000);
  return (
    `${shifted.getUTCFullYear()}-` +
    `${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T` +
    `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`
  );
}

/** Formats minutes as a signed offset string like "+03:00". */
export function formatOffset(minutes: number): string {
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

function keyGroup(key: string): string {
  const i = key.indexOf(":");
  return i >= 0 ? key.slice(0, i) : "";
}

function keyTag(key: string): string {
  const i = key.indexOf(":");
  return i >= 0 ? key.slice(i + 1) : key;
}

function hasTag(record: Record<string, unknown>, tag: string): boolean {
  for (const key of Object.keys(record)) {
    if (keyTag(key) === tag && record[key] !== null && record[key] !== undefined && record[key] !== "") {
      return true;
    }
  }
  return false;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}
