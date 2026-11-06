import "server-only";
import { createHmac, timingSafeEqual } from "crypto";
import { getSecrets } from "./secrets";

// WhatsApp Business Platform (Meta Cloud API). Contractors message our WhatsApp number like any chat;
// photos and PDFs of receipts are saved and handed to Brook. Keys: Accounting → Connections.
const GRAPH = "https://graph.facebook.com/v21.0";

export async function whatsappConfig() {
  const s = await getSecrets();
  if (!s.whatsapp_access_token || !s.whatsapp_phone_number_id) return null;
  return { token: s.whatsapp_access_token, phoneNumberId: s.whatsapp_phone_number_id, appSecret: s.whatsapp_app_secret, verifyToken: s.whatsapp_verify_token };
}

/** Meta signs each webhook with the app secret (X-Hub-Signature-256: sha256=<hex>). */
export function validSignature(raw: string, header: string | null, appSecret: string | null) {
  if (!appSecret) return false;
  const expected = "sha256=" + createHmac("sha256", appSecret).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(header ?? "");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Downloads an image/document a contractor sent. Returns the bytes and type. */
export async function downloadMedia(mediaId: string, token: string) {
  const meta = await fetch(`${GRAPH}/${mediaId}`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json());
  if (!meta?.url) throw new Error(`WhatsApp media ${mediaId}: ${meta?.error?.message ?? "no url"}`);
  const res = await fetch(meta.url, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`WhatsApp media download: HTTP ${res.status}`);
  return { bytes: Buffer.from(await res.arrayBuffer()), mime: (meta.mime_type as string) ?? "application/octet-stream" };
}

/** Sends a plain text reply. Free-form replies are allowed within 24 hours of the contractor's last message. */
export async function sendWhatsApp(to: string, text: string) {
  const cfg = await whatsappConfig();
  if (!cfg) throw new Error("WhatsApp isn't connected");
  const res = await fetch(`${GRAPH}/${cfg.phoneNumberId}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text } }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message ?? `HTTP ${res.status}`);
  return j.messages?.[0]?.id as string | undefined;
}
