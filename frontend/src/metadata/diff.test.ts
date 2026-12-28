import { describe, expect, it } from "vitest";
import {
  parseCurrentPhotoState,
  photoNeedsWrite,
  videoNeedsWrite,
  type CurrentPhotoState,
} from "./diff";
import {
  formatExifDateTime,
  localOffsetMinutes,
  type ExistingPhotoMetadata,
  type PhotoWriteRequest,
} from "./policy";

const capture = new Date(Date.UTC(2024, 3, 18, 7, 49, 6));
const now = new Date(Date.UTC(2026, 11, 22, 12, 0, 0, 123));

const baseExisting: ExistingPhotoMetadata = {
  hasXmp: false,
  hasSubSecTimeOriginal: false,
  hasTimeZoneOffset: false,
  hasFullGpsTimestampPair: false,
  hasXPTitle: false,
  offsetTimeOriginal: "+03:00",
};

function req(overrides: Partial<PhotoWriteRequest> = {}): PhotoWriteRequest {
  return {
    filePath: "p.jpg",
    family: "jpeg",
    captureTime: capture,
    existing: baseExisting,
    description: { state: "absent" },
    gps: { state: "absent" },
    now,
    ...overrides,
  };
}

function matchedState(overrides: Partial<CurrentPhotoState> = {}): CurrentPhotoState {
  return {
    dateTimeOriginal: "2024:04:18 10:49:06",
    offsetTimeOriginal: "+03:00",
    hasXmpGps: false,
    ...overrides,
  };
}

describe("photoNeedsWrite", () => {
  it("returns false when the primary fields already match", () => {
    expect(photoNeedsWrite(req(), matchedState())).toBe(false);
  });

  it("returns true when the capture date differs", () => {
    expect(photoNeedsWrite(req(), matchedState({ dateTimeOriginal: "1990:01:01 00:00:00" }))).toBe(true);
  });

  it("returns true when the offset differs", () => {
    expect(photoNeedsWrite(req(), matchedState({ offsetTimeOriginal: "+05:00" }))).toBe(true);
  });

  it("does not trigger on ride-along cleanups", () => {
    // Subseconds, legacy TimeZoneOffset, GPS timestamp pairs, and XMP date sync
    // are applied only when a primary field forces a write, never on their own.
    expect(photoNeedsWrite(req({ existing: { ...baseExisting, hasSubSecTimeOriginal: true } }), matchedState())).toBe(false);
  });

  it("returns true when GPS is absent, differs, or leaves an XMP conflict", () => {
    const r = req({ gps: { state: "present", value: { latitude: 1.3020083, longitude: 103.8840333, altitude: 5.208343505859375 } } });
    expect(photoNeedsWrite(r, matchedState())).toBe(true);
    expect(
      photoNeedsWrite(r, matchedState({
        gps: { latitude: 1.3020083, longitude: 103.8840333, altitude: 5.208343498 },
      })),
    ).toBe(false);
    expect(
      photoNeedsWrite(r, matchedState({
        gps: { latitude: 1.3020083, longitude: 103.8840333, altitude: 5.208343498 },
        hasXmpGps: true,
      })),
    ).toBe(true);
  });

  it("ignores an existing altitude when the desired GPS has none", () => {
    const r = req({ gps: { state: "present", value: { latitude: 12.345678, longitude: -98.765432 } } });
    expect(
      photoNeedsWrite(r, matchedState({
        gps: { latitude: 12.345678, longitude: -98.765432, altitude: 123.45 },
      })),
    ).toBe(false);
    expect(
      photoNeedsWrite(r, matchedState({
        gps: { latitude: 12.345678, longitude: -98.765432 },
      })),
    ).toBe(false);
  });

  it("returns true when a non-empty description does not match", () => {
    const r = req({ description: { state: "present", value: "Hello" } });
    expect(photoNeedsWrite(r, matchedState({ imageDescription: "Hello", xmpTitle: "Hello", xmpDescription: "Hello" }))).toBe(false);
    expect(photoNeedsWrite(r, matchedState({ imageDescription: "Old", xmpTitle: "Hello", xmpDescription: "Hello" }))).toBe(true);
  });

  it("compares long descriptions against Comment fields", () => {
    const long = "z".repeat(101);
    const r = req({ description: { state: "present", value: long } });
    expect(photoNeedsWrite(r, matchedState({ xpComment: long, xmpAcdseeNotes: long }))).toBe(false);
    expect(photoNeedsWrite(r, matchedState({ xpComment: "short", xmpAcdseeNotes: long }))).toBe(true);
  });

  it("does not require a write for an empty description", () => {
    expect(photoNeedsWrite(req({ description: { state: "empty" } }), matchedState({ imageDescription: "KEEP" }))).toBe(false);
  });
});

describe("videoNeedsWrite", () => {
  const wall = formatExifDateTime(capture, localOffsetMinutes(capture));

  it("skips when the Apple key date already matches, even if QuickTime differs", () => {
    expect(
      videoNeedsWrite(
        { filePath: "v.mp4", captureTime: capture },
        { keysCreationDate: `${wall}+03:00`, quickTimeCreateDate: "0000:00:00 00:00:00" },
      ),
    ).toBe(false);
  });

  it("skips when the Apple key is absent but the QuickTime date matches", () => {
    expect(
      videoNeedsWrite(
        { filePath: "v.mp4", captureTime: capture },
        { quickTimeCreateDate: wall },
      ),
    ).toBe(false);
  });

  it("returns true when neither date matches", () => {
    expect(
      videoNeedsWrite(
        { filePath: "v.mp4", captureTime: capture },
        { quickTimeCreateDate: "0000:00:00 00:00:00" },
      ),
    ).toBe(true);
  });
});

describe("parseCurrentPhotoState", () => {
  it("extracts date, GPS, title, and comment fields from ExifTool JSON", () => {
    const state = parseCurrentPhotoState(
      JSON.stringify([
        {
          "ExifIFD:DateTimeOriginal": "2024:04:18 10:49:06",
          "ExifIFD:OffsetTimeOriginal": "+03:00",
          "GPS:GPSLatitude": 1.3020083,
          "GPS:GPSLongitude": 103.8840333,
          "Composite:GPSAltitude": 5.208343498,
          "IFD0:ImageDescription": "Hello",
          "XMP-dc:Title": "Hello",
          "IFD0:XPComment": "Note",
          "XMP-acdsee:Notes": "Note",
          "PNG:Description": "D",
        },
      ]),
    );
    expect(state.dateTimeOriginal).toBe("2024:04:18 10:49:06");
    expect(state.gps?.latitude).toBeCloseTo(1.3020083);
    expect(state.imageDescription).toBe("Hello");
    expect(state.xpComment).toBe("Note");
    expect(state.xmpAcdseeNotes).toBe("Note");
    expect(state.pngDescription).toBe("D");
  });
});
