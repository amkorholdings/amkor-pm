/** Shapes for embedded selects (supabase-js can't infer to-one relationships without generated types). */
export type LeaseRef = {
  id: string;
  status: "draft" | "active" | "eviction" | "ended";
  units: { id: string; unit_number: string; properties: { name: string } };
};
