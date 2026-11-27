import { randomBytes } from "node:crypto";
import path from "node:path";
import { del, put } from "@vercel/blob";

/**
 * Persistent object storage adapter backed by Vercel Blob.
 * Compatible with Vercel Serverless Functions (read-only /var/task filesystem),
 * Vercel OIDC authentication (BLOB_STORE_ID + VERCEL_OIDC_TOKEN),
 * legacy BLOB_READ_WRITE_TOKEN, and both Public and Private Blob stores.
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

export type BlobAuthConfig =
  | { mode: "oidc"; storeId: string }
  | { mode: "token"; token: string };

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

/**
 * Extracts either a Vercel Blob HTTPS URL or a relative `/api/blob/uploads/...`
 * private-proxy pathname so deletions work for both public and private stores.
 */
export function extractManagedBlobTarget(fileUrl?: string | null): string | null {
  if (!fileUrl) return null;
  if (fileUrl.startsWith("/api/blob/uploads/")) {
    return fileUrl.slice("/api/blob/".length);
  }
  if (isVercelBlobUrl(fileUrl)) {
    return fileUrl;
  }
  return null;
}

/**
 * Resolves Vercel Blob authentication mode without exposing secrets:
 * - Prefer native Vercel OIDC when `BLOB_STORE_ID` is configured (SDK uses
 *   `VERCEL_OIDC_TOKEN` / `@vercel/oidc` runtime context automatically).
 * - Fall back to `BLOB_READ_WRITE_TOKEN` for legacy or non-Vercel environments.
 */
export function resolveBlobAuthConfig(context?: string): BlobAuthConfig {
  const storeId = process.env.BLOB_STORE_ID?.trim();
  if (storeId) {
    return { mode: "oidc", storeId };
  }

  const rawToken = process.env.BLOB_READ_WRITE_TOKEN;
  const token = rawToken?.trim();
  if (token) {
    return { mode: "token", token };
  }

  console.error(
    "[storage] Vercel Blob operation blocked: neither BLOB_STORE_ID (OIDC) nor BLOB_READ_WRITE_TOKEN is configured",
    {
      context: context ?? "unknown",
      hasBlobStoreId: Boolean(storeId),
      hasOidcToken: Boolean(process.env.VERCEL_OIDC_TOKEN?.trim()),
      hasReadWriteToken: rawToken !== undefined,
      isReadWriteTokenEmptyAfterTrim: rawToken !== undefined && token === "",
      nodeEnv: process.env.NODE_ENV ?? "unknown",
      vercelEnv: process.env.VERCEL_ENV ?? "local",
    },
  );
  throw new Error(
    "Le stockage Vercel Blob n'est pas configuré (variables BLOB_STORE_ID / VERCEL_OIDC_TOKEN ou BLOB_READ_WRITE_TOKEN manquantes).",
  );
}

function getConfiguredBlobAccess(): "public" | "private" | undefined {
  const raw = process.env.BLOB_ACCESS?.trim().toLowerCase();
  if (raw === "private" || raw === "public") {
    return raw;
  }
  return undefined;
}

function isPrivateStoreAccessError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /private store|cannot use public access|access must be ["']?private/i.test(message);
}

function isPrivateBlobUrl(url: string): boolean {
  try {
    return new URL(url).hostname.includes(".private.blob.vercel-storage.com");
  } catch {
    return false;
  }
}

/**
 * Uploads a buffer to Vercel Blob using OIDC or static token auth,
 * supporting both Public and Private Blob stores.
 */
export async function putBlobObject(
  pathname: string,
  buffer: Buffer,
  contentType: string,
  context: string,
): Promise<{ url: string }> {
  const auth = resolveBlobAuthConfig(context);
  const configuredAccess = getConfiguredBlobAccess();
  const initialAccess: "public" | "private" = configuredAccess ?? "public";
  const tokenOption = auth.mode === "token" ? { token: auth.token } : {};

  let accessUsed: "public" | "private" = initialAccess;
  let blobUrl: string;

  try {
    const blob = await put(pathname, buffer, {
      access: initialAccess,
      contentType,
      addRandomSuffix: false,
      ...tokenOption,
    });
    blobUrl = blob.url;
  } catch (err) {
    if (!configuredAccess && initialAccess === "public" && isPrivateStoreAccessError(err)) {
      accessUsed = "private";
      try {
        const blob = await put(pathname, buffer, {
          access: "private",
          contentType,
          addRandomSuffix: false,
          ...tokenOption,
        });
        blobUrl = blob.url;
      } catch (retryErr) {
        console.error("[storage] Vercel Blob put() failed on private retry", {
          context,
          pathname,
          authMode: auth.mode,
          vercelEnv: process.env.VERCEL_ENV ?? "local",
          error: retryErr instanceof Error ? retryErr.message : "Unknown error",
        });
        throw retryErr;
      }
    } else {
      console.error("[storage] Vercel Blob put() failed", {
        context,
        pathname,
        authMode: auth.mode,
        access: initialAccess,
        vercelEnv: process.env.VERCEL_ENV ?? "local",
        error: err instanceof Error ? err.message : "Unknown error",
      });
      throw err;
    }
  }

  if (accessUsed === "private" || isPrivateBlobUrl(blobUrl)) {
    return { url: `/api/blob/${pathname}` };
  }

  return { url: blobUrl };
}

/**
 * Deletes a managed Vercel Blob asset if the URL belongs to Vercel Blob
 * or our `/api/blob/uploads/...` private proxy.
 */
export async function deleteBlobObject(
  fileUrl?: string | null,
  logPrefix = "[storage]",
): Promise<void> {
  const target = extractManagedBlobTarget(fileUrl);
  if (!target) {
    return;
  }

  const storeId = process.env.BLOB_STORE_ID?.trim();
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (!storeId && !token) {
    console.warn(`${logPrefix} Skipping Vercel Blob delete: no BLOB_STORE_ID or BLOB_READ_WRITE_TOKEN`);
    return;
  }

  try {
    if (storeId) {
      await del(target);
    } else {
      await del(target, { token });
    }
  } catch (err) {
    // Silent fail if blob already absent or inaccessible, but log for diagnostics
    console.warn(`${logPrefix} Vercel Blob del() failed`, {
      error: err instanceof Error ? err.message : "Unknown error",
    });
  }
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
  const fileName = `${Date.now()}_${randomBytes(8).toString("hex")}${check.extension}`;
  const pathname = `uploads/${subdir}/${fileName}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  const { url } = await putBlobObject(pathname, buffer, file.type, `upload:${subdir}`);
  return { url, fileName };
}

/** Deletes a Vercel Blob asset if the URL belongs to Vercel Blob storage. */
export async function deleteUpload(fileUrl?: string | null): Promise<void> {
  await deleteBlobObject(fileUrl, "[storage]");
}
