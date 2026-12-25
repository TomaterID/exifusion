/**
 * app/report — plain-text report rendering for the processing result.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 */

import type { WorkflowResult } from "./workflow";

/** Renders the final human-readable report as UTF-8 text. */
export function formatReport(
  result: WorkflowResult,
  exportRoot: string,
  exifVersion: string,
  generatedAt: Date,
): string {
  const lines: string[] = [
    "Exifusion report",
    `Generated: ${generatedAt.toISOString()}`,
    `ExifTool: ${exifVersion || "unknown"}`,
    `Export folder: ${exportRoot}`,
    `Provider: ${result.provider ?? "unknown"}`,
    "",
    `Total media: ${result.total}`,
    `Restored: ${result.ok}`,
    `Skipped (nothing to restore): ${result.skipped}`,
    `Errors: ${result.errors}`,
    `Cancelled: ${result.cancelled}`,
    "",
    "Files:",
  ];

  for (const item of result.items) {
    const suffix = item.message ? ` — ${item.message}` : "";
    lines.push(`${item.status.toUpperCase().padEnd(9)} ${item.path}${suffix}`);
  }
  return lines.join("\r\n") + "\r\n";
}
