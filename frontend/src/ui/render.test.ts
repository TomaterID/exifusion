import { describe, expect, it } from "vitest";
import { estimateEta, formatEta } from "./render";

describe("formatEta", () => {
  it("formats sub-minute durations", () => {
    expect(formatEta(30_000)).toBe("less than a minute left");
    expect(formatEta(0)).toBe("less than a minute left");
  });

  it("formats minute-scale durations", () => {
    expect(formatEta(60_000)).toBe("~1 min left");
    expect(formatEta(150_000)).toBe("~2 min 30 s left");
    expect(formatEta(3_600_000)).toBe("~60 min left");
  });
});

describe("estimateEta", () => {
  it("returns null before there is progress to extrapolate", () => {
    expect(estimateEta(0, 5, 10)).toBeNull();
    expect(estimateEta(1000, 0, 10, 5000)).toBeNull();
    expect(estimateEta(1000, 10, 10, 5000)).toBeNull();
  });

  it("scales the per-item average over the remaining items", () => {
    // 10 s elapsed for 1 done item => 10 s each; 9 remaining => ~1 min 30 s.
    expect(estimateEta(500, 1, 10, 10_500)).toBe("~1 min 30 s left");
  });
});
