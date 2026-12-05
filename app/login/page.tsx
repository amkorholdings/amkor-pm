import Image from "next/image";
import { requestPasswordReset, signIn, signUp } from "./actions";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string; message?: string; mode?: string }> }) {
  const { error, message, mode } = await searchParams;
  const isSignup = mode === "signup";
  if (mode === "reset") {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <form action={requestPasswordReset} className="card w-full max-w-sm space-y-4">
          <div>
            <Image src="/logo.png" alt="Amkor Holdings" width={640} height={101} priority className="mx-auto h-auto w-56" />
            <div className="text-sm text-slate-500">Reset your password</div>
          </div>
          {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
          <div><label className="label">Email</label><input name="email" type="email" className="input" required /></div>
          <button className="btn w-full justify-center">Send reset link</button>
          <a href="/login" className="link block text-center text-sm">Back to sign in</a>
        </form>
      </div>
    );
  }
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form action={isSignup ? signUp : signIn} className="card w-full max-w-sm space-y-4">
        <div>
          <Image src="/logo.png" alt="Amkor Holdings" width={640} height={101} priority className="mx-auto h-auto w-56" />
          <div className="text-sm text-slate-500">{isSignup ? "Create your account" : "Sign in"}</div>
        </div>
        {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
        {message && <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</div>}
        {isSignup && (
          <div><label className="label">Full name</label><input name="full_name" className="input" required /></div>
        )}
        <div><label className="label">Email</label><input name="email" type="email" className="input" required /></div>
        <div><label className="label">Password</label><input name="password" type="password" minLength={8} className="input" required /></div>
        <button className="btn w-full justify-center">{isSignup ? "Create account" : "Sign in"}</button>
        {!isSignup && <a href="/login?mode=reset" className="link block text-center text-sm">Forgot your password?</a>}
        <a href={isSignup ? "/login" : "/login?mode=signup"} className="link block text-center text-sm">
          {isSignup ? "Have an account? Sign in" : "New here? Create an account"}
        </a>
      </form>
    </div>
  );
}
