import { NextResponse } from "next/server";
import { get } from "@vercel/blob";
import { auth } from "@/lib/auth";
import { resolveBlobAuthConfig } from "@/lib/storage";

const SAFE_UPLOAD_PATH_REGEX = /^uploads\/[a-zA-Z0-9/_.-]+$/;

/**
 * Authenticated / scoped proxy for Private Vercel Blob assets.
 * - `uploads/branding/...` is public-read (login/register logos & favicons).
 * - All other `uploads/...` paths require an authenticated session.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ pathname: string[] }> },
) {
  const { pathname: segments } = await context.params;
  if (!segments || segments.length === 0) {
    return NextResponse.json({ error: "Chemin manquant." }, { status: 400 });
  }

  const pathname = segments.join("/");
  if (
    pathname.includes("..") ||
    pathname.includes("\\") ||
    pathname.includes("\0") ||
    !SAFE_UPLOAD_PATH_REGEX.test(pathname)
  ) {
    return NextResponse.json({ error: "Chemin invalide." }, { status: 400 });
  }

  const isPublicBrandingAsset = pathname.startsWith("uploads/branding/");
  if (!isPublicBrandingAsset) {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
    }
  }

  try {
    const authConfig = resolveBlobAuthConfig(`proxy:${pathname}`);
    const ifNoneMatch = request.headers.get("if-none-match") ?? undefined;
    const result = await get(pathname, {
      access: "private",
      ifNoneMatch,
      ...(authConfig.mode === "token" ? { token: authConfig.token } : {}),
    });

    if (!result) {
      return NextResponse.json({ error: "Fichier introuvable." }, { status: 404 });
    }

    if (result.statusCode === 304) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: result.blob.etag,
        },
      });
    }

    return new NextResponse(result.stream, {
      status: 200,
      headers: {
        "Content-Type": result.blob.contentType || "application/octet-stream",
        ETag: result.blob.etag,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": isPublicBrandingAsset
          ? "public, max-age=3600, stale-while-revalidate=86400"
          : "private, max-age=300",
      },
    });
  } catch (err) {
    console.error("[blob-proxy] Failed to serve private blob", {
      pathname,
      vercelEnv: process.env.VERCEL_ENV ?? "local",
      error: err instanceof Error ? err.message : "Unknown error",
    });
    return NextResponse.json({ error: "Impossible de charger le fichier." }, { status: 500 });
  }
}
