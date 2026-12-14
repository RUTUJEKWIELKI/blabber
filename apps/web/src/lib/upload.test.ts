import { describe, expect, it, vi } from "vitest";

import { localizeMessage, translate } from "./i18n";
import {
  IMAGE_ACCEPT,
  MAX_IMAGE_BYTES,
  UploadError,
  uploadErrorKey,
  uploadImage,
  validateImageFile,
} from "./upload";

function pngFile(size = 3) {
  return new File(["x".repeat(size)], "photo.png", { type: "image/png" });
}

const presigned = {
  uploadUrl: "https://storage.example.com/put/abc",
  publicUrl: "https://cdn.example.com/abc.png",
  key: "abc.png",
  expiresIn: 300,
};

describe("validateImageFile", () => {
  it("accepts the five supported types up to 8 MB", () => {
    expect(MAX_IMAGE_BYTES).toBe(8 * 1024 * 1024);
    expect(IMAGE_ACCEPT).toBe("image/jpeg,image/png,image/webp,image/gif,image/avif");
    for (const type of IMAGE_ACCEPT.split(",")) {
      expect(() => validateImageFile({ type, size: MAX_IMAGE_BYTES })).not.toThrow();
    }
  });

  it("rejects unsupported types and oversize files with dictionary keys", () => {
    expect(() => validateImageFile({ type: "image/svg+xml", size: 10 })).toThrowError(
      expect.objectContaining({ key: "upload.unsupportedType" }),
    );
    expect(() => validateImageFile({ type: "text/plain", size: 10 })).toThrowError(UploadError);
    expect(() =>
      validateImageFile({ type: "image/png", size: MAX_IMAGE_BYTES + 1 }),
    ).toThrowError(expect.objectContaining({ key: "upload.tooLarge" }));
    expect(() => validateImageFile({ type: "image/png", size: 0 })).toThrowError(
      expect.objectContaining({ key: "upload.failed" }),
    );
  });
});

describe("uploadImage", () => {
  it("presigns, PUTs the file with its content type, and returns the public URL", async () => {
    const presign = vi.fn(async () => presigned);
    const fetchFn = vi.fn(async () => ({ ok: true }) as Response);
    const file = pngFile();

    await expect(uploadImage(file, "post", { presign, fetchFn })).resolves.toBe(
      presigned.publicUrl,
    );
    expect(presign).toHaveBeenCalledWith({
      contentType: "image/png",
      size: file.size,
      purpose: "post",
    });
    expect(fetchFn).toHaveBeenCalledWith(presigned.uploadUrl, {
      method: "PUT",
      // Both headers are signed into the presigned URL; S3 rejects
      // the PUT when either differs.
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
      body: file,
    });
  });

  it("passes the purpose through for avatar and banner uploads", async () => {
    const presign = vi.fn(async (_input: { purpose: string }) => presigned);
    const fetchFn = vi.fn(async () => ({ ok: true }) as Response);
    await uploadImage(pngFile(), "avatar", { presign, fetchFn });
    await uploadImage(pngFile(), "banner", { presign, fetchFn });
    expect(presign.mock.calls.map(([input]) => input.purpose)).toEqual(["avatar", "banner"]);
  });

  it("never presigns a file that fails client validation", async () => {
    const presign = vi.fn(async () => presigned);
    const fetchFn = vi.fn(async () => ({ ok: true }) as Response);
    const file = new File(["x"], "notes.txt", { type: "text/plain" });
    await expect(uploadImage(file, "post", { presign, fetchFn })).rejects.toMatchObject({
      key: "upload.unsupportedType",
    });
    expect(presign).not.toHaveBeenCalled();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("maps a failed or unreachable PUT to upload.failed", async () => {
    const presign = vi.fn(async () => presigned);
    await expect(
      uploadImage(pngFile(), "post", {
        presign,
        fetchFn: vi.fn(async () => ({ ok: false, status: 403 }) as Response),
      }),
    ).rejects.toMatchObject({ key: "upload.failed" });
    await expect(
      uploadImage(pngFile(), "post", {
        presign,
        fetchFn: vi.fn(async () => {
          throw new TypeError("network");
        }),
      }),
    ).rejects.toMatchObject({ key: "upload.failed" });
  });

  it("lets presign API errors through untouched for API_MESSAGE_KEYS localization", async () => {
    const presign = vi.fn(async () => {
      throw new Error("Too many uploads, try again later");
    });
    const fetchFn = vi.fn(async () => ({ ok: true }) as Response);
    const error = await uploadImage(pngFile(), "post", { presign, fetchFn }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Too many uploads, try again later");
    expect(uploadErrorKey(error)).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("upload API error localization", () => {
  it("localizes the four backend upload messages in every language", () => {
    const cases = [
      ["Image uploads are not configured", "upload.notConfigured"],
      ["Unsupported image type", "upload.unsupportedType"],
      ["Image is too large", "upload.tooLarge"],
      ["Too many uploads, try again later", "upload.tooMany"],
    ] as const;
    for (const [message, key] of cases) {
      expect(localizeMessage("pl", message)).toBe(translate("pl", key));
      expect(localizeMessage("uk", message)).toBe(translate("uk", key));
      expect(localizeMessage("en", message)).not.toBe(message);
    }
  });
});
