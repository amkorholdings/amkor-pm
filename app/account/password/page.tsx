import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { setPassword } from "./actions";

export default async function Password({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const me = await currentUser();
  if (!me) redirect("/login");
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form action={setPassword} className="card w-full max-w-sm space-y-4">
        <div className="h2">Choose a new password</div>
        <Flash error={error} />
        <p className="text-sm text-slate-600">Signed in as {me.user.email}.</p>
        <div><label className="label">New password</label><input name="password" type="password" minLength={8} className="input" required autoFocus /></div>
        <button className="btn w-full justify-center">Save password</button>
      </form>
    </div>
  );
}
