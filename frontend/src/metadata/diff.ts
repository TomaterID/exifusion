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
  const altitude = num(get(rec, "Composite", "GPSAltitude")); // signed
  if (latitudeRaw !== undefined && longitudeRaw !== undefined && altitude !== undefined) {
    // EXIF stores latitude/longitude as positive values plus N/S, E/W refs;
    // Composite:GPSAltitude already carries the sign.
    state.gps = {
      latitude: str(get(rec, "GPS", "GPSLatitudeRef")) === "S" ? -latitudeRaw : latitudeRaw,
      longitude: str(get(rec, "GPS", "GPSLongitudeRef")) === "W" ? -longitudeRaw : longitudeRaw,
      altitude,
    };
  }

  state.hasXmpGps = Object.keys(rec).some((key) => key.startsWith("XMP") && key.includes("GPS"));

  state.imageDescription = str(get(rec, "IFD0", "ImageDescription"));
  state.xmpTitle = str(get(rec, "XMP-dc", "Title"));
  state.xmpDescription = str(get(rec, "XMP-dc", "Description"));
  state.xpTitle = str(get(rec, "IFD0", "XPTitle"));
  state.pngTitle = str(get(rec, "PNG", "Title"));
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

/** True when the primary photo fields Tonfotos reads would change. */
export function photoNeedsWrite(req: PhotoWriteRequest, current: CurrentPhotoState): boolean {
  if (req.captureTime) {
    const offset = resolveOffsetMinutes(req.captureTime, req.existing);
    if (current.dateTimeOriginal !== formatExifDateTime(req.captureTime, offset)) return true;
    if (current.offsetTimeOriginal !== formatOffset(offset)) return true;
  }

  if (req.gps.state === "present") {
    const wanted = req.gps.value;
    if (!current.gps) return true;
    if (!close(current.gps.latitude, wanted.latitude)) return true;
    if (!close(current.gps.longitude, wanted.longitude)) return true;
    if (!close(current.gps.altitude, wanted.altitude)) return true;
    if (current.hasXmpGps) return true;
  }

  if (req.description.state === "present") {
    const wanted = req.description.value;
    if (current.imageDescription !== wanted) return true;
    if (current.xmpTitle !== wanted) return true;
    if (current.xmpDescription !== wanted) return true;
    if (req.existing.hasXPTitle && current.xpTitle !== wanted) return true;
    if (req.family === "png" && current.pngTitle !== wanted) return true;
  }

  return false;
}

/** True when the video dates Tonfotos reads would change. */
export function videoNeedsWrite(req: VideoWriteRequest, current: CurrentVideoState): boolean {
  const wall = formatExifDateTime(req.captureTime, localOffsetMinutes(req.captureTime));
  // Tonfotos prioritizes the Apple key when reading; the QuickTime container
  // date is only a fallback.
  if (current.keysCreationDate !== undefined && current.keysCreationDate.includes(wall)) return false;
  if (current.quickTimeCreateDate !== undefined && current.quickTimeCreateDate === wall) return false;
  return true;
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
