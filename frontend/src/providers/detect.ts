/**
 * providers/detect — provider detection entry point.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 */

import type { ProviderId } from "../model/types";
import { isGoogleExport } from "./google";

/**
 * Detects the provider from a flat list of paths. Only Google is implemented
 * until real Facebook/iCloud fixtures are committed.
 */
export function detectProvider(paths: string[]): ProviderId | null {
  if (isGoogleExport(paths)) {
    return "google";
  }
  return null;
}
