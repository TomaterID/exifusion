/**
 * native/listing — recursive file listing helper.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 */

import type { FileEntry, NativeHost } from "./types";

/**
 * Returns the full recursive listing of dir in a single call. The bridge
 * documents limit <= 0 as "no cap", so the whole listing arrives as one page.
 */
export async function listAllFiles(
  host: NativeHost,
  dir: string,
): Promise<FileEntry[]> {
  const page = await host.listFiles(dir, 0, 0);
  return page.items;
}
