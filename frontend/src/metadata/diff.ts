/**
 * metadata/diff — no-op detection for the metadata policy.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * A rewrite is triggered only by the primary fields Tonfotos reads, not by
 * every tag the policy would touch. Filesystem dates and ride-along cleanups
 * (subseconds, legacy TimeZoneOffset, GPS timestamp pairs, XMP date sync) are
 * applied only when a primary field already forces a write; they never force
 * one on their own.
 */

import type { GpsData } from "../model/types";
import {
  formatExifDateTime,
  isComment,
  localOffsetMinutes,
  resolveOffsetMinutes,
  type PhotoWriteRequest,
  type VideoWriteRequest,
} from "./policy";

const GPS_EPSILON = 1e-6;

/** Current embedded values relevant to the photo policy. */
export interface CurrentPhotoState {
  dateTimeOriginal?: string;
  offsetTimeOriginal?: string;
  gps?: GpsData;
  hasXmpGps: boolean;
  imageDescription?: string;
  xmpTitle?: string;
  xmpDescription?: string;
  xpTitle?: string;
  pngTitle?: string;
  xpComment?: string;
  xmpAcdseeNotes?: string;
  pngDescription?: string;
}

/** Current embedded values relevant to the video policy. */
export interface CurrentVideoState {
  quickTimeCreateDate?: string;
  keysCreationDate?: string;
}

/** ExifTool read command for the current video state. */
export function buildVideoReadArgs(path: string): string[] {
  return ["-json", "-G1", "-s", "-QuickTime:CreateDate", "-Keys:CreationDate", path];
}

/** Parses the JSON produced by the photo read command into comparable state. */
export function parseCurrentPhotoState(stdout: string): CurrentPhotoState {
  const state: CurrentPhotoState = { hasXmpGps: false };
  const rec = firstRecord(stdout);
  if (!rec) {
    return state;
  }

  state.dateTimeOriginal = str(get(rec, "ExifIFD", "DateTimeOriginal"));
  state.offsetTimeOriginal = str(get(rec, "ExifIFD", "OffsetTimeOriginal"));

  const latitudeRaw = num(get(rec, "GPS", "GPSLatitude"));
  const longitudeRaw = num(get(rec, "GPS", "GPSLongitude"));
  if (latitudeRaw !== undefined && longitudeRaw !== undefined) {
    // EXIF stores latitude/longitude as positive values plus N/S, E/W refs.
    state.gps = {
      latitude: str(get(rec, "GPS", "GPSLatitudeRef")) === "S" ? -latitudeRaw : latitudeRaw,
      longitude: str(get(rec, "GPS", "GPSLongitudeRef")) === "W" ? -longitudeRaw : longitudeRaw,
    };
    // Composite:GPSAltitude already carries the sign; absent when not set.
    const altitude = num(get(rec, "Composite", "GPSAltitude"));
    if (altitude !== undefined) {
      state.gps.altitude = altitude;
    }
  }

  state.hasXmpGps = Object.keys(rec).some((key) => key.startsWith("XMP") && key.includes("GPS"));

  state.imageDescription = str(get(rec, "IFD0", "ImageDescription"));
  state.xmpTitle = str(get(rec, "XMP-dc", "Title"));
  state.xmpDescription = str(get(rec, "XMP-dc", "Description"));
  state.xpTitle = str(get(rec, "IFD0", "XPTitle"));
  state.pngTitle = str(get(rec, "PNG", "Title"));
  state.xpComment = str(get(rec, "IFD0", "XPComment"));
  state.xmpAcdseeNotes = str(get(rec, "XMP-acdsee", "Notes"));
  state.pngDescription = str(get(rec, "PNG", "Description"));
  return state;
}

/** Parses the JSON produced by the video read command into comparable state. */
export function parseCurrentVideoState(stdout: string): CurrentVideoState {
  const rec = firstRecord(stdout);
  if (!rec) {
    return {};
  }
  return {
    quickTimeCreateDate: str(get(rec, "QuickTime", "CreateDate")),
    keysCreationDate: str(get(rec, "Keys", "CreationDate")),
  };
}

/**
 * Returns the semantic photo fields a write would change: "date", "location",
 * and "title". Service tags (Software, ModifyDate, file dates) are never
 * reported. The result drives both the no-op skip and the report message.
 */
export function photoChangedFields(req: PhotoWriteRequest, current: CurrentPhotoState): string[] {
  const changed: string[] = [];

  if (req.captureTime) {
    const offset = resolveOffsetMinutes(req.captureTime, req.existing);
    if (
      current.dateTimeOriginal !== formatExifDateTime(req.captureTime, offset) ||
      current.offsetTimeOriginal !== formatOffset(offset)
    ) {
      changed.push("date");
    }
  }

  if (req.gps.state === "present") {
    const wanted = req.gps.value;
    // Altitude is compared only when the desired value defines one: Facebook
    // supplies no altitude, so an existing altitude must not force a rewrite.
    const altitudeMatches =
      wanted.altitude === undefined ||
      (current.gps?.altitude !== undefined && close(current.gps.altitude, wanted.altitude));
    if (
      !current.gps ||
      !close(current.gps.latitude, wanted.latitude) ||
      !close(current.gps.longitude, wanted.longitude) ||
      !altitudeMatches ||
      current.hasXmpGps
    ) {
      changed.push("location");
    }
  }

  if (req.description.state === "present") {
    const wanted = req.description.value;
    if (isComment(wanted)) {
      if (
        current.xpComment !== wanted ||
        current.xmpAcdseeNotes !== wanted ||
        (req.family === "png" && current.pngDescription !== wanted)
      ) {
        changed.push("comment");
      }
    } else if (
      current.imageDescription !== wanted ||
      current.xmpTitle !== wanted ||
      current.xmpDescription !== wanted ||
      (req.existing.hasXPTitle && current.xpTitle !== wanted) ||
      (req.family === "png" && current.pngTitle !== wanted)
    ) {
      changed.push("title");
    }
  }

  return changed;
}

/** True when the primary photo fields Tonfotos reads would change. */
export function photoNeedsWrite(req: PhotoWriteRequest, current: CurrentPhotoState): boolean {
  return photoChangedFields(req, current).length > 0;
}

/** Returns "date" when a video write would change the dates Tonfotos reads. */
export function videoChangedFields(req: VideoWriteRequest, current: CurrentVideoState): string[] {
  const wall = formatExifDateTime(req.captureTime, localOffsetMinutes(req.captureTime));
  // Tonfotos prioritizes the Apple key when reading; the QuickTime container
  // date is only a fallback.
  const alreadyCorrect =
    (current.keysCreationDate !== undefined && current.keysCreationDate.includes(wall)) ||
    (current.quickTimeCreateDate !== undefined && current.quickTimeCreateDate === wall);
  return alreadyCorrect ? [] : ["date"];
}

/** True when the video dates Tonfotos reads would change. */
export function videoNeedsWrite(req: VideoWriteRequest, current: CurrentVideoState): boolean {
  return videoChangedFields(req, current).length > 0;
}

function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= GPS_EPSILON;
}

function formatOffset(minutes: number): string {
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

function firstRecord(stdout: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(stdout);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return (arr[0] as Record<string, unknown> | undefined) ?? undefined;
  } catch {
    return undefined;
  }
}

function get(rec: Record<string, unknown>, group: string, tag: string): unknown {
  const key = `${group}:${tag}`;
  const value = rec[key];
  return value === null || value === undefined || value === "" ? undefined : value;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
