import type { SupabaseClient } from "@supabase/supabase-js";

export type Lang = "en" | "es";

const en = {
  "nav.home": "Home", "nav.pay": "Pay", "nav.autopay": "Autopay", "nav.payments": "Payments",
  "nav.maintenance": "Maintenance", "nav.documents": "Documents", "nav.profile": "Profile",
  "title.pay": "Make a payment", "title.autopay": "Autopay", "title.payments": "Payment history",
  "title.maintenance": "Maintenance requests", "title.documents": "Documents", "title.profile": "My profile",
  "btn.pay": "Pay now", "btn.autopay": "Set up autopay", "btn.newRequest": "New request", "btn.upload": "Upload", "btn.save": "Save",
  "home.hi": "Hi", "home.balance": "Balance due", "home.pastDue": "Past due", "home.lastPayment": "Last payment",
  "home.ledger": "View full ledger →",
  "home.draft": "Your lease is being prepared — you'll get a text when it's ready to sign.",
  "home.draftCharges": "Your move-in charges are below. You can pay them now.",
  "home.autopayOn": "Autopay is on", "home.autopayOff": "Autopay is off",
  "home.insMissing": "Renters insurance: not on file", "home.insExpires": "Renters insurance expires", "home.insExpired": "Renters insurance expired",
  "home.openMaint": "Open maintenance requests", "home.documents": "Documents",
  "home.questions": "Questions about your account? Call or text the office.",
  "pay.setup": "Online payments are being set up.",
  "pay.wu.title": "Pay with cash at Western Union — no fee from us",
  "pay.wu.receiver": "Receiver name", "pay.wu.bank": "Bank", "pay.wu.routing": "Routing number",
  "pay.wu.rent": "Account number for rent", "pay.wu.deposit": "Account number for your security deposit",
  "pay.wu.steps": "How to pay",
  "pay.wu.step1": "Find a Western Union near you", "pay.wu.step2": "Tell the agent you want to send money to a bank account in the United States",
  "pay.wu.step3": "Give the receiver name, bank, routing number and account number exactly as shown above",
  "pay.wu.step4": "Pay the amount plus Western Union's fee", "pay.wu.step5": "Keep your receipt — your payment posts automatically",
  "pay.wu.setup": "Cash payment numbers for your home are being set up — call or text",
  "pay.copy": "Copy", "pay.copied": "Copied",
  "pay.branch.title": "Pay at Nova / Truliant (CO-OP shared branch)",
  "pay.receipt.title": "Upload your deposit receipt",
} as const;

export type Key = keyof typeof en;

const es: Record<Key, string> = {
  "nav.home": "Inicio", "nav.pay": "Pagar", "nav.autopay": "Pago automático", "nav.payments": "Pagos",
  "nav.maintenance": "Mantenimiento", "nav.documents": "Documentos", "nav.profile": "Perfil",
  "title.pay": "Hacer un pago", "title.autopay": "Pago automático", "title.payments": "Historial de pagos",
  "title.maintenance": "Solicitudes de mantenimiento", "title.documents": "Documentos", "title.profile": "Mi perfil",
  "btn.pay": "Pagar ahora", "btn.autopay": "Activar pago automático", "btn.newRequest": "Nueva solicitud", "btn.upload": "Subir", "btn.save": "Guardar",
  "home.hi": "Hola", "home.balance": "Saldo pendiente", "home.pastDue": "Vencido", "home.lastPayment": "Último pago",
  "home.ledger": "Ver el historial completo →",
  "home.draft": "Estamos preparando su contrato — recibirá un mensaje de texto cuando esté listo para firmar.",
  "home.draftCharges": "Sus cargos de mudanza están abajo. Puede pagarlos ahora.",
  "home.autopayOn": "El pago automático está activo", "home.autopayOff": "El pago automático está desactivado",
  "home.insMissing": "Seguro de inquilino: no registrado", "home.insExpires": "El seguro de inquilino vence el", "home.insExpired": "El seguro de inquilino venció",
  "home.openMaint": "Solicitudes de mantenimiento abiertas", "home.documents": "Documentos",
  "home.questions": "¿Preguntas sobre su cuenta? Llame o envíe un mensaje a la oficina.",
  "pay.setup": "Los pagos en línea se están configurando.",
  "pay.wu.title": "Pague en efectivo en Western Union — sin cargo de nuestra parte",
  "pay.wu.receiver": "Nombre del beneficiario", "pay.wu.bank": "Banco", "pay.wu.routing": "Número de ruta (routing)",
  "pay.wu.rent": "Número de cuenta para la renta", "pay.wu.deposit": "Número de cuenta para su depósito de seguridad",
  "pay.wu.steps": "Cómo pagar",
  "pay.wu.step1": "Busque una sucursal de Western Union cerca de usted", "pay.wu.step2": "Dígale al agente que quiere enviar dinero a una cuenta bancaria en Estados Unidos",
  "pay.wu.step3": "Dé el nombre del beneficiario, el banco, el número de ruta y el número de cuenta exactamente como aparecen arriba",
  "pay.wu.step4": "Pague el monto más la tarifa de Western Union", "pay.wu.step5": "Guarde su recibo — su pago se registra automáticamente",
  "pay.wu.setup": "Los números para pagos en efectivo de su vivienda se están configurando — llame o envíe un mensaje al",
  "pay.copy": "Copiar", "pay.copied": "Copiado",
  "pay.branch.title": "Pague en Nova / Truliant (sucursal compartida CO-OP)",
  "pay.receipt.title": "Suba su recibo de depósito",
};

export const normLang = (v: string | null | undefined): Lang => (String(v ?? "").toLowerCase().startsWith("es") ? "es" : "en");

export function t(lang: Lang, key: Key): string {
  return (lang === "es" ? es[key] : en[key]) ?? en[key];
}

/** The signed-in tenant's preferred language (tenants.preferred_language). */
export async function tenantLang(sb: SupabaseClient, tenantId: string): Promise<Lang> {
  const { data } = await sb.from("tenants").select("preferred_language").eq("id", tenantId).maybeSingle();
  return normLang(data?.preferred_language);
}

/** 1 → "1st", 22 → "22nd" */
export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}
