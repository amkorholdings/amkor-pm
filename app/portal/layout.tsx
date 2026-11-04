import Link from "next/link";
import { requireTenant } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signOut } from "@/app/login/actions";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requireTenant();
  const path = (await headers()).get("x-pathname") ?? "";
  if (user.user_metadata?.temp_password && !path.startsWith("/portal/welcome")) redirect("/portal/welcome");
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Link href="/portal" className="text-sm font-bold text-emerald-800">Amkor Holdings <span className="font-normal text-slate-500">· Resident portal</span></Link>
          <form action={signOut} className="text-xs text-slate-500">
            <span className="mr-2 hidden sm:inline">{user.email}</span>
            <button className="text-emerald-700 hover:underline">Sign out</button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-3xl p-4 md:py-8">{children}</main>
    </div>
  );
}
