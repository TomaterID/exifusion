/**
 * metadata/format — real media format detection from ExifTool output.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * The filename is not authoritative: Facebook exports routinely label media
 * bytes with a different extension (JPEG under .avif, JPEG under .webp, and
 * so on). The real format is read from the FileType tags of the ExifTool read
 * call that already happens for every media file, so no extra process or
 * filesystem read is needed. This module maps that output to a write family
 * and decides when a mislabeled file must be staged through a temporary
 * sibling with the canonical extension.
 */

import type { PhotoFamily } from "./policy";

/** Real container format detected by ExifTool, independent of the filename. */
export type MediaFormat = "jpeg" | "png" | "tiff" | "webp" | "heic" | "avif" | "quicktime";

/**
 * Maps a recognized format to its write family. AVIF bytes share the HEIC
 * family because the photo policy writes identical tags for both; QuickTime
 * stays video.
 */
export function familyOf(format: MediaFormat): PhotoFamily | "quicktime" {
  switch (format) {
    case "avif":
      return "heic";
    case "quicktime":
      return "quicktime";
    default:
      return format;
  }
}

/** Canonical extension used when staging a temporary sibling for a mislabeled file. */
export function canonicalExtension(format: MediaFormat): string {
  switch (format) {
    case "jpeg":
      return ".jpg";
    case "png":
      return ".png";
    case "tiff":
      return ".tif";
    case "webp":
      return ".webp";
    case "heic":
      return ".heic";
    case "avif":
      return ".avif";
    case "quicktime":
      return ".mp4";
  }
}

/** File extensions that are compatible with a given real format. */
const COMPATIBLE_EXTENSIONS: Record<MediaFormat, string[]> = {
  jpeg: [".jpg", ".jpeg", ".jfif"],
  png: [".png"],
  tiff: [".tif", ".tiff"],
  webp: [".webp"],
  heic: [".heic", ".heif"],
  avif: [".avif"],
  quicktime: [".mp4", ".mov", ".m4v"],
};

/** True when the file extension is consistent with the real format. */
export function extensionCompatible(path: string, format: MediaFormat): boolean {
  const dot = path.lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : "";
  return COMPATIBLE_EXTENSIONS[format].includes(ext);
}

/**
 * Extracts the real format from the JSON produced by buildReadExistingArgs /
 * buildVideoReadArgs, which include -File:FileType and -File:FileTypeExtension.
 * Returns null when ExifTool did not recognize the file; a write would then be
 * pointless anyway, so the caller skips such files.
 */
export function parseRealFormat(stdout: string): MediaFormat | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  const record = (arr[0] as Record<string, unknown> | undefined) ?? {};
  return (
    fromExifTool(str(record["File:FileTypeExtension"])) ??
    fromExifTool(str(record["File:FileType"]))
  );
}

function fromExifTool(value: string | undefined): MediaFormat | null {
  if (!value) {
    return null;
  }
  switch (value.trim().toLowerCase()) {
    case "jpg":
    case "jpeg":
      return "jpeg";
    case "png":
      return "png";
    case "tif":
    case "tiff":
      return "tiff";
    case "webp":
      return "webp";
    case "heic":
    case "heif":
      return "heic";
    case "avif":
      return "avif";
    case "mp4":
    case "mov":
    case "m4v":
      return "quicktime";
    default:
      return null;
  }
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}
