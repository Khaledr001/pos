/**
 * One-off backfill: work out the background of product photos uploaded
 * before detection existed (new uploads are detected as they arrive).
 *
 *   pnpm --filter @devsfleet/api images:detect-backgrounds            report only
 *   pnpm --filter @devsfleet/api images:detect-backgrounds -- --apply write the results
 *
 * Every tenant's photos, so it connects as the migrator role (no RLS): an
 * operator's tool, never something a request can reach. Only photos with no
 * background yet are touched, so a value staff chose by hand is never
 * overwritten, and running it twice is harmless.
 */
import { resolve } from "node:path";
import { createDbClient, eq, isNull, schema } from "@devsfleet/db";
import { detectBackground } from "../src/modules/products/image-background.js";

const MAX_BYTES = 10 * 1024 * 1024;
const BATCH = 100;

try {
  process.loadEnvFile(resolve(__dirname, "../../../.env"));
} catch {
  // No .env file: the variables may already be in the environment.
}

const url = process.env.DATABASE_URL_MIGRATOR;
if (!url) {
  console.error("DATABASE_URL_MIGRATOR is not set. Copy .env.example to .env.");
  process.exit(1);
}
const apply = process.argv.includes("--apply");

async function download(href: string): Promise<Buffer | null> {
  if (!/^https?:\/\//i.test(href)) return null;
  const res = await fetch(href, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res?.ok) return null;
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  return bytes.length > MAX_BYTES ? null : bytes;
}

async function main(url: string) {
  const { db, close } = createDbClient({ url, max: 2 });
  const tally = { cutout: 0, white: 0, photo: 0, unreadable: 0 };
  try {
    const images = await db
      .select({ id: schema.productImages.id, url: schema.productImages.url })
      .from(schema.productImages)
      .where(isNull(schema.productImages.background));
    console.log(`${images.length} photo(s) without a background.${apply ? "" : " Report only: pass --apply to save."}`);

    for (let i = 0; i < images.length; i += BATCH) {
      for (const image of images.slice(i, i + BATCH)) {
        const bytes = await download(image.url);
        const background = bytes ? await detectBackground(bytes) : null;
        if (!background) {
          tally.unreadable++;
          console.warn(`  could not read ${image.url}`);
          continue;
        }
        tally[background]++;
        if (apply) await db.update(schema.productImages).set({ background }).where(eq(schema.productImages.id, image.id));
      }
      console.log(`  ${Math.min(i + BATCH, images.length)} / ${images.length}`);
    }
    console.log(`Cut-out ${tally.cutout} · white ${tally.white} · photo ${tally.photo} · unreadable ${tally.unreadable}${apply ? " — saved." : ""}`);
  } finally {
    await close();
  }
}

main(url).catch((err) => {
  console.error(err);
  process.exit(1);
});
