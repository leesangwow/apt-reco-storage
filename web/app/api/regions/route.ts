import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

// 가격대 탐색의 시도·시군구 목록.
//
// get_sido_list / get_gu_list는 v2 스키마의 regions 테이블을 읽는 함수다
// (local_data_preprocess/supabase/migrations/2026-10-25_v2_schema.sql). 함수가 없으면
// regions 테이블을 직접 읽는다 — 매매 카드가 있는 시도·시군구와 카드 수가 미리 계산돼 있어
// 예전처럼 화면용 집계를 페이지로 나눠 셀 필요가 없다.

type RegionRow = { sido: string; gu: string; card_count: number };

export async function GET(req: NextRequest) {
  const sido = req.nextUrl.searchParams.get('sido');

  try {
    if (!sido) {
      const { data, error } = await supabase.rpc('get_sido_list');
      if (!error) return NextResponse.json((data ?? []).map((r: { sido: string }) => r.sido));
      const { data: rows, error: e2 } = await supabase.from('regions').select('sido');
      if (e2) throw e2;
      return NextResponse.json([...new Set((rows ?? []).map(r => r.sido))].sort((a, b) => a.localeCompare(b, 'ko')));
    }

    const { data, error } = await supabase.rpc('get_gu_list', { p_sido: sido });
    if (!error) return NextResponse.json(data ?? []);
    const { data: rows, error: e2 } = await supabase.from('regions').select('sido, gu, card_count').eq('sido', sido).order('gu');
    if (e2) throw e2;
    return NextResponse.json(((rows ?? []) as RegionRow[]).map(r => ({ gu: r.gu, count: r.card_count })));
  } catch (e) {
    const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
