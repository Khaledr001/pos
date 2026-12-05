import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { classifyEdges, detectBackground } from "./image-background.js";

/** A square image: `bg` everywhere, `fg` in the middle half. */
function pixels(size: number, bg: [number, number, number, number], fg: [number, number, number, number]): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
      out.set(inside ? fg : bg, (y * size + x) * 4);
    }
  }
  return out;
}

const SHOE: [number, number, number, number] = [40, 30, 120, 255];

describe("classifyEdges", () => {
  it("reads a transparent surround as a cut-out", () => {
    expect(classifyEdges(pixels(32, [0, 0, 0, 0], SHOE), 32, 32)).toBe("cutout");
  });

  it("reads studio white, JPEG-noisy or not, as white", () => {
    expect(classifyEdges(pixels(32, [255, 255, 255, 255], SHOE), 32, 32)).toBe("white");
    expect(classifyEdges(pixels(32, [241, 243, 238, 255], SHOE), 32, 32)).toBe("white");
  });

  it("reads a coloured or scenic surround as a photo", () => {
    expect(classifyEdges(pixels(32, [180, 150, 110, 255], SHOE), 32, 32)).toBe("photo");
    // Pale but tinted (a cream wall) is not studio white.
    expect(classifyEdges(pixels(32, [250, 235, 200, 255], SHOE), 32, 32)).toBe("photo");
  });

  it("still calls it white when the product touches one edge", () => {
    const img = pixels(32, [255, 255, 255, 255], SHOE);
    for (let x = 0; x < 32; x++) img.set(SHOE, (31 * 32 + x) * 4); // the sole sits on the bottom edge
    expect(classifyEdges(img, 32, 32)).toBe("white");
  });
});

describe("detectBackground", () => {
  const shoe = { create: { width: 40, height: 20, channels: 4 as const, background: { r: 40, g: 30, b: 120, alpha: 1 } } };
  const canvas = (background: { r: number; g: number; b: number; alpha: number }) =>
    sharp({ create: { width: 200, height: 200, channels: 4, background } }).composite([{ input: { ...shoe }, top: 90, left: 80 }]);

  it("detects a transparent PNG", async () => {
    expect(await detectBackground(await canvas({ r: 0, g: 0, b: 0, alpha: 0 }).png().toBuffer())).toBe("cutout");
  });

  it("detects a white JPEG", async () => {
    expect(await detectBackground(await canvas({ r: 255, g: 255, b: 255, alpha: 1 }).jpeg({ quality: 70 }).toBuffer())).toBe("white");
  });

  it("detects a scene", async () => {
    expect(await detectBackground(await canvas({ r: 90, g: 120, b: 80, alpha: 1 }).webp().toBuffer())).toBe("photo");
  });

  it("gives up quietly on bytes that aren't an image", async () => {
    expect(await detectBackground(Buffer.from("not an image"))).toBeNull();
  });
});
