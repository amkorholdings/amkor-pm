import { NextResponse, type NextRequest } from 'next/server';
import { authAgent, isResponse } from '@/lib/api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { currentUser } from '@/lib/auth';
import { REPORTS, runReport, type ReportName } from '@/lib/reports';
import { toCsv } from '@/lib/accounting';

// GET /api/v1/reports/:report?year=2026&owner_id=<uuid>&format=csv|json
// Agents use the bearer token; staff can open the same URL in the browser while signed in.
export async function GET(request: NextRequest, ctx: { params: Promise<{ report: string }> }) {
  const params = await ctx.params;
  if (!(params.report in REPORTS)) return NextResponse.json({ error: `Unknown report. Use one of ${Object.keys(REPORTS).join(', ')}` }, { status: 404 });

  let db;
  if (request.headers.get('authorization')) {
    const agent = await authAgent(request, 'read');
    if (isResponse(agent)) return agent;
    db = supabaseAdmin();
  } else {
    const me = await currentUser();
    if (!me || !['manager', 'staff'].includes(me.profile?.role ?? '')) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
    db = me.sb; // row level security limits this to staff
  }

  const sp = request.nextUrl.searchParams;
  const year = Number(sp.get('year') ?? new Date().getFullYear());
  const entity = sp.get('owner_id') || null;
  try {
    const rows = await runReport(db, params.report as ReportName, entity, year);
    if (sp.get('format') === 'csv') {
      return new NextResponse(toCsv(rows), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${params.report}-${year}.csv"`,
        },
      });
    }
    return NextResponse.json({ report: params.report, year, owner_id: entity, rows });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
