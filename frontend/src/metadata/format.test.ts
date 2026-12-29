import { describe, expect, it } from "vitest";
import {
  canonicalExtension,
  extensionCompatible,
  familyOf,
  parseRealFormat,
} from "./format";

describe("parseRealFormat", () => {
  it("reads FileTypeExtension case-insensitively", () => {
    expect(parseRealFormat(JSON.stringify([{ "File:FileTypeExtension": "jpg" }]))).toBe("jpeg");
    expect(parseRealFormat(JSON.stringify([{ "File:FileTypeExtension": "WEBP" }]))).toBe("webp");
    expect(parseRealFormat(JSON.stringify([{ "File:FileTypeExtension": "avif" }]))).toBe("avif");
    expect(parseRealFormat(JSON.stringify([{ "File:FileTypeExtension": "mov" }]))).toBe("quicktime");
  });

  it("falls back to FileType when the extension is missing", () => {
    expect(parseRealFormat(JSON.stringify([{ "File:FileType": "JPEG" }]))).toBe("jpeg");
    expect(parseRealFormat(JSON.stringify([{ "File:FileType": "HEIC" }]))).toBe("heic");
    expect(parseRealFormat(JSON.stringify([{ "File:FileType": "TIFF" }]))).toBe("tiff");
  });

  it("returns null for unrecognized or invalid output", () => {
    expect(parseRealFormat("not json")).toBeNull();
    expect(parseRealFormat(JSON.stringify([{ "File:FileType": "txt" }]))).toBeNull();
    expect(parseRealFormat("[]")).toBeNull();
  });
});

describe("familyOf", () => {
  it("maps AVIF to the HEIC family and keeps quicktime as video", () => {
    expect(familyOf("avif")).toBe("heic");
    expect(familyOf("heic")).toBe("heic");
    expect(familyOf("jpeg")).toBe("jpeg");
    expect(familyOf("webp")).toBe("webp");
    expect(familyOf("quicktime")).toBe("quicktime");
  });
});

describe("canonicalExtension", () => {
  it("returns a real extension for every format", () => {
    expect(canonicalExtension("jpeg")).toBe(".jpg");
    expect(canonicalExtension("png")).toBe(".png");
    expect(canonicalExtension("tiff")).toBe(".tif");
    expect(canonicalExtension("webp")).toBe(".webp");
    expect(canonicalExtension("heic")).toBe(".heic");
    expect(canonicalExtension("avif")).toBe(".avif");
    expect(canonicalExtension("quicktime")).toBe(".mp4");
  });
});

describe("extensionCompatible", () => {
  it("accepts compatible extensions", () => {
    expect(extensionCompatible("p.jpg", "jpeg")).toBe(true);
    expect(extensionCompatible("p.JPEG", "jpeg")).toBe(true);
    expect(extensionCompatible("p.avif", "avif")).toBe(true);
    expect(extensionCompatible("p.tiff", "tiff")).toBe(true);
  });

  it("rejects mislabeled extensions", () => {
    expect(extensionCompatible("p.webp", "jpeg")).toBe(false);
    expect(extensionCompatible("p.avif", "jpeg")).toBe(false);
    expect(extensionCompatible("p.jpg", "webp")).toBe(false);
    expect(extensionCompatible("p.png", "tiff")).toBe(false);
  });
});
