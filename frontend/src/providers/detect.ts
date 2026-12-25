/**
 * providers/detect — provider detection entry point.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 */

import type { ProviderId } from "../model/types";
import { isGoogleExport } from "./google";
import { isFacebookExport } from "./facebook";

/**
 * Detects the provider from a flat list of paths. Google and Facebook are
 * implemented; iCloud is not until a real export is committed.
 */
export function detectProvider(paths: string[]): ProviderId | null {
  if (isGoogleExport(paths)) {
    return "google";
  }
  if (isFacebookExport(paths)) {
    return "facebook";
  }
  return null;
}
