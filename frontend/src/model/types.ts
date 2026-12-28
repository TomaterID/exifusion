/**
 * model/types — provider-neutral domain model.
 *
 * Copyright (c) 2026 Andrey Isaev. MIT License (see LICENSE).
 *
 * Shared by providers, metadata policy, and workflow. Provider and metadata
 * modules must not import DOM or native bindings, so these types carry no
 * UI or I/O concerns.
 */

export type ProviderId = "google" | "facebook" | "icloud";

/**
 * A value state distinguishes:
 *   absent      — the provider never supplied a value;
 *   empty       — the provider supplied an empty value meaning "no change";
 *   present     — a concrete value to apply;
 *   unsupported — a value we cannot faithfully normalize yet.
 */
export type FieldState = "absent" | "empty" | "present" | "unsupported";

export type Field<T> =
  | { state: "absent" }
  | { state: "empty" }
  | { state: "present"; value: T }
  | { state: "unsupported"; raw?: unknown };

export interface GpsData {
  latitude: number;
  longitude: number;
  /** Optional: Google supplies it (including 0 and negative); Facebook never does. */
  altitude?: number;
}

export interface NormalizedMetadata {
  /** Instant represented by the provider timestamp (UTC seconds). */
  captureTime: Field<Date>;
  description: Field<string>;
  gps: Field<GpsData>;
}

export type MediaKind = "photo" | "video";

export interface MediaFile {
  path: string;
  provider: ProviderId;
  kind: MediaKind;
  /** Google: the per-media sidecar JSON next to the media. */
  sidecarPath?: string;
  /** Facebook: metadata pre-parsed from the merged export JSONs. */
  metadata?: NormalizedMetadata;
}

/** Shortcut for a present value. */
export function present<T>(value: T): Field<T> {
  return { state: "present", value };
}

/** Shortcut for an absent value. */
export function absent<T>(): Field<T> {
  return { state: "absent" };
}
