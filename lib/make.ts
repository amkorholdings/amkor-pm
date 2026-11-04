import "server-only";

/**
 * Make.com data-store access (zone us1). Needs MAKE_API_TOKEN in Vercel (Make → profile → API access, scopes
 * datastores:read + datastores:write). The token never leaves the server.
 */
const ZONE = process.env.MAKE_ZONE ?? "https://us1.make.com";
export const APPLICANTS_STORE = Number(process.env.MAKE_APPLICANTS_STORE ?? 89421);
export const OPS_LOG_STORE = Number(process.env.MAKE_OPS_LOG_STORE ?? 92329);

export const makeConfigured = () => !!process.env.MAKE_API_TOKEN;

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = process.env.MAKE_API_TOKEN;
  if (!token) throw new Error("MAKE_API_TOKEN is not set");
  const res = await fetch(`${ZONE}/api/v2${path}`, {
    ...init,
    headers: { Authorization: `Token ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Make ${res.status} ${path}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

export type MakeRecord = { key: string; data: Record<string, unknown> };

/** Every record in a data store, paged. */
export async function listRecords(storeId: number, max = 5000): Promise<MakeRecord[]> {
  const out: MakeRecord[] = [];
  const limit = 500;
  for (let offset = 0; offset < max; offset += limit) {
    const page = await call<{ records: MakeRecord[] }>(`/data-stores/${storeId}/data?pg[limit]=${limit}&pg[offset]=${offset}`);
    out.push(...(page.records ?? []));
    if ((page.records ?? []).length < limit) break;
  }
  return out;
}

export async function getRecord(storeId: number, key: string): Promise<MakeRecord | null> {
  try { return await call<MakeRecord>(`/data-stores/${storeId}/data/${encodeURIComponent(key)}`); }
  catch (e) { if (/Make 404/.test((e as Error).message)) return null; throw e; }
}

/** Partial update of a record's fields (other fields untouched). */
export async function patchRecord(storeId: number, key: string, data: Record<string, unknown>) {
  return call(`/data-stores/${storeId}/data/${encodeURIComponent(key)}`, { method: "PATCH", body: JSON.stringify({ data }) });
}
