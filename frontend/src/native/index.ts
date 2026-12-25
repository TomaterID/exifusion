/**
 * native — public entry point of the native layer.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 */

import type { NativeHost } from "./types";
import { WailsNativeHost } from "./wails";

export type { NativeHost } from "./types";
export type { EnvInfo, ExecResult, FileEntry, FilePage, StatInfo } from "./types";

/**
 * Creates the production native host. Tests construct their own fake
 * NativeHost instead of touching Wails.
 */
export function createNativeHost(): NativeHost {
  return new WailsNativeHost();
}
