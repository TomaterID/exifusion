/**
 * native/listing — pagination helper for the recursive file listing.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 */

import type { FileEntry, NativeHost } from "./types";

const PAGE_SIZE = 512;

/**
 * Drains the paginated recursive listing into a single array. The batching is
 * an implementation detail of the bridge; callers see a flat list.
 */
export async function listAllFiles(
  host: NativeHost,
  dir: string,
): Promise<FileEntry[]> {
  const out: FileEntry[] = [];
  let offset = 0;
  for (;;) {
    const page = await host.listFiles(dir, offset, PAGE_SIZE);
    out.push(...page.items);
    if (page.done) {
      return out;
    }
    offset = page.next;
  }
}
