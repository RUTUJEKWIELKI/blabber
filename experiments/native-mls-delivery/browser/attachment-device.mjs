// Local browser proof only. Reuse production-candidate file boundary and
// maintained MLS operations, and keep metadata beside the MLS client.
import { device } from "./device.mjs";
import { downloadNativeAttachment, readAuthenticatedNativeAttachment, uploadNativeAttachment,
  NATIVE_ATTACHMENT_CONTENT_TYPE } from "../../../apps/web/src/lib/e2ee/native-attachments.ts";
const text = new TextDecoder("utf-8", { fatal: true });
let uploaded;
const port = {
  async uploadCiphertext(bytes, signal) {
    uploaded = Uint8Array.from(bytes);
    const response = await fetch("/_attachment/blob", { method: "POST", body: bytes,
      headers: { "content-type": NATIVE_ATTACHMENT_CONTENT_TYPE }, redirect: "error", signal });
    if (!response.ok) throw new Error("local opaque upload failed");
    return response.json();
  },
  downloadCiphertext(id, signal) {
    return fetch("/_attachment/blob/" + encodeURIComponent(id), { redirect: "error", signal });
  },
};
export const attachmentDevice = {
  ...device,
  async sendFile({ name, mime, content }) {
    const payload = await uploadNativeAttachment(new File([content], name, { type: mime }), port);
    try {
      const a = readAuthenticatedNativeAttachment(payload)?.attachment;
      if (!a || !uploaded) throw new Error("local attachment fixture incomplete");
      const observed = new TextDecoder().decode(uploaded);
      const opaque = [name, mime, content, a.encryption.key.k, a.encryption.iv, a.encryption.hashes.sha256].every(marker => !observed.includes(marker));
      // Actual CoreCrypto encryptMessage is called by device.send. Neither
      // the original name nor the file key is returned to the runner.
      const seq = await device.send(text.decode(payload));
      return { seq, encryptedBytesContainNoPrivateMarkers: opaque };
    } finally { payload.fill(0); uploaded = undefined; }
  },
  async readFile({ seq, name, content }) {
    // CoreCrypto authenticates/decrypts the MLS application event in the
    // device fixture; only then can its file descriptor be used.
    const payload = new TextEncoder().encode(await device.read(seq));
    try {
      const { name: recovered, blob } = await downloadNativeAttachment(payload, port);
      return { sameName: recovered === name, sameContent: await blob.text() === content,
        opaqueDownload: blob.type === NATIVE_ATTACHMENT_CONTENT_TYPE };
    } finally { payload.fill(0); }
  },
};
