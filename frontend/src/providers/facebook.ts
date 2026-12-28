/**
 * providers/facebook — Facebook "Download Your Information" adapter.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * Facebook stores media metadata in several JSON files under
 * `your_facebook_activity/posts/` (albums, uncategorized photos, videos, and
 * the posts timeline). A single media file can appear in more than one JSON
 * with a different subset of fields, so entries are merged by their relative
 * `uri`. Text fields (captions) are exported with a broken encoding: UTF-8
 * bytes reinterpreted as Latin-1, which fixMojibake repairs.
 */

import type { FileEntry } from "../native/types";
import type {
  GpsData,
  MediaFile,
  MediaKind,
  NormalizedMetadata,
} from "../model/types";

/** The directory that identifies a Facebook activity export. */
export const FACEBOOK_MARKER = "your_facebook_activity";

/** The second current Facebook activity export root (same posts layout). */
export const FACEBOOK_ALT_MARKER = "your_activity_across_facebook";

/** A media metadata record merged from all Facebook JSON sources. */
export interface FacebookEntry {
  /** Export-relative path with forward slashes, e.g. your_facebook_activity/posts/media/... */
  uri: string;
  captureTime?: Date;
  /** Raw caption; "" means an explicitly empty caption. */
  description?: string;
  /** Exact exif_data[0] latitude/longitude, without altitude. */
  gps?: GpsData;
  kind: MediaKind;
}

/** Structural detection: the export contains a current Facebook activity dir. */
export function isFacebookExport(paths: string[]): boolean {
  return paths.some((p) => {
    const parts = p.split(/[\\/]/);
    return parts.includes(FACEBOOK_MARKER) || parts.includes(FACEBOOK_ALT_MARKER);
  });
}

/** Returns the metadata JSON paths under `posts/` that carry media entries. */
export function facebookJsonPaths(files: { path: string }[]): string[] {
  return files.map((f) => f.path).filter(isFacebookJsonPath);
}

/** Parses one Facebook JSON file into its media entries. */
export function parseFacebookJson(text: string): FacebookEntry[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }

  if (Array.isArray(json)) {
    // Timeline file: an array of post objects.
    return json.flatMap(parsePost);
  }

  const obj = json as Record<string, unknown>;
  const entries: FacebookEntry[] = [];
  for (const key of ["other_photos_v2", "videos_v2", "photos"]) {
    const list = obj[key];
    if (Array.isArray(list)) {
      entries.push(...(list as Record<string, unknown>[]).map(parseMediaItem));
    }
  }
  const cover = obj["cover_photo"];
  if (cover && typeof cover === "object") {
    entries.push(parseMediaItem(cover as Record<string, unknown>));
  }
  return entries.filter((e) => e.uri !== "");
}

/** Merges entries by uri, filling missing fields from richer duplicates. */
export function mergeEntries(entries: FacebookEntry[]): Map<string, FacebookEntry> {
  const map = new Map<string, FacebookEntry>();
  for (const entry of entries) {
    const key = normalizeUri(entry.uri);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...entry });
      continue;
    }
    if (existing.captureTime === undefined && entry.captureTime !== undefined) {
      existing.captureTime = entry.captureTime;
    }
    if (existing.description === undefined && entry.description !== undefined) {
      existing.description = entry.description;
    }
    if (existing.gps === undefined && entry.gps !== undefined) {
      existing.gps = entry.gps;
    }
  }
  return map;
}

/** Matches media files to merged entries by the export-relative uri suffix. */
export function matchFacebookMedia(
  files: FileEntry[],
  entries: Map<string, FacebookEntry>,
): MediaFile[] {
  const jobs: MediaFile[] = [];
  for (const file of files) {
    const normalized = normalizeUri(file.path);
    for (const [uri, entry] of entries) {
      if (normalized.endsWith(normalizeUri(uri))) {
        jobs.push({
          path: file.path,
          provider: "facebook",
          kind: entry.kind,
          metadata: toNormalized(entry),
        });
        break;
      }
    }
  }
  jobs.sort((a, b) => a.path.localeCompare(b.path));
  return jobs;
}

/**
 * Repairs Facebook's broken text encoding: the export contains UTF-8 bytes
 * reinterpreted as Latin-1 (e.g. "Ð—Ð¸Ð¼Ð½Ð¸Ðµ" instead of "Зимние"). The
 * repair only applies when the string consists solely of Latin-1 code points
 * and the byte sequence is valid UTF-8.
 */
export function fixMojibake(s: string): string {
  if (!s) {
    return s;
  }
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0xff) {
      return s; // already proper Unicode
    }
  }
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    bytes[i] = s.charCodeAt(i);
  }
  const decoded = new TextDecoder("utf-8").decode(bytes);
  if (decoded.includes("\uFFFD")) {
    return s; // not a valid UTF-8 byte sequence; leave untouched
  }
  return decoded === s ? s : decoded;
}

function isFacebookJsonPath(path: string): boolean {
  const normalized = normalizeUri(path);
  const underRoot =
    normalized.includes(`/${FACEBOOK_MARKER}/posts/`) ||
    normalized.includes(`/${FACEBOOK_ALT_MARKER}/posts/`);
  if (!underRoot) {
    return false;
  }
  const base = normalized.split("/").pop() ?? "";
  if (base === "your_uncategorized_photos.json" || base === "your_videos.json") {
    return true;
  }
  if (base.startsWith("your_posts__check_ins__photos_and_videos") && base.endsWith(".json")) {
    return true;
  }
  return normalized.includes(`/posts/album/`) && base.endsWith(".json");
}

function parsePost(post: unknown): FacebookEntry[] {
  const o = post as Record<string, unknown>;
  const out: FacebookEntry[] = [];
  const attachments = o["attachments"];
  if (!Array.isArray(attachments)) {
    return out;
  }
  for (const attachment of attachments) {
    const data = (attachment as Record<string, unknown>)["data"];
    if (!Array.isArray(data)) {
      continue;
    }
    for (const item of data) {
      const media = (item as Record<string, unknown>)["media"];
      if (media && typeof media === "object") {
        const entry = parseMediaItem(media as Record<string, unknown>);
        if (entry.uri) {
          out.push(entry);
        }
      }
    }
  }
  return out;
}

function parseMediaItem(item: Record<string, unknown>): FacebookEntry {
  const uri = typeof item["uri"] === "string" ? item["uri"] : "";
  const creationTimestamp = numField(item, "creation_timestamp");
  const exif = exifFirst(item);
  const takenTimestamp = numField(exif, "taken_timestamp");
  const timestamp = takenTimestamp ?? creationTimestamp;
  const rawDescription = typeof item["description"] === "string" ? item["description"] : undefined;

  return {
    uri,
    kind: detectKind(uri),
    captureTime: timestamp !== undefined ? new Date(timestamp * 1000) : undefined,
    description: rawDescription !== undefined ? fixMojibake(rawDescription) : undefined,
    gps: parseGps(exif),
  };
}

function exifFirst(item: Record<string, unknown>): Record<string, unknown> {
  const meta = item["media_metadata"];
  if (!meta || typeof meta !== "object") {
    return {};
  }
  const mm = meta as Record<string, unknown>;
  for (const key of ["photo_metadata", "video_metadata"]) {
    const pm = mm[key];
    if (pm && typeof pm === "object") {
      const exif = (pm as Record<string, unknown>)["exif_data"];
      if (Array.isArray(exif) && exif[0] && typeof exif[0] === "object") {
        return exif[0] as Record<string, unknown>;
      }
    }
  }
  return {};
}

/**
 * Extracts GPS from the exact `media_metadata.photo_metadata.exif_data[0]`
 * object that also carries `taken_timestamp`. Both latitude and longitude must
 * be finite numbers inside their valid ranges; (0,0) is a valid pair, unlike
 * Google's fully-zero geoData "no change" semantics. Facebook provides no
 * altitude, so the result never sets one.
 */
function parseGps(exif: Record<string, unknown>): GpsData | undefined {
  const latitude = numField(exif, "latitude");
  const longitude = numField(exif, "longitude");
  if (latitude === undefined || longitude === undefined) {
    return undefined;
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return undefined;
  }
  return { latitude, longitude };
}

function detectKind(uri: string): MediaKind {
  const ext = uri.split(".").pop()?.toLowerCase() ?? "";
  return ext === "mp4" || ext === "mov" ? "video" : "photo";
}

function toNormalized(entry: FacebookEntry): NormalizedMetadata {
  return {
    captureTime:
      entry.captureTime !== undefined
        ? { state: "present", value: entry.captureTime }
        : { state: "absent" },
    description:
      entry.description === undefined
        ? { state: "absent" }
        : entry.description === ""
          ? { state: "empty" }
          : { state: "present", value: entry.description },
    gps:
      entry.gps !== undefined
        ? { state: "present", value: entry.gps }
        : { state: "absent" },
  };
}

function numField(obj: Record<string, unknown>, key: string): number | undefined {
  const v = obj[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function normalizeUri(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}
