import { signOut } from "@/app/login/actions";

export default async function NotAuthorized({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card max-w-md text-center">
        <div className="h2">{reason === "unlinked" ? "Your account isn't linked yet" : "No access"}</div>
        <p className="text-sm text-slate-600">
          {reason === "unlinked"
            ? "We couldn't match this email to a tenant on file. Sign up with the email address your property manager has for you, or ask them to send you a portal invite."
            : "This login doesn't have access to that page."}
        </p>
        <form action={signOut} className="mt-4"><button className="link text-sm">Sign out</button></form>
      </div>
    </div>
  );
}
