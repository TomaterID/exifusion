/**
 * native/types — provider-neutral DTOs and the NativeHost boundary contract.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * These shapes mirror the Go bridge (internal/bridge/dto.go). Only this
 * directory may talk to Go; every other module depends on the NativeHost
 * interface so it can be tested with a fake host.
 */

export interface EnvInfo {
  args: string[];
  executableDir: string;
  platform: string;
}

export interface FileEntry {
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  modTimeMs: number;
}

export interface FilePage {
  items: FileEntry[];
  next: number;
  done: boolean;
}

export interface StatInfo {
  exists: boolean;
  isDir: boolean;
  size: number;
  modTimeMs: number;
}

export interface ExecResult {
  /** -1 means the operation was cancelled. */
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * The generic native host boundary. All business logic lives above this
 * interface; the implementations only translate calls to the Wails bindings.
 */
export interface NativeHost {
  getEnv(): Promise<EnvInfo>;
  listFiles(dir: string, offset?: number, limit?: number): Promise<FilePage>;
  readTextFile(path: string): Promise<string>;
  writeTextFile(path: string, content: string): Promise<void>;
  stat(path: string): Promise<StatInfo>;
  copyFile(src: string, dst: string): Promise<void>;
  moveFile(src: string, dst: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
  exifToolExec(args: string[]): Promise<ExecResult>;
  exifToolCancel(): Promise<boolean>;
  selectDirectory(): Promise<string>;
  openPath(path: string): Promise<void>;
  quit(): Promise<void>;
}
