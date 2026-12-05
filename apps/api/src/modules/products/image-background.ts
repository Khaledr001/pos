import type { ImageBackground } from "@devsfleet/shared-types";
import sharp from "sharp";

/** The photo is shrunk to this before its edges are read: the answer is about the frame, not the detail. */
const SAMPLE = 64;
/** How deep the edge ring is, in sampled pixels. */
const RING = 2;
const TRANSPARENT_ALPHA = 16;
/** Studio white is rarely 255: a soft shadow or JPEG noise sits around 240. */
const WHITE_MIN = 232;
const WHITE_SPREAD = 14;

/**
 * What surrounds the product in a photo, from the pixels round its edge:
 * mostly see-through is a cut-out, mostly near-white is a studio shot, and
 * anything else is a photo with a scene. Pure, so it is tested on made-up
 * pixels without decoding an image.
 *
 * `rgba` is `width * height * 4` bytes.
 */
export function classifyEdges(rgba: Uint8Array, width: number, height: number): ImageBackground {
  let edge = 0;
  let clear = 0;
  let white = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= RING && x < width - RING && y >= RING && y < height - RING) continue;
      const i = (y * width + x) * 4;
      const [r, g, b, a] = [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!];
      edge++;
      if (a < TRANSPARENT_ALPHA) {
        clear++;
        continue;
      }
      if (Math.min(r, g, b) >= WHITE_MIN && Math.max(r, g, b) - Math.min(r, g, b) <= WHITE_SPREAD) white++;
    }
  }
  if (edge === 0) return "photo";
  if (clear / edge >= 0.6) return "cutout";
  // A product touching the frame on one side still leaves most of the edge white.
  if ((white + clear) / edge >= 0.85) return "white";
  return "photo";
}

/**
 * Reads an uploaded photo's edges. Null when the bytes can't be decoded: the
 * upload still succeeds, and the shop can set the background by hand.
 */
export async function detectBackground(image: Buffer): Promise<ImageBackground | null> {
  try {
    const { data, info } = await sharp(image, { limitInputPixels: 50_000_000 })
      .resize(SAMPLE, SAMPLE, { fit: "fill" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return classifyEdges(new Uint8Array(data.buffer, data.byteOffset, data.length), info.width, info.height);
  } catch {
    return null;
  }
}
