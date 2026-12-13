import { describe, expect, it } from "vitest";
import { delphiColorToCss, parseSkinText } from "./skinParser";

const SAMPLE_SX900_SKIN = `; ORG Skin file
180 50 13 1 50 47 17 9 16711680 255
31 20 5 4 20 68 7 112 36 1
70 1 1 1 1 95 52 102 63 1 45 21 31 8
91 4 3 1 3 30 52 46 63 1 50 21 39 9
92 4 4 1 4 50 52 71 63 1 46 21 37 8
`;

describe("Sofeh .Skin parser", () => {
  it("converts Delphi TColor (BGR) to CSS hex", () => {
    expect(delphiColorToCss(255, "#000000")).toBe("#ff0000");
    expect(delphiColorToCss(65280, "#000000")).toBe("#00ff00");
    expect(delphiColorToCss(16711680, "#000000")).toBe("#3b82f6");
  });

  it("parses YAMAHA PSR-SX900 header, controls, and LED coordinates", () => {
    const part0 = parseSkinText(SAMPLE_SX900_SKIN, 0, "0.Skin", "/skins/default-sx900/0.jpg");
    expect(part0.header.gridW).toBe(180);
    expect(part0.header.upperH).toBe(50);
    expect(part0.header.lowerH).toBe(13);
    expect(part0.header.totalH).toBe(63);

    const lcd = part0.controls.find((c) => c.id === 31);
    expect(lcd).toBeDefined();
    expect(lcd?.x1).toBe(68);
    expect(lcd?.x2).toBe(112);

    const startStop = part0.controls.find((c) => c.id === 70);
    expect(startStop).toBeDefined();

    const variation = part0.controls.find((c) => c.id === 92);
    expect(variation?.count).toBe(4);
    expect(variation?.cols).toBe(4);
    expect(variation?.led).toEqual({ xPct: 46, yPct: 21, wPct: 37, hPct: 8 });
  });
});
