import { requireStaff } from "@/lib/auth";
import { searchAll } from "@/lib/search";
import { SearchResultsView } from "@/components/search-results";

export const dynamic = "force-dynamic";

/** Search everything: unit number, tenant name / phone / email, or an amount. */
export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const { sb } = await requireStaff();
  const r = await searchAll(sb, q);
  return (
    <div className="space-y-6">
      <h1 className="h1">Search</h1>
      <form className="flex gap-2">
        <input name="q" defaultValue={q} autoFocus placeholder="Unit number, tenant name, phone, or an amount like 975" className="input max-w-lg" />
        <button className="btn">Search</button>
      </form>
      {q.trim() && <SearchResultsView r={r} />}
    </div>
  );
}
