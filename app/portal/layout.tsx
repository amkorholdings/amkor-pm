import Link from "next/link";
import Image from "next/image";
import { requireTenant } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signOut } from "@/app/login/actions";
import PortalNav from "@/components/portal-nav";
import { tenantLang } from "@/lib/portal-i18n";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const { user, sb, tenantId } = await requireTenant();
  const path = (await headers()).get("x-pathname") ?? "";
  if (user.user_metadata?.temp_password && !path.startsWith("/portal/welcome")) redirect("/portal/welcome");
  const lang = await tenantLang(sb, tenantId);
  const welcome = path.startsWith("/portal/welcome");
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Link href="/portal" className="flex items-center gap-3" aria-label="Amkor Holdings — resident portal home"><Image src="/logo.png" alt="Amkor Holdings" width={640} height={101} priority className="h-auto w-40 sm:w-48" /><span className="hidden text-xs text-slate-500 sm:inline">Resident portal</span></Link>
          <form action={signOut} className="text-xs text-slate-500">
            <span className="mr-2 hidden sm:inline">{user.email}</span>
            <button className="text-emerald-700 hover:underline">Sign out</button>
          </form>
        </div>
      </header>
      {!welcome && <PortalNav lang={lang} />}
      <main className="mx-auto max-w-3xl p-4 md:py-8">{children}</main>
    </div>
  );
}
