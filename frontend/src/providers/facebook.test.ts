import { describe, expect, it } from "vitest";
import type { FileEntry } from "../native/types";
import {
  facebookJsonPaths,
  fixMojibake,
  isFacebookExport,
  matchFacebookMedia,
  mergeEntries,
  parseFacebookJson,
} from "./facebook";

const MEDIA = "your_facebook_activity/posts/media";

function file(path: string): FileEntry {
  return { path, name: path.split("/").pop() ?? path, isDir: false, size: 0, modTimeMs: 0 };
}

describe("isFacebookExport", () => {
  it("detects the your_facebook_activity directory", () => {
    expect(isFacebookExport(["C:\\export\\your_facebook_activity\\posts\\x.json"])).toBe(true);
  });

  it("detects the your_activity_across_facebook root", () => {
    expect(isFacebookExport(["C:\\export\\your_activity_across_facebook\\posts\\x.json"])).toBe(true);
  });

  it("rejects unrelated folders", () => {
    expect(isFacebookExport(["C:\\export\\Takeout\\Google Photos\\x.jpg"])).toBe(false);
  });
});

describe("facebookJsonPaths", () => {
  it("selects only the media metadata JSONs under posts/", () => {
    const files = [
      file("C:\\e\\your_facebook_activity\\posts\\album\\0.json"),
      file("C:\\e\\your_facebook_activity\\posts\\your_uncategorized_photos.json"),
      file("C:\\e\\your_facebook_activity\\posts\\your_videos.json"),
      file("C:\\e\\your_facebook_activity\\posts\\your_posts__check_ins__photos_and_videos_1.json"),
      file("C:\\e\\your_facebook_activity\\posts\\check-ins.json"),
      file("C:\\e\\your_facebook_activity\\messages\\inbox\\x\\message_1.json"),
    ];
    const paths = facebookJsonPaths(files);
    expect(paths).toHaveLength(4);
    expect(paths.every((p) => p.includes("posts"))).toBe(true);
    expect(paths.some((p) => p.endsWith("check-ins.json"))).toBe(false);
  });

  it("selects metadata JSONs under the second current root", () => {
    const files = [
      file("C:\\e\\your_activity_across_facebook\\posts\\album\\0.json"),
      file("C:\\e\\your_activity_across_facebook\\posts\\your_uncategorized_photos.json"),
      file("C:\\e\\your_activity_across_facebook\\posts\\your_videos.json"),
      file("C:\\e\\your_activity_across_facebook\\posts\\your_posts__check_ins__photos_and_videos_1.json"),
    ];
    expect(facebookJsonPaths(files)).toHaveLength(4);
  });
});

describe("parseFacebookJson", () => {
  it("does not parse the newer 'label' + 'media' album shape", () => {
    const entries = parseFacebookJson(
      JSON.stringify({
        name: "Світлини",
        label: "\u00d0\u00a1\u00d0\u00b2\u00d1\u0096\u00d1\u0082\u00d0\u00bb\u00d0\u00b8\u00d0\u00bd\u00d0\u00b0",
        media: [
          {
            uri: `${MEDIA}/Svitlini_102015907656793/1656418632216505.jpg`,
            creation_timestamp: 1774810539,
            title: "\u00d0\u00a1\u00d0\u00b2\u00d1\u0096\u00d1\u0082\u00d0\u00bb\u00d0\u00b8\u00d0\u00bd\u00d0\u00b8",
            description:
              "\u00f0\u009f\u0092\u00be \u00d0\u00af\u00d0\u00ba \u00d0\u00bf\u00d0\u00b5\u00d1\u0080\u00d0\u00b5\u00d0\u00b2\u00d1\u0096\u00d1\u0080\u00d0\u00b8\u00d1\u0082\u00d0\u00b8 SSD",
          },
        ],
      }),
    );
    // The parser only reads "photos" / "other_photos_v2" / "videos_v2" /
    // "cover_photo", so this newer shape is currently ignored.
    expect(entries).toHaveLength(0);
  });

  it("parses an album with photos and a cover photo", () => {
    const entries = parseFacebookJson(
      JSON.stringify({
        name: "Album One",
        photos: [
          {
            uri: `${MEDIA}/album_a/101.jpg`,
            creation_timestamp: 1700000000,
            description: "\u00d0\u0097\u00d0\u00b8\u00d0\u00bc\u00d0\u00bd\u00d0\u00b8\u00d0\u00b5",
          },
          { uri: `${MEDIA}/album_a/202.avif`, creation_timestamp: 1700001000, description: "" },
        ],
        cover_photo: { uri: `${MEDIA}/album_a/101.jpg`, creation_timestamp: 1700000000 },
      }),
    );
    expect(entries).toHaveLength(3);
    expect(entries[0].description).toBe("Зимние");
    expect(entries[0].captureTime).toEqual(new Date(1700000000 * 1000));
    expect(entries[1].kind).toBe("photo");
  });

  it("parses other_photos_v2 with a taken timestamp", () => {
    const entries = parseFacebookJson(
      JSON.stringify({
        other_photos_v2: [
          {
            uri: `${MEDIA}/your_posts/303.jpg`,
            creation_timestamp: 1700002000,
            media_metadata: { photo_metadata: { exif_data: [{ taken_timestamp: 1699999000 }] } },
          },
        ],
      }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].captureTime).toEqual(new Date(1699999000 * 1000));
  });

  it("parses videos_v2 with a caption", () => {
    const entries = parseFacebookJson(
      JSON.stringify({
        videos_v2: [
          {
            uri: `${MEDIA}/videos/404.mp4`,
            creation_timestamp: 1700003000,
            description: "\u00d0\u0094\u00d0\u00b5\u00d0\u00bd\u00d1\u008c",
          },
        ],
      }),
    );
    expect(entries[0].kind).toBe("video");
    expect(entries[0].description).toBe("День");
  });

  it("parses the posts timeline media attachments", () => {
    const entries = parseFacebookJson(
      JSON.stringify([
        {
          timestamp: 1699998000,
          attachments: [
            {
              data: [
                {
                  media: {
                    uri: `${MEDIA}/album_a/101.jpg`,
                    creation_timestamp: 1700000000,
                    media_metadata: { photo_metadata: { exif_data: [{ taken_timestamp: 1699998000 }] } },
                    title: "\u00d0\u00a4\u00d0\u00be\u00d1\u0082\u00d0\u00be",
                  },
                },
              ],
            },
          ],
          data: [{}],
          title: "Андрей добавил новое фото.",
        },
      ]),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].captureTime).toEqual(new Date(1699998000 * 1000));
  });

  it("extracts GPS from the exact photo exif_data[0] path", () => {
    const entries = parseFacebookJson(
      JSON.stringify({
        other_photos_v2: [
          {
            uri: `${MEDIA}/your_posts/303.jpg`,
            creation_timestamp: 1700002000,
            media_metadata: {
              photo_metadata: {
                exif_data: [{ taken_timestamp: 1699999000, latitude: 12.345678, longitude: -98.765432 }],
              },
            },
          },
        ],
      }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].gps).toEqual({ latitude: 12.345678, longitude: -98.765432 });
    expect(entries[0].gps).not.toHaveProperty("altitude");
  });

  it("rejects out-of-range or non-numeric Facebook GPS", () => {
    const invalid = [
      { latitude: 91, longitude: 0 },
      { latitude: -91, longitude: 0 },
      { latitude: 0, longitude: 181 },
      { latitude: 0, longitude: -181 },
      { latitude: "12", longitude: 34 },
      { latitude: 12, longitude: "34" },
      { latitude: NaN, longitude: 0 },
      { latitude: Infinity, longitude: 0 },
    ];
    for (const gps of invalid) {
      const entries = parseFacebookJson(
        JSON.stringify({
          other_photos_v2: [
            {
              uri: `${MEDIA}/your_posts/303.jpg`,
              media_metadata: { photo_metadata: { exif_data: [{ taken_timestamp: 1, ...gps }] } },
            },
          ],
        }),
      );
      expect(entries[0].gps).toBeUndefined();
    }
  });

  it("treats a partial GPS pair as absent", () => {
    const latOnly = parseFacebookJson(
      JSON.stringify({
        other_photos_v2: [
          {
            uri: `${MEDIA}/your_posts/303.jpg`,
            media_metadata: { photo_metadata: { exif_data: [{ taken_timestamp: 1, latitude: 12.345678 }] } },
          },
        ],
      }),
    );
    expect(latOnly[0].gps).toBeUndefined();

    const lonOnly = parseFacebookJson(
      JSON.stringify({
        other_photos_v2: [
          {
            uri: `${MEDIA}/your_posts/303.jpg`,
            media_metadata: { photo_metadata: { exif_data: [{ taken_timestamp: 1, longitude: -98.765432 }] } },
          },
        ],
      }),
    );
    expect(lonOnly[0].gps).toBeUndefined();
  });

  it("keeps (0,0) as a valid Facebook GPS pair", () => {
    const entries = parseFacebookJson(
      JSON.stringify({
        other_photos_v2: [
          {
            uri: `${MEDIA}/your_posts/303.jpg`,
            media_metadata: { photo_metadata: { exif_data: [{ taken_timestamp: 1, latitude: 0, longitude: 0 }] } },
          },
        ],
      }),
    );
    expect(entries[0].gps).toEqual({ latitude: 0, longitude: 0 });
  });
});

describe("mergeEntries", () => {
  it("fills capture time from one JSON and caption from another", () => {
    const merged = mergeEntries([
      {
        uri: `${MEDIA}/album_a/101.jpg`,
        kind: "photo",
        captureTime: new Date(1700000000 * 1000),
        description: "Зимние забавы",
      },
      {
        uri: `${MEDIA}/album_a/101.jpg`,
        kind: "photo",
        captureTime: new Date(1699998000 * 1000),
      },
    ]);
    const entry = merged.get(`${MEDIA}/album_a/101.jpg`.toLowerCase())!;
    expect(entry.description).toBe("Зимние забавы");
    expect(entry.captureTime).toEqual(new Date(1700000000 * 1000));
  });

  it("fills GPS from the richer duplicate", () => {
    const merged = mergeEntries([
      { uri: `${MEDIA}/album_a/101.jpg`, kind: "photo" },
      { uri: `${MEDIA}/album_a/101.jpg`, kind: "photo", gps: { latitude: 1.5, longitude: 2.5 } },
    ]);
    expect(merged.get(`${MEDIA}/album_a/101.jpg`.toLowerCase())!.gps).toEqual({
      latitude: 1.5,
      longitude: 2.5,
    });
  });
});

describe("fixMojibake", () => {
  it("repairs UTF-8 read as Latin-1", () => {
    expect(fixMojibake("\u00d0\u0097\u00d0\u00b8\u00d0\u00bc\u00d0\u00bd\u00d0\u00b8\u00d0\u00b5")).toBe("Зимние");
  });

  it("repairs a Ukrainian caption with an emoji", () => {
    const mojibake =
      "\u00f0\u009f\u0092\u00be \u00d0\u00af\u00d0\u00ba \u00d0\u00bf\u00d0\u00b5\u00d1\u0080\u00d0\u00b5\u00d0\u00b2\u00d1\u0096\u00d1\u0080\u00d0\u00b8\u00d1\u0082\u00d0\u00b8";
    expect(fixMojibake(mojibake)).toBe("💾 Як перевірити");
  });

  it("repairs a Ukrainian title", () => {
    expect(fixMojibake("\u00d0\u00a1\u00d0\u00b2\u00d1\u0096\u00d1\u0082\u00d0\u00bb\u00d0\u00b8\u00d0\u00bd\u00d0\u00b8")).toBe("Світлини");
  });

  it("leaves already-proper Unicode and plain ASCII untouched", () => {
    expect(fixMojibake("Зимние")).toBe("Зимние");
    expect(fixMojibake("hello")).toBe("hello");
  });

  it("leaves an invalid byte sequence untouched", () => {
    // 0xE9 alone is not valid UTF-8, so the Latin-1 round trip must not apply.
    expect(fixMojibake("\u00e9")).toBe("\u00e9");
  });
});

describe("matchFacebookMedia", () => {
  it("matches jpg, avif, and mp4 media by uri and attaches metadata", () => {
    const entries = mergeEntries([
      {
        uri: `${MEDIA}/album_a/101.jpg`,
        kind: "photo",
        captureTime: new Date(1700000000 * 1000),
        description: "Зимние забавы",
      },
      { uri: `${MEDIA}/album_a/202.avif`, kind: "photo", captureTime: new Date(1700001000 * 1000), description: "" },
      { uri: `${MEDIA}/videos/404.mp4`, kind: "video", captureTime: new Date(1700003000 * 1000), description: "День" },
    ]);
    const jobs = matchFacebookMedia(
      [
        file(`C:\\export\\${MEDIA}/album_a/101.jpg`),
        file(`C:\\export\\${MEDIA}/album_a/202.avif`),
        file(`C:\\export\\${MEDIA}/videos/404.mp4`),
        file(`C:\\export\\${MEDIA}/unrelated/999.jpg`),
      ],
      entries,
    );
    expect(jobs).toHaveLength(3);
    expect(jobs.map((j) => j.provider)).toEqual(["facebook", "facebook", "facebook"]);
    expect(jobs[0].metadata?.description).toEqual({ state: "present", value: "Зимние забавы" });
    expect(jobs[1].metadata?.description).toEqual({ state: "empty" });
    expect(jobs[2].kind).toBe("video");
  });

  it("attaches Facebook GPS without altitude", () => {
    const entries = mergeEntries([
      {
        uri: `${MEDIA}/your_posts/303.jpg`,
        kind: "photo",
        captureTime: new Date(1699999000 * 1000),
        gps: { latitude: 12.345678, longitude: -98.765432 },
      },
    ]);
    const jobs = matchFacebookMedia([file(`C:\\export\\${MEDIA}/your_posts/303.jpg`)], entries);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].metadata?.gps).toEqual({
      state: "present",
      value: { latitude: 12.345678, longitude: -98.765432 },
    });
  });
});
