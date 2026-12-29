/**
 * app/workflow — automatic workflow state machine and report generation.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * Pure orchestration: it talks to the generic native host and the
 * provider/metadata modules, and never touches the DOM. The UI is a thin
 * projection of the state and totals reported through WorkflowEvents.
 */

import type { FileEntry, NativeHost } from "../native/types";
import { listAllFiles } from "../native/listing";
import { detectProvider } from "../providers/detect";
import { matchGoogleSidecars, parseGoogleSidecar } from "../providers/google";
import {
  facebookJsonPaths,
  matchFacebookMedia,
  mergeEntries,
  parseFacebookJson,
  type FacebookEntry,
} from "../providers/facebook";
import type {
  MediaFile,
  MediaKind,
  NormalizedMetadata,
  ProviderId,
} from "../model/types";
import {
  buildPhotoWriteCommand,
  buildReadExistingArgs,
  buildVideoWriteArgs,
  detectMediaFamily,
  parseExistingPhotoMetadata,
  type PhotoFamily,
  type PhotoWriteRequest,
} from "../metadata/policy";
import {
  canonicalExtension,
  extensionCompatible,
  familyOf,
  parseRealFormat,
} from "../metadata/format";
import {
  buildVideoReadArgs,
  parseCurrentPhotoState,
  parseCurrentVideoState,
  photoChangedFields,
  videoChangedFields,
} from "../metadata/diff";
import { formatReport } from "./report";

export type WorkflowState =
  | "initializing"
  | "selecting"
  | "scanning"
  | "processing"
  | "cancelling"
  | "completed"
  | "fatal";

export type ItemStatus = "ok" | "skipped" | "error" | "cancelled";

export interface ReportItem {
  path: string;
  status: ItemStatus;
  message?: string;
}

export interface WorkflowResult {
  state: "completed" | "fatal";
  provider?: ProviderId;
  exportRoot?: string;
  exifVersion?: string;
  total: number;
  ok: number;
  skipped: number;
  errors: number;
  cancelled: number;
  fatalMessage?: string;
  reportPath?: string;
  items: ReportItem[];
}

export interface WorkflowEvents {
  onState(state: WorkflowState): void;
  onProgress(done: number, total: number, current?: string): void;
  /** Emitted once a supported export is detected, before scanning. */
  onProvider?(provider: ProviderId): void;
}

export interface CancelToken {
  cancelled: boolean;
}

/** Creates a fresh, uncancelled token that the UI flips on cancel. */
export function createCancelToken(): CancelToken {
  return { cancelled: false };
}

export interface WorkflowOptions {
  /** Explicit export root; skips the auto-detect / picker step. */
  root?: string;
  /** Directory that receives the report (defaults to the executable dir). */
  reportDir?: string;
}

/** Collects media files that have a matched sidecar, in deterministic order. */
export function buildJobs(provider: ProviderId, files: FileEntry[]): MediaFile[] {
  if (provider !== "google") {
    return [];
  }
  const matches = matchGoogleSidecars(files);
  const jobs: MediaFile[] = [];
  for (const [mediaPath, sidecarPath] of matches) {
    const family = detectMediaFamily(mediaPath);
    if (!family) {
      continue;
    }
    const kind: MediaKind = family === "quicktime" ? "video" : "photo";
    jobs.push({ path: mediaPath, provider, kind, sidecarPath });
  }
  jobs.sort((a, b) => a.path.localeCompare(b.path));
  return jobs;
}

/** True when the normalized metadata would produce at least one write. */
export function hasWork(meta: NormalizedMetadata, kind: MediaKind): boolean {
  if (kind === "video") {
    return meta.captureTime.state === "present";
  }
  return (
    meta.captureTime.state === "present" ||
    meta.description.state === "present" ||
    meta.gps.state === "present"
  );
}

/** Reads the Facebook JSON files, merges their entries, and matches media. */
async function buildFacebookJobs(host: NativeHost, files: FileEntry[]): Promise<MediaFile[]> {
  const entries: FacebookEntry[] = [];
  for (const path of facebookJsonPaths(files)) {
    try {
      entries.push(...parseFacebookJson(await host.readTextFile(path)));
    } catch {
      // An unreadable JSON is skipped; its media simply will not be matched.
    }
  }
  return matchFacebookMedia(files, mergeEntries(entries));
}

interface ProcessOutcome {
  status: "ok" | "skipped" | "error" | "cancel";
  message?: string;
}

async function processOne(host: NativeHost, media: MediaFile): Promise<ProcessOutcome> {
  // Facebook metadata is pre-parsed and merged at the scanning stage; Google
  // metadata lives in a per-media sidecar that must be read here.
  let meta: NormalizedMetadata;
  if (media.metadata) {
    meta = media.metadata;
  } else {
    try {
      const text = await host.readTextFile(media.sidecarPath ?? "");
      meta = parseGoogleSidecar(text);
    } catch (e) {
      return { status: "error", message: `cannot read sidecar: ${messageOf(e)}` };
    }
  }

  if (!hasWork(meta, media.kind)) {
    return { status: "skipped", message: "nothing to restore" };
  }

  const now = new Date();

  if (media.kind === "video") {
    if (meta.captureTime.state !== "present") {
      return { status: "skipped", message: "no capture time" };
    }
    const req = { filePath: media.path, captureTime: meta.captureTime.value };

    let videoRead;
    try {
      videoRead = await host.exifToolExec(buildVideoReadArgs(media.path));
    } catch (e) {
      return { status: "error", message: `ExifTool read failed: ${messageOf(e)}` };
    }
    if (videoRead.exitCode === -1) {
      return { status: "cancel" };
    }
    if (hasError(videoRead.stderr)) {
      return { status: "error", message: firstErrorLine(videoRead.stderr) };
    }
    const changed = videoChangedFields(req, parseCurrentVideoState(videoRead.stdout));
    if (changed.length === 0) {
      return { status: "skipped", message: "metadata already up to date" };
    }
    const outcome = await runWrite(host, buildVideoWriteArgs(req));
    return withChangedFields(outcome, changed);
  }

  let read;
  try {
    read = await host.exifToolExec(buildReadExistingArgs(media.path));
  } catch (e) {
    return { status: "error", message: `ExifTool read failed: ${messageOf(e)}` };
  }
  if (read.exitCode === -1) {
    return { status: "cancel" };
  }
  if (hasError(read.stderr)) {
    return { status: "error", message: firstErrorLine(read.stderr) };
  }

  const format = parseRealFormat(read.stdout);
  if (!format) {
    return { status: "skipped", message: "unrecognized or unsupported format" };
  }
  if (format === "quicktime") {
    return { status: "skipped", message: "video mislabeled as a photo is not supported" };
  }

  const existing = parseExistingPhotoMetadata(read.stdout);
  const req: PhotoWriteRequest = {
    filePath: media.path,
    family: familyOf(format) as PhotoFamily,
    captureTime: meta.captureTime.state === "present" ? meta.captureTime.value : undefined,
    existing,
    description: meta.description,
    gps: meta.gps,
    now,
  };

  const changed = photoChangedFields(req, parseCurrentPhotoState(read.stdout));
  if (changed.length === 0) {
    return { status: "skipped", message: "metadata already up to date" };
  }
  if (extensionCompatible(media.path, format)) {
    const outcome = await runPhotoWrite(host, req);
    return withChangedFields(outcome, changed);
  }
  return writeViaTemporarySibling(
    host,
    media.path,
    canonicalExtension(format),
    (tmpPath) => runPhotoWrite(host, { ...req, filePath: tmpPath }),
    changed,
  );
}

const FIELD_LABEL: Record<string, string> = {
  date: "capture date",
  location: "location",
  title: "title",
  comment: "comment",
};

/**
 * Runs a photo write, routing non-ASCII tag values through a UTF-8 JSON file
 * (see PhotoWriteCommand) so they survive the Windows command line regardless
 * of the system code page.
 */
async function runPhotoWrite(host: NativeHost, req: PhotoWriteRequest): Promise<ProcessOutcome> {
  const cmd = buildPhotoWriteCommand(req);
  const jsonPath = `${req.filePath}.exifusion-tags.json`;
  const hasJson = Object.keys(cmd.jsonTags).length > 0;

  let args = cmd.args;
  if (hasJson) {
    try {
      await host.writeTextFile(jsonPath, JSON.stringify([cmd.jsonTags]));
    } catch (e) {
      return { status: "error", message: `tag file write failed: ${messageOf(e)}` };
    }
    args = ["-charset", "utf8", `-json=${jsonPath}`, ...cmd.args];
  }

  try {
    return await runWrite(host, args);
  } finally {
    if (hasJson) {
      await host.deleteFile(jsonPath).catch(() => {});
    }
  }
}

/**
 * Writes metadata into a file whose real format disagrees with its extension
 * (Facebook mislabels bytes, e.g. JPEG under .avif or .webp). ExifTool reads
 * the real format from the content but keys some write formats off the
 * extension, so the write is staged through a temporary sibling with the
 * canonical extension and then moved back over the original, preserving the
 * export's original filename.
 */
async function writeViaTemporarySibling(
  host: NativeHost,
  filePath: string,
  tmpExt: string,
  write: (tmpPath: string) => Promise<ProcessOutcome>,
  changed: string[],
): Promise<ProcessOutcome> {
  const tmp = `${filePath}.exifusion-tmp${tmpExt}`;
  try {
    await host.copyFile(filePath, tmp);
  } catch (e) {
    return { status: "error", message: `copy failed: ${messageOf(e)}` };
  }

  const outcome = await write(tmp);
  if (outcome.status !== "ok") {
    await host.deleteFile(tmp).catch(() => {});
    return outcome;
  }

  try {
    await host.moveFile(tmp, filePath);
  } catch (e) {
    await host.deleteFile(tmp).catch(() => {});
    return { status: "error", message: `replace failed: ${messageOf(e)}` };
  }
  return withChangedFields({ status: "ok" }, changed);
}

/** Appends the changed semantic fields to a successful write outcome. */
function withChangedFields(outcome: ProcessOutcome, changed: string[]): ProcessOutcome {
  if (outcome.status === "ok" && changed.length > 0) {
    return { ...outcome, message: changed.map((f) => FIELD_LABEL[f] ?? f).join(", ") };
  }
  return outcome;
}

async function runWrite(
  host: NativeHost,
  args: string[],
): Promise<ProcessOutcome> {
  let write;
  try {
    write = await host.exifToolExec(args);
  } catch (e) {
    return { status: "error", message: `ExifTool write failed: ${messageOf(e)}` };
  }
  if (write.exitCode === -1) {
    return { status: "cancel" };
  }
  // The Windows standalone ExifTool reports file errors on stderr while still
  // exiting 0, so stderr "Error:" lines are the authoritative failure signal.
  if (hasError(write.stderr)) {
    return { status: "error", message: firstErrorLine(write.stderr) };
  }
  return { status: "ok" };
}

/** Runs the full automatic workflow. */
export async function runWorkflow(
  host: NativeHost,
  events: WorkflowEvents,
  token: CancelToken,
  opts: WorkflowOptions = {},
): Promise<WorkflowResult> {
  const items: ReportItem[] = [];
  const result: WorkflowResult = {
    state: "fatal",
    total: 0,
    ok: 0,
    skipped: 0,
    errors: 0,
    cancelled: 0,
    items,
  };

  events.onState("initializing");

  let env;
  try {
    env = await host.getEnv();
  } catch (e) {
    result.fatalMessage = `failed to read launch context: ${messageOf(e)}`;
    events.onState("fatal");
    return result;
  }

  let ver;
  try {
    ver = await host.exifToolExec(["-ver"]);
  } catch {
    result.fatalMessage = "Bundled ExifTool is missing or failed to start.";
    events.onState("fatal");
    return result;
  }
  if (ver.stdout.trim() === "" || hasError(ver.stderr)) {
    result.fatalMessage = "Bundled ExifTool is missing or failed to start.";
    events.onState("fatal");
    return result;
  }
  result.exifVersion = ver.stdout.trim();

  let root = opts.root;
  let provider: ProviderId | null = null;

  if (root) {
    const files = await listAllFiles(host, root);
    provider = detectProvider(files.map((f) => f.path));
    if (!provider) {
      result.fatalMessage = "No supported cloud export was found in the selected folder.";
      events.onState("fatal");
      return result;
    }
    result.provider = provider;
    result.exportRoot = root;
    return runOnExport(host, events, token, opts, result, provider, files);
  }

  const exeFiles = await listAllFiles(host, env.executableDir);
  provider = detectProvider(exeFiles.map((f) => f.path));
  if (provider) {
    result.provider = provider;
    result.exportRoot = env.executableDir;
    return runOnExport(host, events, token, opts, result, provider, exeFiles);
  }

  events.onState("selecting");
  const picked = await host.selectDirectory();
  if (!picked) {
    result.fatalMessage = "No export folder was selected.";
    events.onState("fatal");
    return result;
  }
  const files = await listAllFiles(host, picked);
  provider = detectProvider(files.map((f) => f.path));
  if (!provider) {
    result.fatalMessage = "No supported cloud export was found in the selected folder.";
    events.onState("fatal");
    return result;
  }
  result.provider = provider;
  result.exportRoot = picked;
  return runOnExport(host, events, token, opts, result, provider, files);
}

async function runOnExport(
  host: NativeHost,
  events: WorkflowEvents,
  token: CancelToken,
  opts: WorkflowOptions,
  result: WorkflowResult,
  provider: ProviderId,
  files: FileEntry[],
): Promise<WorkflowResult> {
  events.onProvider?.(provider);
  events.onState("scanning");
  const jobs = provider === "google"
    ? buildJobs(provider, files)
    : await buildFacebookJobs(host, files);
  if (jobs.length === 0) {
    result.fatalMessage = "No media with metadata sidecars were found.";
    events.onState("fatal");
    return result;
  }

  events.onState("processing");
  let cancelled = false;
  for (let i = 0; i < jobs.length; i++) {
    if (cancelled || token.cancelled) {
      cancelled = true;
      result.items.push({ path: jobs[i].path, status: "cancelled" });
      result.cancelled++;
      continue;
    }
    events.onProgress(i, jobs.length, jobs[i].path);
    const outcome = await processOne(host, jobs[i]);
    switch (outcome.status) {
      case "cancel":
        cancelled = true;
        result.items.push({ path: jobs[i].path, status: "cancelled" });
        result.cancelled++;
        break;
      case "ok":
        result.items.push({ path: jobs[i].path, status: "ok", message: outcome.message });
        result.ok++;
        break;
      case "skipped":
        result.items.push({ path: jobs[i].path, status: "skipped", message: outcome.message });
        result.skipped++;
        break;
      case "error":
        result.items.push({ path: jobs[i].path, status: "error", message: outcome.message });
        result.errors++;
        break;
    }
  }
  result.total = jobs.length;

  if (cancelled) {
    events.onState("cancelling");
  }

  const reportDir = opts.reportDir ?? result.exportRoot ?? ".";
  const reportPath = joinPath(reportDir, "Exifusion-report.txt");
  try {
    await host.writeTextFile(reportPath, formatReport(result, reportDir, result.exifVersion ?? "", new Date()));
    result.reportPath = reportPath;
  } catch {
    // A failed report write must not destroy the processing result.
  }

  result.state = "completed";
  events.onProgress(jobs.length, jobs.length);
  events.onState(result.state);
  return result;
}

function joinPath(dir: string, name: string): string {
  if (dir.endsWith("\\") || dir.endsWith("/")) {
    return dir + name;
  }
  return dir + "\\" + name;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function hasError(stderr: string): boolean {
  return stderr.includes("Error:");
}

function firstErrorLine(stderr: string): string {
  const line = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.startsWith("Error:"));
  return line ?? stderr.trim();
}
