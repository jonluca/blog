import "dotenv/config";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { fileImageDimensions, sourceImageDimensions } from "../src/lib/image-dimensions";

interface ImageVariants {
  width: number;
  height: number;
  variants: Array<{ width: number; src: string; bytes: number }>;
}

interface SourceCache {
  hash: string;
  etag?: string;
  lastModified?: string;
}

const origin = "https://assets.jonlu.ca";
const cacheDirectory = ".astro/image-variants";
const manifestPath = "src/lib/image-variants.json";
const localProfile = "/images/profile.webp";
const widths = [192, 384, 640, 960, 1472];
const quality = 82;
const transformSettings = JSON.stringify({ widths, quality, rotate: true, versions: sharp.versions });
const stats = { downloaded: 0, revalidated: 0, local: 0, generated: 0, reused: 0, uploaded: 0, existing: 0, sourceBytes: 0 };

function hash(data: string | Buffer) {
  return createHash("sha256").update(data).digest("hex");
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

async function writeAtomic(path: string, contents: string | Buffer) {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, contents);
  await rename(temporaryPath, path);
}

function collectSources() {
  const sources = new Set(Object.keys(sourceImageDimensions));
  for (const file of Object.keys(fileImageDimensions)) {
    const url = new URL(file, origin);
    if (!/\.(gif|jpe?g|png|svg|webp)$/i.test(url.pathname)) {
      url.pathname += ".png";
    }
    sources.add(url.href);
  }
  const remoteSources = [...sources]
    .filter((source) => {
      const url = new URL(source);
      return url.origin === origin && /\.(jpe?g|png|webp)$/i.test(url.pathname);
    })
    .sort();
  return [localProfile, ...remoteSources];
}

async function loadSource(source: string) {
  if (source === localProfile) {
    const data = await readFile(join("public", source.slice(1)));
    stats.local += 1;
    stats.sourceBytes += data.length;
    return { data, hash: hash(data) };
  }
  const metadataPath = join(cacheDirectory, "sources", `${hash(source)}.json`);
  const cached = await readJson<SourceCache>(metadataPath);
  let cachedData: Buffer | undefined;
  if (cached) {
    try {
      cachedData = await readFile(join(cacheDirectory, "sources", cached.hash));
      if (hash(cachedData) !== cached.hash) {
        throw new Error(`Corrupt source cache for ${source}`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }
  const headers = new Headers();
  if (cachedData && cached?.etag) {
    headers.set("If-None-Match", cached.etag);
  }
  if (cachedData && cached?.lastModified) {
    headers.set("If-Modified-Since", cached.lastModified);
  }
  const response = await fetch(source, { headers, signal: AbortSignal.timeout(60_000), redirect: "error" });
  if (response.status === 304 && cachedData && cached) {
    stats.revalidated += 1;
    stats.sourceBytes += cachedData.length;
    return { data: cachedData, hash: cached.hash };
  }
  if (!response.ok) {
    throw new Error(`${source}: HTTP ${response.status}`);
  }
  const data = Buffer.from(await response.arrayBuffer());
  const contentHash = hash(data);
  await writeAtomic(join(cacheDirectory, "sources", contentHash), data);
  await writeAtomic(
    metadataPath,
    JSON.stringify({
      hash: contentHash,
      etag: response.headers.get("etag") ?? undefined,
      lastModified: response.headers.get("last-modified") ?? undefined,
    }),
  );
  stats.downloaded += 1;
  stats.sourceBytes += data.length;
  return { data, hash: contentHash };
}

async function createVariants(source: string): Promise<ImageVariants> {
  const original = await loadSource(source);
  const metadataPath = join(cacheDirectory, "transforms", `${hash(original.hash + transformSettings)}.json`);
  const cached = await readJson<ImageVariants>(metadataPath);
  if (cached) {
    for (const variant of cached.variants) {
      const filename = new URL(variant.src).pathname.split("/").at(-1)!;
      const data = await readFile(join(cacheDirectory, "files", filename));
      if (data.length !== variant.bytes || `${hash(data)}.webp` !== filename) {
        throw new Error(`Corrupt transform cache for ${source}`);
      }
    }
    stats.reused += cached.variants.length;
    return cached;
  }

  const metadata = await sharp(original.data).metadata();
  if (!metadata.width || !metadata.height) {
    throw new Error(`Missing dimensions for ${source}`);
  }
  if ((metadata.pages ?? 1) > 1) {
    throw new Error(`Animated source requires separate handling: ${source}`);
  }
  const rotated = (metadata.orientation ?? 1) >= 5;
  const width = rotated ? metadata.height : metadata.width;
  const height = rotated ? metadata.width : metadata.height;
  const image: ImageVariants = { width, height, variants: [] };
  for (const targetWidth of new Set(widths.map((candidate) => Math.min(candidate, width)))) {
    const { data, info } = await sharp(original.data)
      .rotate()
      .resize({ width: targetWidth, withoutEnlargement: true })
      .webp({ quality })
      .toBuffer({ resolveWithObject: true });
    const filename = `${hash(data)}.webp`;
    await writeAtomic(join(cacheDirectory, "files", filename), data);
    image.variants.push({ width: info.width, src: `${origin}/responsive/${filename}`, bytes: data.length });
    stats.generated += 1;
  }
  await writeAtomic(metadataPath, JSON.stringify(image));
  return image;
}

function createUploadClient() {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) {
    throw new Error("--upload requires AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.");
  }
  return new S3Client({
    region: "auto",
    endpoint: "https://199eb4e86b9aa7df2da0adba3df29a6f.r2.cloudflarestorage.com",
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

async function uploadVariant(client: S3Client, variant: ImageVariants["variants"][number]) {
  const key = new URL(variant.src).pathname.slice(1);
  const data = await readFile(join(cacheDirectory, "files", key.slice("responsive/".length)));
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: "assets",
        Key: key,
        Body: data,
        ContentLength: data.length,
        ContentType: "image/webp",
        CacheControl: "public, max-age=31536000, immutable",
        IfNoneMatch: "*",
      }),
      { abortSignal: AbortSignal.timeout(60_000) },
    );
    stats.uploaded += 1;
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 412) {
      throw error;
    }
    stats.existing += 1;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log("Usage: pnpm exec tsx scripts/generate-image-variants.ts [--upload]");
    console.log("Prepare cached WebP variants; --upload publishes immutable files and atomically updates the manifest.");
    return;
  }
  if (args.some((argument) => argument !== "--upload")) {
    throw new Error(`Unknown arguments: ${args.join(" ")}`);
  }
  const client = args.includes("--upload") ? createUploadClient() : undefined;
  for (const directory of ["sources", "transforms", "files"]) {
    await mkdir(join(cacheDirectory, directory), { recursive: true });
  }
  const sources = collectSources();
  const manifest: Record<string, ImageVariants> = {};
  const uploads = new Map<string, Promise<void>>();
  const failures: Error[] = [];
  let next = 0;
  let completed = 0;
  let lastProgress = Date.now();
  console.log(`Preparing responsive images for ${sources.length} sources${client ? " and uploading to R2" : " (local cache only)"}.`);
  async function worker() {
    while (next < sources.length && failures.length === 0) {
      const source = sources[next++];
      try {
        const image = await createVariants(source);
        if (client) {
          for (const variant of image.variants) {
            let upload = uploads.get(variant.src);
            if (!upload) {
              upload = uploadVariant(client, variant);
              uploads.set(variant.src, upload);
            }
            await upload;
          }
        }
        manifest[source] = image;
        completed += 1;
        if (completed % 10 === 0 || completed === sources.length || Date.now() - lastProgress > 10_000) {
          console.log(`${completed}/${sources.length} sources ready; ${stats.generated} variants generated, ${stats.reused} reused.`);
          lastProgress = Date.now();
        }
      } catch (error) {
        failures.push(new Error(`${source}: ${error instanceof Error ? error.message : String(error)}`));
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: 4 }, () => worker()));
    if (failures.length > 0) {
      throw new AggregateError(failures, failures.map((error) => error.message).join("\n"));
    }
    const orderedManifest = Object.fromEntries(sources.map((source) => [source, manifest[source]]));
    if (client) {
      await writeAtomic(manifestPath, `${JSON.stringify(orderedManifest, null, 2)}\n`);
    }
    const uniqueVariants = new Map(
      Object.values(manifest).flatMap((image) => image.variants.map((variant) => [variant.src, variant.bytes] as const)),
    );
    const variantBytes = [...uniqueVariants.values()].reduce((total, bytes) => total + bytes, 0);
    console.log(`${sources.length} sources (${stats.sourceBytes} bytes), ${uniqueVariants.size} unique variants (${variantBytes} bytes).`);
    console.log(
      `Sources: ${stats.downloaded} downloaded, ${stats.revalidated} revalidated, ${stats.local} local. Uploads: ${stats.uploaded} new, ${stats.existing} already present.`,
    );
    console.log(
      client
        ? `Published ${manifestPath}.`
        : `Prepared ${cacheDirectory}; published manifest unchanged. Run again with --upload to publish.`,
    );
  } finally {
    client?.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
