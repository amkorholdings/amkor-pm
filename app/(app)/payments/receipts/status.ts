export const RECEIPT_STATUSES = ["received", "reading", "posted_unverified", "verified", "mismatch", "not_found", "rejected", "manual"] as const;
export const receiptTone: Record<string, string> = {
  received: "bg-slate-100 text-slate-700", reading: "bg-sky-100 text-sky-800", posted_unverified: "bg-amber-100 text-amber-800",
  verified: "bg-emerald-100 text-emerald-800", mismatch: "bg-orange-100 text-orange-800", not_found: "bg-red-100 text-red-800",
  rejected: "bg-slate-100 text-slate-500", manual: "bg-orange-100 text-orange-800",
};
export const receiptLabel = (s: string) => s.replaceAll("_", " ");
