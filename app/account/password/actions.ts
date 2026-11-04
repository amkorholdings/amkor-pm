"use server";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

export async function setPassword(formData: FormData) {
  const sb = await supabaseServer();
  const password = String(formData.get("password") ?? "");
  if (password.length < 8) redirect(`/account/password?error=${encodeURIComponent("Use at least 8 characters.")}`);
  const { error } = await sb.auth.updateUser({ password, data: { temp_password: false } });
  if (error) redirect(`/account/password?error=${encodeURIComponent(error.message)}`);
  const { data: { user } } = await sb.auth.getUser();
  const { data: profile } = user ? await sb.from("profiles").select("role").eq("id", user.id).maybeSingle() : { data: null };
  redirect(profile?.role === "tenant" ? "/portal?message=Password%20updated." : "/?message=Password%20updated.");
}
