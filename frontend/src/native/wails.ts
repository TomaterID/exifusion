/**
 * native/wails — production adapter over the Wails-generated bindings.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * `wails dev`/`wails build` regenerate the wailsjs/ modules; this class calls
 * the same underlying `window.go.main.App` object that those bindings wrap.
 */

import type {
  EnvInfo,
  ExecResult,
  FilePage,
  NativeHost,
  StatInfo,
} from "./types";

// Shape of the generated Wails v2 bindings for the App struct in app.go.
interface WailsBoundApp {
  GetEnv(): Promise<EnvInfo>;
  ListFiles(dir: string, offset: number, limit: number): Promise<FilePage>;
  ReadTextFile(path: string): Promise<string>;
  WriteTextFile(path: string, content: string): Promise<void>;
  Stat(path: string): Promise<StatInfo>;
  CopyFile(src: string, dst: string): Promise<void>;
  MoveFile(src: string, dst: string): Promise<void>;
  DeleteFile(path: string): Promise<void>;
  ExifToolExec(args: string[]): Promise<ExecResult>;
  ExifToolCancel(): Promise<boolean>;
  SelectDirectory(): Promise<string>;
  OpenPath(path: string): Promise<void>;
  Quit(): Promise<void>;
}

declare global {
  interface Window {
    go?: {
      main?: {
        App?: WailsBoundApp;
      };
    };
  }
}

/**
 * Real adapter over the Wails-generated bindings. `wails dev` / `wails build`
 * regenerate the `wailsjs/` modules; this class calls the same underlying
 * `window.go.main.App` object.
 */
export class WailsNativeHost implements NativeHost {
  private get app(): WailsBoundApp {
    const app = window.go?.main?.App;
    if (!app) {
      throw new Error("Wails bindings are not available");
    }
    return app;
  }

  getEnv(): Promise<EnvInfo> {
    return this.app.GetEnv();
  }

  listFiles(dir: string, offset = 0, limit = 0): Promise<FilePage> {
    return this.app.ListFiles(dir, offset, limit);
  }

  readTextFile(path: string): Promise<string> {
    return this.app.ReadTextFile(path);
  }

  writeTextFile(path: string, content: string): Promise<void> {
    return this.app.WriteTextFile(path, content);
  }

  stat(path: string): Promise<StatInfo> {
    return this.app.Stat(path);
  }

  copyFile(src: string, dst: string): Promise<void> {
    return this.app.CopyFile(src, dst);
  }

  moveFile(src: string, dst: string): Promise<void> {
    return this.app.MoveFile(src, dst);
  }

  deleteFile(path: string): Promise<void> {
    return this.app.DeleteFile(path);
  }

  exifToolExec(args: string[]): Promise<ExecResult> {
    return this.app.ExifToolExec(args);
  }

  exifToolCancel(): Promise<boolean> {
    return this.app.ExifToolCancel();
  }

  selectDirectory(): Promise<string> {
    return this.app.SelectDirectory();
  }

  openPath(path: string): Promise<void> {
    return this.app.OpenPath(path);
  }

  quit(): Promise<void> {
    return this.app.Quit();
  }
}
