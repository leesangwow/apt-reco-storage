import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@supabase/supabase-js';
import { ADMIN_COOKIE, verifyToken } from '@/lib/admin-auth';

export const dynamic = 'force-dynamic';

/**
 * 데이터 동기화 현황. 데이터는 이 앱이 수집하지 않고, 기준정보 처리 레포(local_data_preprocess)가
 * 로컬에서 수집·계산해 Supabase에 바뀐 행만 올린다 (scripts/publish.py sync).
 *
 * sync_runs는 RLS로 anon 접근이 막혀 있으므로 service_role 키로 읽는다.
 * 이 키는 절대 클라이언트로 나가면 안 되며, 이 라우트 안에서만 쓴다.
 */
function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

type Changes = Record<string, { insert: number; update: number; delete: number }>;

interface SyncRun {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: string;
  mode: string;
  as_of: string | null;
  changes: Changes | null;
  note: string | null;
}

export async function GET() {
  // proxy.ts에서 이미 막지만, Next.js 문서 권고대로 라우트 안에서도 다시 검사한다.
  const store = await cookies();
  if (!verifyToken(store.get(ADMIN_COOKIE)?.value)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const supabase = adminClient();
  if (!supabase) {
    return NextResponse.json(
      { error: 'SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다' },
      { status: 500 },
    );
  }

  // 동기화는 주 2회라 30건이면 약 넉 달을 덮는다
  const [runsRes, statusRes, regionsRes] = await Promise.all([
    supabase.from('sync_runs').select('*').order('id', { ascending: false }).limit(30),
    supabase.from('data_status').select('as_of, synced_at').eq('id', 1).maybeSingle(),
    supabase.from('regions').select('sido, card_count'),
  ]);
  const err = runsRes.error ?? statusRes.error ?? regionsRes.error;
  if (err) return NextResponse.json({ error: err.message }, { status: 500 });

  // 시도별 매매 카드 수 (regions는 시군구 단위라 합친다)
  const bySido = new Map<string, number>();
  for (const r of regionsRes.data ?? []) bySido.set(r.sido, (bySido.get(r.sido) ?? 0) + Number(r.card_count));

  const runs = ((runsRes.data ?? []) as SyncRun[]).map(r => {
    const tables = Object.values(r.changes ?? {});
    return {
      id: r.id,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      status: r.status,
      mode: r.mode,
      asOf: r.as_of,
      inserts: tables.reduce((s, t) => s + t.insert, 0),
      updates: tables.reduce((s, t) => s + t.update, 0),
      deletes: tables.reduce((s, t) => s + t.delete, 0),
      changes: r.changes,
      note: r.note,
    };
  });

  return NextResponse.json({
    asOf: statusRes.data?.as_of ?? null,
    syncedAt: statusRes.data?.synced_at ?? null,
    runs,
    sidos: Array.from(bySido, ([sido, cards]) => ({ sido, cards })).sort((a, b) => b.cards - a.cards),
    generatedAt: new Date().toISOString(),
  });
}
