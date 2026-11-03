import { createClient } from './supabase/server';

export type TenantContext = {
  userId: string;
  person: { id: string; first_name: string; last_name: string; email: string | null };
  lease: { id: string; unit_id: string; monthly_rent: number };
};

// The signed-in tenant and their one active lease. Reads go through RLS, so a tenant only ever sees their own.
export async function getTenant(): Promise<TenantContext | { error: 'signed-out' | 'no-lease' }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'signed-out' };

  const { data: person } = await supabase
    .from('people')
    .select('id, first_name, last_name, email')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  const { data: leases } = await supabase.from('leases').select('id, unit_id, monthly_rent').eq('status', 'active');
  if (!person || !leases || leases.length !== 1) return { error: 'no-lease' };

  return { userId: user.id, person, lease: { ...leases[0], monthly_rent: Number(leases[0].monthly_rent) } };
}
