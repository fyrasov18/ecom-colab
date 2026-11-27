import { randomBytes } from "node:crypto";
import path from "node:path";
import { del, put } from "@vercel/blob";

/**
 * Persistent object storage adapter backed by Vercel Blob.
 * Compatible with Vercel Serverless Functions (read-only /var/task filesystem).
 * Security: whitelist of extensions/MIME types, size limit, cryptographic
 * generated filenames (no user-controlled paths — traversal impossible).
 */

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

export const ALLOWED_UPLOADS = {
  image: {
    extensions: [".jpg", ".jpeg", ".png", ".webp", ".gif"],
    mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  video: {
    extensions: [".mp4", ".webm", ".mov"],
    mimeTypes: ["video/mp4", "video/webm", "video/quicktime"],
  },
} as const;

export type UploadKind = keyof typeof ALLOWED_UPLOADS;

export function isVercelBlobUrl(fileUrl?: string | null): fileUrl is string {
  if (!fileUrl) return false;
  try {
    const parsed = new URL(fileUrl);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname.endsWith(".public.blob.vercel-storage.com") ||
        parsed.hostname.endsWith(".blob.vercel-storage.com"))
    );
  } catch {
    return false;
  }
}

export function requireBlobToken(context?: string): string {
  const raw = process.env.BLOB_READ_WRITE_TOKEN;
  const token = raw?.trim();
  if (!token) {
    console.error("[storage] Vercel Blob upload blocked: BLOB_READ_WRITE_TOKEN is missing or empty", {
      context: context ?? "unknown",
      isDefined: raw !== undefined,
      isEmptyAfterTrim: raw !== undefined && token === "",
      nodeEnv: process.env.NODE_ENV ?? "unknown",
      vercelEnv: process.env.VERCEL_ENV ?? "local",
    });
    throw new Error(
      "Le stockage Vercel Blob n'est pas configuré (variable BLOB_READ_WRITE_TOKEN manquante).",
    );
  }
  return token;
}

export function validateUpload(opts: {
  fileName: string;
  mimeType: string;
  size: number;
  kind: UploadKind;
}): { ok: true; extension: string } | { ok: false; error: string } {
  const { fileName, mimeType, size, kind } = opts;
  const allowed = ALLOWED_UPLOADS[kind];

  if (size <= 0) return { ok: false, error: "Fichier vide." };
  if (size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: "Fichier trop volumineux (25 Mo maximum)." };
  }
  const ext = path.extname(fileName).toLowerCase();
  const allowedExtensions: readonly string[] = allowed.extensions;
  const allowedMimeTypes: readonly string[] = allowed.mimeTypes;
  if (!allowedExtensions.includes(ext)) {
    return { ok: false, error: `Extension non autorisée (${allowedExtensions.join(", ")}).` };
  }
  if (!allowedMimeTypes.includes(mimeType)) {
    return { ok: false, error: `Type MIME non autorisé (${allowedMimeTypes.join(", ")}).` };
  }
  return { ok: true, extension: ext };
}

/** Saves a validated upload to Vercel Blob under uploads/<subdir>/ with a random name. */
export async function saveUpload(
  file: File,
  opts: { subdir: string; kind: UploadKind },
): Promise<{ url: string; fileName: string }> {
  const check = validateUpload({
    fileName: file.name,
    mimeType: file.type,
    size: file.size,
    kind: opts.kind,
  });
  if (!check.ok) throw new Error(check.error);

  const subdir = opts.subdir.replace(/[^a-zA-Z0-9_-]/g, "") || "general";
  const token = requireBlobToken(`upload:${subdir}`);
  const fileName = `${Date.now()}_${randomBytes(8).toString("hex")}${check.extension}`;
  const pathname = `uploads/${subdir}/${fileName}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  try {
    const blob = await put(pathname, buffer, {
      access: "public",
      contentType: file.type,
      addRandomSuffix: false,
      token,
    });

    return { url: blob.url, fileName };
  } catch (err) {
    console.error("[storage] Vercel Blob put() failed", {
      context: `upload:${subdir}`,
      pathname,
      vercelEnv: process.env.VERCEL_ENV ?? "local",
      error: err instanceof Error ? err.message : "Unknown error",
    });
    throw err;
  }
}

/** Deletes a Vercel Blob asset if the URL belongs to Vercel Blob storage. */
export async function deleteUpload(fileUrl?: string | null): Promise<void> {
  if (!isVercelBlobUrl(fileUrl)) {
    return;
  }

  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (!token) {
    console.warn("[storage] Skipping Vercel Blob delete: BLOB_READ_WRITE_TOKEN is missing");
    return;
  }

  try {
    await del(fileUrl, { token });
  } catch (err) {
    // Silent fail if blob already absent or inaccessible, but log for diagnostics
    console.warn("[storage] Vercel Blob del() failed", {
      error: err instanceof Error ? err.message : "Unknown error",
    });
  }
}
