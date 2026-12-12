import Image from "next/image";
import Link from "next/link";
import { AppNav } from "@/components/nav";
import { requireStaff } from "@/lib/auth";
import { signOut } from "@/app/login/actions";
import { AIAssistant } from "@/components/ai-assist/AIAssistant";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requireStaff();
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-slate-200 bg-white md:min-h-screen md:w-56 md:border-b-0 md:border-r">
        <div className="px-4 py-3 md:px-5 md:py-4">
          <Link href="/" className="block" aria-label="Amkor Holdings — home">
            <Image src="/logo.png" alt="Amkor Holdings — Quality Affordable Housing" width={640} height={101} priority className="h-auto w-44 md:w-full" />
          </Link>
          <div className="mt-1 text-xs text-slate-500">Property Manager</div>
        </div>
        <AppNav />
        <form action={signOut} className="hidden px-5 py-4 text-xs text-slate-500 md:block">
          <div className="truncate">{user.email}</div>
          <button className="mt-1 text-emerald-700 hover:underline">Sign out</button>
        </form>
      </aside>
      <main className="flex-1 p-4 md:p-8">{children}</main>
      <AIAssistant />
    </div>
  );
}
