/**
 * providers/google — Google Takeout adapter.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * Owns structural detection, current sidecar matching, JSON parsing, and
 * normalization. Only the export variant represented by the repository
 * fixtures is supported; historical formats are intentionally not handled.
 */

import type { Field, GpsData, NormalizedMetadata } from "../model/types";

export const GOOGLE_SIDECAR_SUFFIX = ".supplemental-metadata.json";

/** Structural detection: a "Takeout" directory containing "Google Photos". */
export function isGoogleExport(paths: string[]): boolean {
  return paths.some((p) => {
    const parts = p.split(/[\\/]/);
    const takeout = parts.findIndex((x) => x.toLowerCase() === "takeout");
    return takeout >= 0 && parts.slice(takeout).some((x) => x.toLowerCase() === "google photos");
  });
}

/** Matches current Google sidecars to their media files by filename. */
export function matchGoogleSidecars(
  files: { path: string }[],
): Map<string, string> {
  const pathSet = new Set(files.map((f) => f.path));
  const matches = new Map<string, string>();
  for (const f of files) {
    if (!f.path.toLowerCase().endsWith(GOOGLE_SIDECAR_SUFFIX)) {
      continue;
    }
    const mediaPath = f.path.slice(0, f.path.length - GOOGLE_SIDECAR_SUFFIX.length);
    if (pathSet.has(mediaPath)) {
      matches.set(mediaPath, f.path);
    }
  }
  return matches;
}

/** Parses a Google Takeout sidecar into the provider-neutral model. */
export function parseGoogleSidecar(text: string): NormalizedMetadata {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return {
      captureTime: { state: "unsupported" },
      description: { state: "unsupported" },
      gps: { state: "unsupported" },
    };
  }
  const o = (typeof json === "object" && json !== null ? json : {}) as Record<
    string,
    unknown
  >;
  return {
    captureTime: parseCaptureTime(o),
    description: parseDescription(o),
    gps: parseGeo(o),
  };
}

function parseCaptureTime(o: Record<string, unknown>): Field<Date> {
  const ptt = o["photoTakenTime"];
  if (ptt === undefined || ptt === null) {
    return { state: "absent" };
  }
  if (typeof ptt !== "object") {
    return { state: "unsupported", raw: ptt };
  }
  const timestamp = (ptt as Record<string, unknown>)["timestamp"];
  if (typeof timestamp !== "string" || !/^\d+$/.test(timestamp)) {
    return { state: "unsupported", raw: timestamp };
  }
  const date = new Date(Number(timestamp) * 1000);
  if (Number.isNaN(date.getTime())) {
    return { state: "unsupported", raw: timestamp };
  }
  return { state: "present", value: date };
}

function parseDescription(o: Record<string, unknown>): Field<string> {
  if (!("description" in o)) {
    return { state: "absent" };
  }
  const d = o["description"];
  if (typeof d !== "string") {
    return { state: "unsupported", raw: d };
  }
  if (d.length === 0) {
    return { state: "empty" };
  }
  return { state: "present", value: d };
}

function parseGeo(o: Record<string, unknown>): Field<GpsData> {
  if (!("geoData" in o) || o["geoData"] === null) {
    return { state: "absent" };
  }
  const g = o["geoData"];
  if (typeof g !== "object") {
    return { state: "unsupported", raw: g };
  }
  const r = g as Record<string, unknown>;
  const latitude = toFinite(r["latitude"]);
  const longitude = toFinite(r["longitude"]);
  const altitude = toFinite(r["altitude"]);
  if (latitude === null || longitude === null || altitude === null) {
    return { state: "unsupported", raw: g };
  }
  // Fully zero geoData is Google's "no location" and means no change.
  if (latitude === 0 && longitude === 0 && altitude === 0) {
    return { state: "absent" };
  }
  return { state: "present", value: { latitude, longitude, altitude } };
}

function toFinite(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    return null;
  }
  return v;
}
