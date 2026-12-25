import { describe, expect, it } from "vitest";
import {
  GOOGLE_SIDECAR_SUFFIX,
  isGoogleExport,
  matchGoogleSidecars,
  parseGoogleSidecar,
} from "./google";

describe("isGoogleExport", () => {
  it("detects the Takeout/Google Photos structure", () => {
    expect(
      isGoogleExport([
        "C:\\takeout\\Takeout\\Google Photos\\Photos from 2024\\IMG_0001.jpg",
      ]),
    ).toBe(true);
  });

  it("rejects unrelated photo folders", () => {
    expect(isGoogleExport(["C:\\Pictures\\IMG_0001.jpg"])).toBe(false);
  });
});

describe("matchGoogleSidecars", () => {
  it("matches the current suffix and preserves media filename case", () => {
    const files = [
      { path: "C:\\Takeout\\Google Photos\\a\\IMG_0001.JPG" },
      { path: `C:\\Takeout\\Google Photos\\a\\IMG_0001.JPG${GOOGLE_SIDECAR_SUFFIX}` },
    ];
    const matches = matchGoogleSidecars(files);
    expect(matches.get("C:\\Takeout\\Google Photos\\a\\IMG_0001.JPG")).toBe(
      `C:\\Takeout\\Google Photos\\a\\IMG_0001.JPG${GOOGLE_SIDECAR_SUFFIX}`,
    );
  });

  it("ignores sidecars without a media file", () => {
    const files = [{ path: `x.jpg${GOOGLE_SIDECAR_SUFFIX}` }];
    expect(matchGoogleSidecars(files).size).toBe(0);
  });

  it("matches video sidecars", () => {
    const files = [
      { path: "C:\\Takeout\\Google Photos\\v\\VID_0001.mp4" },
      { path: `C:\\Takeout\\Google Photos\\v\\VID_0001.mp4${GOOGLE_SIDECAR_SUFFIX}` },
    ];
    expect(matchGoogleSidecars(files).size).toBe(1);
  });
});

describe("parseGoogleSidecar", () => {
  it("normalizes present capture time, description, and GPS", () => {
    const meta = parseGoogleSidecar(
      JSON.stringify({
        title: "IMG_0001.jpg",
        description: "Anna and Maria on the lake",
        photoTakenTime: { timestamp: "1713426546", formatted: "..." },
        geoData: { latitude: 1.3020083, longitude: 103.8840333, altitude: 5.2 },
        geoDataExif: { latitude: 1.3020083, longitude: 103.8840333, altitude: 5.2 },
        people: [{ name: "Anna" }, { name: "Maria" }],
      }),
    );

    expect(meta.captureTime).toEqual({
      state: "present",
      value: new Date(1713426546 * 1000),
    });
    expect(meta.description).toEqual({
      state: "present",
      value: "Anna and Maria on the lake",
    });
    expect(meta.gps).toEqual({
      state: "present",
      value: { latitude: 1.3020083, longitude: 103.8840333, altitude: 5.2 },
    });
  });

  it("maps an empty description to the empty state", () => {
    const meta = parseGoogleSidecar(
      JSON.stringify({ description: "", photoTakenTime: { timestamp: "1" } }),
    );
    expect(meta.description.state).toBe("empty");
  });

  it("maps fully zero geoData to absent (no change)", () => {
    const meta = parseGoogleSidecar(
      JSON.stringify({
        geoData: { latitude: 0, longitude: 0, altitude: 0, latitudeSpan: 0, longitudeSpan: 0 },
      }),
    );
    expect(meta.gps.state).toBe("absent");
  });

  it("preserves a negative altitude", () => {
    const meta = parseGoogleSidecar(
      JSON.stringify({ geoData: { latitude: 33.7, longitude: -118.1, altitude: -9.786 } }),
    );
    expect(meta.gps).toEqual({
      state: "present",
      value: { latitude: 33.7, longitude: -118.1, altitude: -9.786 },
    });
  });

  it("maps missing capture time to absent", () => {
    const meta = parseGoogleSidecar(JSON.stringify({ description: "x" }));
    expect(meta.captureTime.state).toBe("absent");
  });

  it("maps malformed JSON to unsupported", () => {
    const meta = parseGoogleSidecar("{not json");
    expect(meta.captureTime.state).toBe("unsupported");
    expect(meta.description.state).toBe("unsupported");
    expect(meta.gps.state).toBe("unsupported");
  });
});
