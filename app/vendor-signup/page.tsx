import { VendorForm } from "./form";

export default async function VendorSignup({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const sp = await searchParams;
  if (sp.done) {
    return (
      <div className="space-y-3">
        <h1 className="h1">Thank you</h1>
        <p className="text-slate-700">We received your information and will review it. If we have work that fits, we will call or text you.</p>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div>
        <h1 className="h1">Work with Amkor Holdings</h1>
        <p className="mt-1 text-slate-700">We manage rental homes in the Hickory and Gastonia areas and use local contractors for repairs and make-ready work. Tell us what you do and show us some of your work.</p>
      </div>
      <VendorForm error={sp.error} />
    </div>
  );
}
