"use server";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

export async function setPassword(formData: FormData) {
  const sb = await supabaseServer();
  const password = String(formData.get("password") ?? "");
  if (password.length < 8) redirect(`/portal/welcome?error=${encodeURIComponent("Use at least 8 characters.")}`);
  const { error } = await sb.auth.updateUser({ password, data: { temp_password: false } });
  if (error) redirect(`/portal/welcome?error=${encodeURIComponent(error.message)}`);
  redirect(`/portal?message=${encodeURIComponent("Welcome! Your password is set.")}`);
}
