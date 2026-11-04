import { AppNav } from "@/components/nav";
import { requireStaff } from "@/lib/auth";
import { signOut } from "@/app/login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requireStaff();
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-slate-200 bg-white md:min-h-screen md:w-56 md:border-b-0 md:border-r">
        <div className="px-5 py-4">
          <div className="text-sm font-bold text-emerald-800">Amkor Holdings</div>
          <div className="text-xs text-slate-500">Property Manager</div>
        </div>
        <AppNav />
        <form action={signOut} className="hidden px-5 py-4 text-xs text-slate-500 md:block">
          <div className="truncate">{user.email}</div>
          <button className="mt-1 text-emerald-700 hover:underline">Sign out</button>
        </form>
      </aside>
      <main className="flex-1 p-4 md:p-8">
        <form action="/search" className="mb-6 flex max-w-xl gap-2">
          <input name="q" placeholder="Search units, tenants, amounts…" aria-label="Search" className="input" />
          <button className="btn-ghost">Search</button>
        </form>
        {children}
      </main>
    </div>
  );
}
