"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseMail } from "@/lib/supabase/mail";

export async function signIn(formData: FormData) {
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword({
    email: String(formData.get("email")),
    password: String(formData.get("password")),
  });
  if (error) redirect("/login?error=" + encodeURIComponent(error.message));
  redirect("/");
}

export async function signUp(formData: FormData) {
  const sb = supabaseMail();
  const h = await headers();
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? h.get("origin") ?? `https://${h.get("host")}`;
  const { error } = await sb.auth.signUp({
    email: String(formData.get("email")),
    password: String(formData.get("password")),
    options: { data: { full_name: String(formData.get("full_name") || "") }, emailRedirectTo: `${origin}/auth/finish?next=/` },
  });
  if (error) redirect("/login?error=" + encodeURIComponent(error.message));
  redirect("/login?message=" + encodeURIComponent("Account created. Check your email and tap the confirmation link to finish signing in."));
}

export async function signOut() {
  const sb = await supabaseServer();
  await sb.auth.signOut();
  redirect("/login");
}

export async function requestPasswordReset(formData: FormData) {
  const sb = supabaseMail();
  const h = await headers();
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? h.get("origin") ?? `https://${h.get("host")}`;
  const email = String(formData.get("email") ?? "").trim();
  if (!email) redirect("/login?mode=reset&error=" + encodeURIComponent("Enter your email address."));
  await sb.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/auth/finish?next=/account/password` });
  // Same message whether or not the email exists, so addresses can't be probed.
  redirect("/login?message=" + encodeURIComponent("If that email has an account, a reset link is on its way. Check your inbox (and spam)."));
}
