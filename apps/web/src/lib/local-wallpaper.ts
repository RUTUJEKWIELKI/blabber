// Fixed slots bound the impact on the browser's shared localStorage quota.
export const PHOTO_SLOTS = ["photo1", "photo2", "photo3"] as const;
export type PhotoSlot = typeof PHOTO_SLOTS[number];
const key = (slot: PhotoSlot) => "incommon:wallpaper:" + slot;

export function readPhoto(slot: PhotoSlot) {
  try {
    const data = localStorage.getItem(key(slot));
    return data && data.length <= 480_000 && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(data) ? data : null;
  } catch {
    return null;
  }
}

export function deletePhoto(slot: PhotoSlot) {
  localStorage.removeItem(key(slot));
}

export async function savePhoto(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 12 * 1024 ** 2) throw Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw Error();
    // Re-encode pixels without the original file name or EXIF metadata.
    for (const limit of [2560, 1920, 1440, 1080, 800]) {
      const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/webp", 0.84);
      if (data.length > 480_000 || data === "data:,") continue;
      const slot = PHOTO_SLOTS.find(id => !readPhoto(id));
      if (!slot) throw Error();
      localStorage.setItem(key(slot), data);
      return slot;
    }
    throw Error();
  } finally {
    bitmap.close();
  }
}
