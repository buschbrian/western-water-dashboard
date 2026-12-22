import { describe, expect, it } from "vitest";
import { drainageLabel, formatDate, relativeWaterChange } from "./format";

describe("the drainage label the axis shows", () => {
  it("puts the states after the name", () => {
    expect(drainageLabel("Kootenai", ["ID", "MT"])).toBe("Kootenai (ID, MT)");
  });

  it("shows a bare name when no state is left", () => {
    /* Nine subbasins hold no United States ground, and an empty bracket
     * after a name says nothing a reader can use. */
    expect(drainageLabel("Kootenai", [])).toBe("Kootenai");
    expect(drainageLabel("Kootenai")).toBe("Kootenai");
  });

  it("leaves every other chart's labels alone", () => {
    /* Reservoir records carry no `labelStates`, so the one composer the
     * charts share must hand their label straight back. */
    expect(drainageLabel("Lake Mead")).toBe("Lake Mead");
  });
});

describe("a change as a share of the earlier water", () => {
  const day = "2026-11-19";
  const on = `on ${formatDate(day)}`;

  it("says more or less water, not a signed percent", () => {
    expect(relativeWaterChange(1.3, 130, 10_130, day)).toBe(`1.3% more water than ${on}`);
    expect(relativeWaterChange(-2, -200, 9_800, day)).toBe(`2.0% less water than ${on}`);
    expect(relativeWaterChange(1.3, 130, 10_130, null))
      .toBe("1.3% more water than at the earlier reading");
  });

  it("does not print a rounded share as zero more water", () => {
    expect(relativeWaterChange(0, 0, 5_000, day)).toBe(`the same amount of water as ${on}`);
    expect(relativeWaterChange(0, -1, 5_000, day)).toBe(`less than 0.1% less water than ${on}`);
  });

  it("gives no share when either storage is zero or less, or not known", () => {
    expect(relativeWaterChange(-100, -500, 0, day)).toBeNull();
    expect(relativeWaterChange(-140, -700, -200, day)).toBeNull();
    expect(relativeWaterChange(50, 500, 500, day)).toBeNull();
    expect(relativeWaterChange(-250, 500, 300, day)).toBeNull();
    expect(relativeWaterChange(null, 500, 900, day)).toBeNull();
    expect(relativeWaterChange(1, 5, null, day)).toBeNull();
  });
});
