"use client";
import { useState } from "react";
import { addChargeOrCredit } from "../../actions";

const CHARGE_CATEGORIES: [string, string][] = [
  ["RENT", "Rent"],
  ["DEPOSIT", "Deposit"],
  ["PET_FEE", "Pet fee"],
  ["PET_RENT", "Pet rent"],
  ["LOT_RENT", "Lot rent"],
  ["PREPAID", "Prepaid"],
  ["NSF_FEE", "NSF fee"],
  ["LATE_FEE", "Late fee"],
  ["DAMAGE", "Damage"],
  ["UTILITY", "Utility"],
  ["REPAIR", "Repair"],
  ["OTHER", "Other"],
];

const CREDIT_CATEGORIES: [string, string][] = [
  ["RENT", "Rent"],
  ["DEPOSIT", "Deposit"],
  ["PET_FEE", "Pet fee"],
  ["PET_RENT", "Pet rent"],
  ["DAMAGE", "Damage"],
  ["UTILITY", "Utility"],
  ["OTHER", "Other"],
];

export function ChargeOrCreditForm({ leaseId, today }: { leaseId: string; today: string }) {
  const [type, setType] = useState<"charge" | "credit">("charge");
  const isCredit = type === "credit";

  return (
    <form action={addChargeOrCredit} className="card space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="h2">{isCredit ? "Add credit" : "Add charge"}</div>
        <select
          value={type}
          onChange={(e) => setType(e.target.value as "charge" | "credit")}
          className="input w-auto py-1 text-sm"
        >
          <option value="charge">Charge</option>
          <option value="credit">Credit</option>
        </select>
      </div>
      <input type="hidden" name="lease_id" value={leaseId} />
      <input type="hidden" name="entry_type" value={type} />
      <div className="space-y-1">
        <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
          {isCredit ? "Applies to" : "Category"}
        </label>
        <select name="category" className="input" key={type} defaultValue={isCredit ? "RENT" : "OTHER"}>
          {(isCredit ? CREDIT_CATEGORIES : CHARGE_CATEGORIES).map(([v, lbl]) => (
            <option key={v} value={v}>{lbl}</option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Description</label>
        <input name="description" className="input" required placeholder={isCredit ? "e.g. Handyman program — 6 hrs" : ""} />
      </div>
      <div className="space-y-1">
        <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Amount</label>
        <input name="amount" type="number" step="0.01" min="0.01" className="input" required />
      </div>
      <div className="space-y-1">
        <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
          {isCredit ? "Date" : "Due date"}
        </label>
        <input name="entry_date" type="date" defaultValue={today} className="input" required />
      </div>
      <button className="btn w-full">{isCredit ? "Add credit" : "Add charge"}</button>
    </form>
  );
}
