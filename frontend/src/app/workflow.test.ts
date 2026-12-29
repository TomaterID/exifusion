import { describe, expect, it } from "vitest";
import type {
  EnvInfo,
  ExecResult,
  FileEntry,
  FilePage,
  NativeHost,
  StatInfo,
} from "../native/types";
import {
  createCancelToken,
  runWorkflow,
  type WorkflowState,
} from "./workflow";

class FakeHost implements NativeHost {
  exeDir: string;
  entries: FileEntry[] = [];
  fileContents = new Map<string, string>();
  written = new Map<string, string>();
  execCalls: string[][] = [];
  existing = new Map<string, string>();
  fileType = new Map<string, string>();
  writeOverride: ExecResult | null = null;
  selectedDir: string | null = null;
  verResult: ExecResult = { exitCode: 0, stdout: "13.69", stderr: "" };
  copied: Array<[string, string]> = [];
  moved: Array<[string, string]> = [];
  deleted: string[] = [];
  listCalls: Array<[string, number, number]> = [];

  constructor(exeDir: string) {
    this.exeDir = exeDir;
  }

  setFiles(paths: string[]): void {
    this.entries = paths.map((p) => ({
      path: p,
      name: p.split(/[\\/]/).pop() ?? p,
      isDir: false,
      size: 0,
      modTimeMs: 0,
    }));
  }

  async getEnv(): Promise<EnvInfo> {
    return { args: [], executableDir: this.exeDir, platform: "windows" };
  }

  async listFiles(dir: string, offset = 0, limit = 0): Promise<FilePage> {
    this.listCalls.push([dir, offset, limit]);
    const items = this.entries.filter((e) => e.path.startsWith(dir));
    return { items, next: items.length, done: true };
  }

  async readTextFile(path: string): Promise<string> {
    const content = this.fileContents.get(path);
    if (content === undefined) {
      throw new Error(`no such file: ${path}`);
    }
    return content;
  }

  async writeTextFile(path: string, content: string): Promise<void> {
    this.written.set(path, content);
  }

  async stat(path: string): Promise<StatInfo> {
    return { exists: this.fileContents.has(path), isDir: false, size: 0, modTimeMs: 0 };
  }

  async copyFile(src: string, dst: string): Promise<void> {
    this.copied.push([src, dst]);
  }

  async moveFile(src: string, dst: string): Promise<void> {
    this.moved.push([src, dst]);
  }

  async deleteFile(path: string): Promise<void> {
    this.deleted.push(path);
  }

  async exifToolExec(args: string[]): Promise<ExecResult> {
    this.execCalls.push(args);
    if (args[0] === "-ver") {
      return this.verResult;
    }
    if (args.includes("-XMP:all")) {
      const path = args[args.length - 1];
      return { exitCode: 0, stdout: this.readJson(path), stderr: "" };
    }
    return this.writeOverride ?? { exitCode: 0, stdout: "", stderr: "" };
  }

  /** Builds a photo-read JSON response, injecting the FileType extension. */
  private readJson(path: string): string {
    const type = this.fileType.get(path) ?? fileTypeForPath(path);
    const raw = this.existing.get(path);
    const arr: Record<string, unknown>[] = [];
    if (raw !== undefined) {
      try {
        const parsed: unknown = JSON.parse(raw);
        arr.push(...(Array.isArray(parsed) ? (parsed as Record<string, unknown>[]) : [parsed as Record<string, unknown>]));
      } catch {
        // Fall through to an empty record below.
      }
    }
    if (arr.length === 0) {
      arr.push({});
    }
    arr[0]["File:FileTypeExtension"] = type;
    arr[0]["File:FileType"] = type.toUpperCase();
    return JSON.stringify(arr);
  }

  async exifToolCancel(): Promise<boolean> {
    return true;
  }

  async selectDirectory(): Promise<string> {
    return this.selectedDir ?? "";
  }

  async openPath(_path: string): Promise<void> {}

  async quit(): Promise<void> {}
}

function fileTypeForPath(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
  switch (ext) {
    case "jpg":
    case "jpeg":
      return "jpg";
    case "png":
      return "png";
    case "tif":
    case "tiff":
      return "tif";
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
      return "mov";
    default:
      return "unknown";
  }
}

/** Reads the JSON tags a photo write routed through a UTF-8 tag file. */
function writtenJsonTags(host: FakeHost, mediaPath: string): Record<string, string> {
  const raw = host.written.get(`${mediaPath}.exifusion-tags.json`);
  expect(raw).toBeTruthy();
  return (JSON.parse(raw!) as Record<string, string>[])[0];
}

function googleSidecar(timestamp: string, description?: string): string {
  return JSON.stringify({
    title: "x.jpg",
    description: description ?? "",
    photoTakenTime: { timestamp, formatted: "..." },
    geoData: { latitude: 0, longitude: 0, altitude: 0, latitudeSpan: 0, longitudeSpan: 0 },
  });
}

function eventsRecorder() {
  const states: WorkflowState[] = [];
  const progress: Array<[number, number, string?]> = [];
  return {
    states,
    progress,
    events: {
      onState: (s: WorkflowState) => states.push(s),
      onProgress: (d: number, t: number, c?: string) => progress.push([d, t, c]),
    },
  };
}

describe("runWorkflow", () => {
  it("auto-detects a Google export, processes it, and writes a report", async () => {
    const host = new FakeHost("C:\\export");
    const media = "C:\\export\\Takeout\\Google Photos\\Photos from 2024\\IMG_0001.jpg";
    host.setFiles([media, `${media}.supplemental-metadata.json`]);
    host.fileContents.set(
      `${media}.supplemental-metadata.json`,
      googleSidecar("1713426546", "Hello"),
    );

    const rec = eventsRecorder();
    const result = await runWorkflow(host, rec.events, createCancelToken(), {});

    expect(result.state).toBe("completed");
    expect(result.ok).toBe(1);
    expect(result.total).toBe(1);
    expect(result.provider).toBe("google");
    expect(result.reportPath).toBe("C:\\export\\Exifusion-report.txt");
    expect(host.written.has("C:\\export\\Exifusion-report.txt")).toBe(true);
    expect(rec.states).toContain("initializing");
    expect(rec.states).toContain("scanning");
    expect(rec.states).toContain("processing");
    expect(rec.states[rec.states.length - 1]).toBe("completed");
  });

  it("opens the folder picker when auto-detection fails", async () => {
    const host = new FakeHost("C:\\other");
    host.setFiles([]);
    const media = "C:\\takeout\\Takeout\\Google Photos\\Photos from 2010\\IMG_0004.jpg";
    host.selectedDir = "C:\\takeout";
    host.setFiles([media, `${media}.supplemental-metadata.json`]);
    host.fileContents.set(
      `${media}.supplemental-metadata.json`,
      googleSidecar("1293397980"),
    );

    const rec = eventsRecorder();
    const result = await runWorkflow(host, rec.events, createCancelToken(), {});

    expect(rec.states).toContain("selecting");
    expect(result.state).toBe("completed");
    expect(result.exportRoot).toBe("C:\\takeout");
  });

  it("skips media with nothing to restore", async () => {
    const host = new FakeHost("C:\\export");
    const media = "C:\\export\\Takeout\\Google Photos\\Photos from 2010\\IMG_0004.jpg";
    host.setFiles([media, `${media}.supplemental-metadata.json`]);
    // No capture time, empty description, zero geoData.
    host.fileContents.set(
      `${media}.supplemental-metadata.json`,
      JSON.stringify({ description: "" }),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});
    expect(result.skipped).toBe(1);
    expect(result.ok).toBe(0);
  });

  it("processes a Google WebP export as a photo job, not a skipped one", async () => {
    const host = new FakeHost("C:\\export");
    const media = "C:\\export\\Takeout\\Google Photos\\Photos from 2024\\IMG_0001.webp";
    host.setFiles([media, `${media}.supplemental-metadata.json`]);
    host.fileContents.set(
      `${media}.supplemental-metadata.json`,
      googleSidecar("1713426546", "Hello"),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});

    expect(result.ok).toBe(1);
    expect(result.skipped).toBe(0);
    const writeArgs = host.execCalls.find((a) => a.includes("-overwrite_original"));
    expect(writeArgs).toBeTruthy();
    expect(writeArgs).toContain("-XMP-dc:Title=Hello");
    expect(writeArgs?.some((a) => a.startsWith("-PNG:"))).toBe(false);
  });

  it("processes a Facebook WebP photo as a photo job, not a skipped one", async () => {
    const host = new FakeHost("C:\\fb");
    const webp = "C:\\fb\\your_facebook_activity\\posts\\media\\album_a\\101.webp";
    const albumJson = "C:\\fb\\your_facebook_activity\\posts\\album\\0.json";

    host.setFiles([webp, albumJson]);
    host.fileContents.set(
      albumJson,
      JSON.stringify({
        name: "Album One",
        photos: [
          {
            uri: "your_facebook_activity/posts/media/album_a/101.webp",
            creation_timestamp: 1700000000,
            description: "WebP photo",
          },
        ],
        cover_photo: null,
        last_modified_timestamp: 0,
        description: "",
      }),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});

    expect(result.provider).toBe("facebook");
    expect(result.ok).toBe(1);
    expect(result.skipped).toBe(0);
    const writeArgs = host.execCalls.find((a) => a.includes("-overwrite_original"));
    expect(writeArgs).toBeTruthy();
    expect(writeArgs).toContain("-XMP-dc:Title=WebP photo");
    expect(writeArgs?.some((a) => a.startsWith("-PNG:"))).toBe(false);
  });

  it("routes a non-ASCII caption through a UTF-8 JSON tag file", async () => {
    const host = new FakeHost("C:\\fb");
    const webp = "C:\\fb\\your_facebook_activity\\posts\\media\\album_a\\101.webp";
    const albumJson = "C:\\fb\\your_facebook_activity\\posts\\album\\0.json";

    host.setFiles([webp, albumJson]);
    host.fileContents.set(
      albumJson,
      JSON.stringify({
        name: "Album One",
        photos: [
          {
            uri: "your_facebook_activity/posts/media/album_a/101.webp",
            creation_timestamp: 1700000000,
            description: "💾 Як перевірити",
          },
        ],
        cover_photo: null,
        last_modified_timestamp: 0,
        description: "",
      }),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});
    expect(result.ok).toBe(1);

    const writeArgs = host.execCalls.find((a) => a.includes("-overwrite_original"));
    expect(writeArgs).toBeTruthy();
    // Non-ASCII caption must not be passed on the command line.
    expect(writeArgs?.some((a) => a.includes("Як перевірити"))).toBe(false);
    expect(writtenJsonTags(host, webp)["XMP-dc:Title"]).toBe("💾 Як перевірити");
  });

  it("classifies a failed ExifTool write as an error", async () => {
    const host = new FakeHost("C:\\export");
    const media = "C:\\export\\Takeout\\Google Photos\\Photos from 2024\\IMG_0001.jpg";
    host.setFiles([media, `${media}.supplemental-metadata.json`]);
    host.fileContents.set(
      `${media}.supplemental-metadata.json`,
      googleSidecar("1713426546", "Hello"),
    );
    host.writeOverride = { exitCode: 0, stdout: "", stderr: "Error: boom" };

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});
    expect(result.errors).toBe(1);
    expect(result.ok).toBe(0);
  });

  it("marks remaining files cancelled after a cancel outcome", async () => {
    const host = new FakeHost("C:\\export");
    const a = "C:\\export\\Takeout\\Google Photos\\Photos from 2016\\IMG_0002.jpg";
    const b = "C:\\export\\Takeout\\Google Photos\\Photos from 2016\\IMG_0003.jpg";
    host.setFiles([
      a,
      `${a}.supplemental-metadata.json`,
      b,
      `${b}.supplemental-metadata.json`,
    ]);
    host.fileContents.set(`${a}.supplemental-metadata.json`, googleSidecar("1462662513"));
    host.fileContents.set(`${b}.supplemental-metadata.json`, googleSidecar("1462673179"));
    host.writeOverride = { exitCode: -1, stdout: "", stderr: "" };

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});
    expect(result.cancelled).toBe(2);
    expect(result.state).toBe("completed");
  });

  it("fails fast when ExifTool is unavailable", async () => {
    const host = new FakeHost("C:\\export");
    host.verResult = { exitCode: 1, stdout: "", stderr: "not found" };

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});
    expect(result.state).toBe("fatal");
    expect(result.fatalMessage).toContain("ExifTool");
  });

  it("rewrites mislabeled .avif photos through a temporary .jpg", async () => {
    const host = new FakeHost("C:\\fb");
    const avif = "C:\\fb\\your_facebook_activity\\posts\\media\\album_a\\202.avif";
    const albumJson = "C:\\fb\\your_facebook_activity\\posts\\album\\0.json";

    host.setFiles([avif, albumJson]);
    host.fileType.set(avif, "jpg");
    host.fileContents.set(
      albumJson,
      JSON.stringify({
        name: "Album One",
        photos: [
          {
            uri: "your_facebook_activity/posts/media/album_a/202.avif",
            creation_timestamp: 1700001000,
            description: "",
          },
        ],
        cover_photo: null,
        last_modified_timestamp: 0,
        description: "",
      }),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});
    expect(result.provider).toBe("facebook");
    expect(result.ok).toBe(1);
    expect(result.errors).toBe(0);

    const copied = host.copied.find(([src]) => src === avif);
    expect(copied).toBeTruthy();
    expect(copied![1]).toMatch(/\.jpg$/);
    const writeArgs = host.execCalls.find((a) => a.includes("-overwrite_original"));
    expect(writeArgs).toBeTruthy();
    expect(writeArgs![writeArgs!.length - 1]).toBe(copied![1]);
    expect(host.moved).toContainEqual([copied![1], avif]);
  });

  it("rewrites a mislabeled .webp (JPEG bytes) through a temporary .jpg", async () => {
    const host = new FakeHost("C:\\fb");
    const webp = "C:\\fb\\your_facebook_activity\\posts\\media\\album_a\\101.webp";
    const albumJson = "C:\\fb\\your_facebook_activity\\posts\\album\\0.json";

    host.setFiles([webp, albumJson]);
    host.fileType.set(webp, "jpg");
    host.fileContents.set(
      albumJson,
      JSON.stringify({
        name: "Album One",
        photos: [
          {
            uri: "your_facebook_activity/posts/media/album_a/101.webp",
            creation_timestamp: 1700000000,
            description: "JPEG bytes",
          },
        ],
        cover_photo: null,
        last_modified_timestamp: 0,
        description: "",
      }),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});
    expect(result.ok).toBe(1);
    expect(result.errors).toBe(0);

    const copied = host.copied.find(([src]) => src === webp);
    expect(copied).toBeTruthy();
    expect(copied![1]).toMatch(/\.jpg$/);
    const writeArgs = host.execCalls.find((a) => a.includes("-overwrite_original"));
    expect(writeArgs).toBeTruthy();
    expect(writeArgs![writeArgs!.length - 1]).toBe(copied![1]);
    expect(host.moved).toContainEqual([copied![1], webp]);
  });

  it("rewrites a mislabeled .jpg (WebP bytes) through a temporary .webp", async () => {
    const host = new FakeHost("C:\\fb");
    const jpg = "C:\\fb\\your_facebook_activity\\posts\\media\\album_a\\101.jpg";
    const albumJson = "C:\\fb\\your_facebook_activity\\posts\\album\\0.json";

    host.setFiles([jpg, albumJson]);
    host.fileType.set(jpg, "webp");
    host.fileContents.set(
      albumJson,
      JSON.stringify({
        name: "Album One",
        photos: [
          {
            uri: "your_facebook_activity/posts/media/album_a/101.jpg",
            creation_timestamp: 1700000000,
            description: "WebP bytes",
          },
        ],
        cover_photo: null,
        last_modified_timestamp: 0,
        description: "",
      }),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});
    expect(result.ok).toBe(1);
    expect(result.errors).toBe(0);

    const copied = host.copied.find(([src]) => src === jpg);
    expect(copied).toBeTruthy();
    expect(copied![1]).toMatch(/\.webp$/);
    const writeArgs = host.execCalls.find((a) => a.includes("-overwrite_original"));
    expect(writeArgs).toBeTruthy();
    expect(writeArgs![writeArgs!.length - 1]).toBe(copied![1]);
    expect(host.moved).toContainEqual([copied![1], jpg]);
  });

  it("detects and processes a Facebook export, reporting changed fields", async () => {
    const host = new FakeHost("C:\\fb");
    const photo = "C:\\fb\\your_facebook_activity\\posts\\media\\album_a\\101.jpg";
    const video = "C:\\fb\\your_facebook_activity\\posts\\media\\videos\\404.mp4";
    const albumJson = "C:\\fb\\your_facebook_activity\\posts\\album\\0.json";
    const videosJson = "C:\\fb\\your_facebook_activity\\posts\\your_videos.json";

    host.setFiles([photo, video, albumJson, videosJson]);
    host.fileContents.set(
      albumJson,
      JSON.stringify({
        name: "Album One",
        photos: [
          {
            uri: "your_facebook_activity/posts/media/album_a/101.jpg",
            creation_timestamp: 1700000000,
            description: "Зимние забавы",
          },
        ],
        cover_photo: null,
        last_modified_timestamp: 0,
        description: "",
      }),
    );
    host.fileContents.set(
      videosJson,
      JSON.stringify({
        videos_v2: [
          {
            uri: "your_facebook_activity/posts/media/videos/404.mp4",
            creation_timestamp: 1700003000,
            description: "День рождения",
          },
        ],
      }),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});
    expect(result.provider).toBe("facebook");
    expect(result.total).toBe(2);
    expect(result.ok).toBe(2);

    const okItems = result.items.filter((i) => i.status === "ok");
    expect(okItems[0].message).toContain("title");
    expect(okItems[0].message).toContain("capture date");
  });

  it("scans the auto-detected root exactly once", async () => {
    const host = new FakeHost("C:\\export");
    const media = "C:\\export\\Takeout\\Google Photos\\Photos from 2024\\IMG_0001.jpg";
    host.setFiles([media, `${media}.supplemental-metadata.json`]);
    host.fileContents.set(
      `${media}.supplemental-metadata.json`,
      googleSidecar("1713426546", "Hello"),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {});

    expect(result.state).toBe("completed");
    expect(host.listCalls).toEqual([["C:\\export", 0, 0]]);
  });

  it("does not rescan an explicit root during processing", async () => {
    const host = new FakeHost("C:\\elsewhere");
    const media = "C:\\takeout\\Takeout\\Google Photos\\Photos from 2010\\IMG_0004.jpg";
    host.setFiles([media, `${media}.supplemental-metadata.json`]);
    host.fileContents.set(
      `${media}.supplemental-metadata.json`,
      googleSidecar("1293397980"),
    );

    const result = await runWorkflow(host, eventsRecorder().events, createCancelToken(), {
      root: "C:\\takeout",
    });

    expect(result.state).toBe("completed");
    expect(host.listCalls).toEqual([["C:\\takeout", 0, 0]]);
  });
});
