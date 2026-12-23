/**
 * Shrinks a phone photo before upload.
 *
 * A 12 MP camera photo is 4–8 MB; the reader needs nothing like that to read
 * handwriting, and a shop's mobile data pays for every byte. 2000 px on the
 * long side keeps small print legible. `imageOrientation: "from-image"`
 * applies the EXIF rotation, so a portrait photo isn't sent lying on its side.
 */
const MAX_SIDE = 2000;
const QUALITY = 0.85;

export async function compressPhoto(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) throw new Error("That file isn't a photo.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // HEIC on a browser that can't decode it, or a damaged file.
    throw new Error("That photo couldn't be opened. Take it again, or save it as JPEG.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare photos for upload.");
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
  if (!blob) throw new Error("This browser can't prepare photos for upload.");
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}
