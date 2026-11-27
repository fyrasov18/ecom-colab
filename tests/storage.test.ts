import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  MAX_UPLOAD_BYTES,
  validateUpload,
  isVercelBlobUrl,
  saveUpload,
  deleteUpload,
} from "@/lib/storage";

const mockPut = vi.fn();
const mockDel = vi.fn();

vi.mock("@vercel/blob", () => ({
  put: (...args: unknown[]) => mockPut(...args),
  del: (...args: unknown[]) => mockDel(...args),
}));

describe("validateUpload — secure file uploads", () => {
  it("accepts a valid image", () => {
    const r = validateUpload({
      fileName: "photo.JPG",
      mimeType: "image/jpeg",
      size: 1024,
      kind: "image",
    });
    expect(r.ok).toBe(true);
  });

  it("rejects executable extensions", () => {
    const r = validateUpload({
      fileName: "evil.exe",
      mimeType: "image/jpeg",
      size: 1024,
      kind: "image",
    });
    expect(r.ok).toBe(false);
  });

  it("rejects MIME/extension mismatch", () => {
    const r = validateUpload({
      fileName: "photo.png",
      mimeType: "application/x-msdownload",
      size: 1024,
      kind: "image",
    });
    expect(r.ok).toBe(false);
  });

  it("rejects oversized files", () => {
    const r = validateUpload({
      fileName: "video.mp4",
      mimeType: "video/mp4",
      size: MAX_UPLOAD_BYTES + 1,
      kind: "video",
    });
    expect(r.ok).toBe(false);
  });

  it("rejects empty files", () => {
    const r = validateUpload({
      fileName: "photo.png",
      mimeType: "image/png",
      size: 0,
      kind: "image",
    });
    expect(r.ok).toBe(false);
  });

  it("rejects images in the video kind", () => {
    const r = validateUpload({
      fileName: "photo.png",
      mimeType: "image/png",
      size: 1000,
      kind: "video",
    });
    expect(r.ok).toBe(false);
  });
});

describe("Vercel Blob storage adapter", () => {
  const originalToken = process.env.BLOB_READ_WRITE_TOKEN;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_test_token";
  });

  afterEach(() => {
    if (originalToken === undefined) {
      delete process.env.BLOB_READ_WRITE_TOKEN;
    } else {
      process.env.BLOB_READ_WRITE_TOKEN = originalToken;
    }
  });

  it("recognizes only HTTPS Vercel Blob URLs", () => {
    expect(
      isVercelBlobUrl("https://xyz123.public.blob.vercel-storage.com/uploads/branding/delivery/logo.png"),
    ).toBe(true);
    expect(isVercelBlobUrl("/uploads/branding/delivery/aramex.png")).toBe(false);
    expect(isVercelBlobUrl("http://xyz123.public.blob.vercel-storage.com/a.png")).toBe(false);
    expect(isVercelBlobUrl("https://example.com/a.png")).toBe(false);
    expect(isVercelBlobUrl(null)).toBe(false);
  });

  it("uploads validated files to Vercel Blob without touching local filesystem", async () => {
    mockPut.mockResolvedValue({
      url: "https://store.public.blob.vercel-storage.com/uploads/suggestions/123_abc.png",
    });

    const file = new File([new Uint8Array([1, 2, 3, 4])], "photo.png", {
      type: "image/png",
    });

    const res = await saveUpload(file, { subdir: "suggestions", kind: "image" });

    expect(mockPut).toHaveBeenCalledTimes(1);
    const [pathname, body, options] = mockPut.mock.calls[0];
    expect(pathname).toMatch(/^uploads\/suggestions\/\d+_[a-f0-9]+\.png$/);
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(options).toEqual({
      access: "public",
      contentType: "image/png",
      addRandomSuffix: false,
      token: "vercel_blob_rw_test_token",
    });
    expect(res.url).toBe(
      "https://store.public.blob.vercel-storage.com/uploads/suggestions/123_abc.png",
    );
  });

  it("throws a clear error and logs diagnostics without secrets when BLOB_READ_WRITE_TOKEN is missing", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const file = new File([new Uint8Array([1, 2, 3, 4])], "photo.png", {
      type: "image/png",
    });

    await expect(saveUpload(file, { subdir: "suggestions", kind: "image" })).rejects.toThrow(
      /BLOB_READ_WRITE_TOKEN/,
    );
    expect(mockPut).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      "[storage] Vercel Blob upload blocked: BLOB_READ_WRITE_TOKEN is missing or empty",
      expect.objectContaining({
        context: "upload:suggestions",
        isDefined: false,
        isEmptyAfterTrim: false,
      }),
    );
    errorSpy.mockRestore();
  });

  it("logs diagnostics without exposing token when BLOB_READ_WRITE_TOKEN is whitespace-only", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.BLOB_READ_WRITE_TOKEN = "   ";
    const file = new File([new Uint8Array([1, 2, 3, 4])], "photo.png", {
      type: "image/png",
    });

    await expect(saveUpload(file, { subdir: "suggestions", kind: "image" })).rejects.toThrow(
      /BLOB_READ_WRITE_TOKEN/,
    );
    expect(errorSpy).toHaveBeenCalledWith(
      "[storage] Vercel Blob upload blocked: BLOB_READ_WRITE_TOKEN is missing or empty",
      expect.objectContaining({
        isDefined: true,
        isEmptyAfterTrim: true,
      }),
    );
    errorSpy.mockRestore();
  });

  it("logs put() failure without exposing BLOB_READ_WRITE_TOKEN", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockPut.mockRejectedValue(new Error("Blob store unauthorized"));
    const file = new File([new Uint8Array([1, 2, 3, 4])], "photo.png", {
      type: "image/png",
    });

    await expect(saveUpload(file, { subdir: "suggestions", kind: "image" })).rejects.toThrow(
      "Blob store unauthorized",
    );
    const loggedJson = JSON.stringify(errorSpy.mock.calls);
    expect(loggedJson).not.toContain("vercel_blob_rw_test_token");
    errorSpy.mockRestore();
  });

  it("deletes Vercel Blob assets and safely ignores legacy local paths", async () => {
    mockDel.mockResolvedValue(undefined);

    await deleteUpload("/uploads/branding/delivery/aramex.png");
    expect(mockDel).not.toHaveBeenCalled();

    const blobUrl = "https://store.public.blob.vercel-storage.com/uploads/suggestions/123_abc.png";
    await deleteUpload(blobUrl);
    expect(mockDel).toHaveBeenCalledWith(blobUrl, { token: "vercel_blob_rw_test_token" });
  });
});
