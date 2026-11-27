import { randomBytes } from "node:crypto";
import path from "node:path";
import { del, put } from "@vercel/blob";
import { isVercelBlobUrl, requireBlobToken } from "@/lib/storage";

export const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_FAVICON_BYTES = 512 * 1024; // 512 KB

export const ALLOWED_LOGO_MIME_TYPES = [
  "image/png",
  "image/webp",
  "image/jpeg",
  "image/jpg",
] as const;

export const ALLOWED_LOGO_EXTENSIONS = [".png", ".webp", ".jpg", ".jpeg"] as const;

const FORMAT_TO_MIME: Record<"png" | "jpeg" | "webp", string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/**
 * Validates magic byte signatures from the file buffer to prevent MIME spoofing.
 */
export function verifyImageMagicBytes(
  buffer: Buffer,
): { ok: true; format: "png" | "jpeg" | "webp" } | { ok: false; error: string } {
  if (buffer.length < 12) {
    return { ok: false, error: "Fichier trop petit ou invalide." };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ok: true, format: "png" };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ok: true, format: "jpeg" };
  }

  // WebP: RIFF ... WEBP (52 49 46 46 .... 57 45 42 50)
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return { ok: true, format: "webp" };
  }

  return { ok: false, error: "Contenu du fichier invalide (seuls PNG, WebP et JPEG sont acceptés)." };
}

export function validateLogoUpload(opts: {
  fileName: string;
  size: number;
  mimeType: string;
  isFavicon?: boolean;
}): { ok: true; extension: string } | { ok: false; error: string } {
  const { fileName, size, mimeType, isFavicon } = opts;
  const maxBytes = isFavicon ? MAX_FAVICON_BYTES : MAX_LOGO_BYTES;

  if (size <= 0) {
    return { ok: false, error: "Fichier vide." };
  }

  if (size > maxBytes) {
    return {
      ok: false,
      error: `Fichier trop volumineux (${isFavicon ? "512 Ko" : "2 Mo"} maximum).`,
    };
  }

  const ext = path.extname(fileName).toLowerCase();
  if (!ALLOWED_LOGO_EXTENSIONS.includes(ext as (typeof ALLOWED_LOGO_EXTENSIONS)[number])) {
    return {
      ok: false,
      error: `Format d'extension non autorisé (${ALLOWED_LOGO_EXTENSIONS.join(", ")}). Les SVG bruts sont désactivés pour des raisons de sécurité.`,
    };
  }

  if (!ALLOWED_LOGO_MIME_TYPES.includes(mimeType as (typeof ALLOWED_LOGO_MIME_TYPES)[number])) {
    return {
      ok: false,
      error: `Type MIME non autorisé (${mimeType}).`,
    };
  }

  return { ok: true, extension: ext };
}

/**
 * Saves an uploaded logo or favicon to Vercel Blob under uploads/branding/<subdir>/
 * with a cryptographic randomized filename.
 */
export async function saveLogoUpload(
  file: File,
  opts: { subdir: "platform" | "partners" | "delivery"; isFavicon?: boolean },
): Promise<{ url: string; fileName: string }> {
  const check = validateLogoUpload({
    fileName: file.name,
    size: file.size,
    mimeType: file.type,
    isFavicon: opts.isFavicon,
  });

  if (!check.ok) {
    throw new Error(check.error);
  }

  const token = requireBlobToken(`branding:${opts.subdir}`);
  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  // Security: verify genuine magic bytes against binary headers
  const magicCheck = verifyImageMagicBytes(buffer);
  if (!magicCheck.ok) {
    throw new Error(magicCheck.error);
  }

  const normalizedExt = magicCheck.format === "jpeg" ? ".jpg" : `.${magicCheck.format}`;
  const fileName = `${Date.now()}_${randomBytes(8).toString("hex")}${normalizedExt}`;
  const pathname = `uploads/branding/${opts.subdir}/${fileName}`;

  try {
    const blob = await put(pathname, buffer, {
      access: "public",
      contentType: FORMAT_TO_MIME[magicCheck.format],
      addRandomSuffix: false,
      token,
    });

    return {
      url: blob.url,
      fileName,
    };
  } catch (err) {
    console.error("[branding-storage] Vercel Blob put() failed", {
      context: `branding:${opts.subdir}`,
      pathname,
      vercelEnv: process.env.VERCEL_ENV ?? "local",
      error: err instanceof Error ? err.message : "Unknown error",
    });
    throw err;
  }
}

/**
 * Deletes an obsolete logo asset from Vercel Blob storage to avoid orphaned assets.
 * Legacy local `/uploads/...` URLs and non-Blob URLs are safely ignored.
 */
export async function deleteLogoUpload(fileUrl?: string | null): Promise<void> {
  if (!isVercelBlobUrl(fileUrl)) {
    return;
  }

  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (!token) {
    console.warn("[branding-storage] Skipping Vercel Blob delete: BLOB_READ_WRITE_TOKEN is missing");
    return;
  }

  try {
    await del(fileUrl, { token });
  } catch (err) {
    // Silent fail if blob already absent or inaccessible, but log for diagnostics
    console.warn("[branding-storage] Vercel Blob del() failed", {
      error: err instanceof Error ? err.message : "Unknown error",
    });
  }
}
