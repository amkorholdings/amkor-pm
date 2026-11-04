import { requireTenant } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { setPassword } from "./actions";

export default async function Welcome({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  await requireTenant();
  return (
    <form action={setPassword} className="card mx-auto max-w-sm space-y-4">
      <div className="h2">Choose a password</div>
      <Flash error={error} />
      <p className="text-sm text-slate-600">You&apos;ll use your email and this password to sign in to the resident portal.</p>
      <div><label className="label">Password</label><input name="password" type="password" minLength={8} className="input" required /></div>
      <button className="btn w-full justify-center">Save and continue</button>
    </form>
  );
}
