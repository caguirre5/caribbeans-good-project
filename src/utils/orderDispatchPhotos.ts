export type DispatchPhoto = {
  id: string;
  cycleId: string;
  fileName: string;
  createdAt: string;
  uploadedBy: string;
  url: string;
  fileKey: string;
  notification?: { status: "sending" | "sent" | "failed" | "unknown"; message?: string };
};

export function isDispatchPhoto(value: unknown): value is DispatchPhoto {
  if (!value || typeof value !== "object") return false;
  const photo = value as Partial<DispatchPhoto>;
  if (typeof photo.id !== "string" || typeof photo.cycleId !== "string" || typeof photo.url !== "string"
      || typeof photo.createdAt !== "string" || !Number.isFinite(Date.parse(photo.createdAt))
      || photo.fileKey !== `OrderPhotos/${photo.id}.jpg`
      || !/^OrderPhotos\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$/i.test(photo.fileKey)) return false;
  try {
    const url = new URL(photo.url);
    return url.protocol === "https:" && ["caribbeangoods-content-s3.s3.amazonaws.com", "caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com"].includes(url.hostname)
      && url.pathname === `/${photo.fileKey}` && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

export type DispatchPhotoOrder = {
  status: string;
  activeDispatchPhotoId?: string | null;
  dispatchCycleId?: string | null;
};

export const isDispatchStatus = (status: string) => status === "handoff" || status === "completed";

export function dispatchPhotoPatch(order: DispatchPhotoOrder, status: string, photo?: { id: string; cycleId: string }) {
  if (photo) {
    if (status !== "handoff") throw new Error("A preparation photo can only be added when the order is ready.");
    return { activeDispatchPhotoId: photo.id, dispatchCycleId: photo.cycleId };
  }
  if ((!isDispatchStatus(status) || !isDispatchStatus(order.status))
      && (order.activeDispatchPhotoId || order.dispatchCycleId)) {
    return { activeDispatchPhotoId: null, dispatchCycleId: null };
  }
  return {};
}

const MAX_INPUT_BYTES = 12 * 1024 * 1024;
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export function validatePhotoFile(file: Pick<File, "type" | "size">) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Choose a JPG, PNG or WebP photo. Convert HEIC photos to JPG first.");
  }
  if (!file.size || file.size > MAX_INPUT_BYTES) throw new Error("Choose a photo smaller than 12 MB.");
}

export async function prepareDispatchPhoto(file: File): Promise<File> {
  validatePhotoFile(file);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("This photo could not be read.");
    const ratio = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not prepare the photo.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      value => value ? resolve(value) : reject(new Error("This photo could not be prepared.")), "image/jpeg", 0.82
    ));
    if (blob.size > MAX_PHOTO_BYTES) throw new Error("This photo is still too large. Choose a smaller photo.");
    return new File([blob], "order-photo.jpg", { type: "image/jpeg" });
  } finally { URL.revokeObjectURL(url); }
}

export function addOrderPhotoToEmail(html: string, imageUrl: string, portalUrl: string) {
  const image = new URL(imageUrl);
  const portal = new URL(portalUrl);
  if (image.protocol !== "https:" || !/(^|\.)amazonaws\.com(\.cn)?$/.test(image.hostname)
      || !["https:", "http:"].includes(portal.protocol)) throw new Error("Invalid order photo link.");
  const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!));
  const section = `<table role="presentation" width="100%" style="max-width:600px;margin:24px auto;font-family:Arial,sans-serif"><tr><td style="padding:16px">
    <p style="font-weight:bold;color:#174b3d">Your order photo</p>
    <img src="${escape(image.href)}" alt="Your prepared coffee order" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0" />
    <p><a href="${escape(portal.href)}" style="color:#174b3d">View your order in My Orders</a></p>
    </td></tr></table>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => `${section}</body>`) : html + section;
}

type PhotoApiOptions = { endpoint: string; getToken: () => Promise<string> };
export function createDispatchPhotoApi({ endpoint, getToken }: PhotoApiOptions) {
  const base = endpoint.replace(/\/$/, "");
  const request = async (route: string, method: string, body: object) => {
    const token = await getToken();
    const response = await fetch(`${base}/s3/${route}`, { method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.message || "The photo could not be uploaded. Remove it to continue without a photo.");
    return data;
  };
  return {
    upload: async (photoId: string, cycleId: string, file: File, uploadedBy: string): Promise<DispatchPhoto> => {
      if (file.type !== "image/jpeg" || !file.size || file.size > MAX_PHOTO_BYTES) throw new Error("Choose a prepared JPG photo smaller than 2 MB.");
      const fileContent = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("The photo could not be read.")); reader.readAsDataURL(file);
      });
      const data = await request("uploadOrderPhoto", "PUT", { photoId, fileName: file.name, fileContent, contentType: file.type });
      const photo = { id: photoId, cycleId, fileName: "order-photo.jpg", createdAt: new Date().toISOString(), uploadedBy, url: data?.s3Url, fileKey: data?.fileKey };
      if (!isDispatchPhoto(photo)) throw new Error("The photo service returned an invalid image reference.");
      return photo;
    },
    remove: (fileKey: string) => request("deleteOrderPhoto", "DELETE", { fileKey }),
  };
}

// Upload first; notification retries must never invoke the status/inventory mutation again.
export async function performOrderStatusChange({ upload, update, notify }: {
  upload?: () => Promise<void>; update: () => Promise<void>; notify?: () => Promise<void>;
}): Promise<{ emailError: Error | null }> {
  await upload?.();
  await update();
  try { await notify?.(); return { emailError: null }; }
  catch (error) { return { emailError: error instanceof Error ? error : new Error("Email could not be sent.") }; }
}
