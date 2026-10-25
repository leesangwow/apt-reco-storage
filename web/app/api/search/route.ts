import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { cardId } from '@/lib/cards';

// 아파트 이름 검색. 단지(complexes)에서 찾고 그 단지의 매매 카드(평형)를 붙인다.
//
// search_text에는 표시 이름, 같은 단지로 연결된 실거래 이름들(이름이 바뀐 단지·동 범위로
// 나뉘어 신고된 단지), K-apt 정식 이름이 함께 들어 있다. 그래서 "헬리오시티"로도
// "헬리오시티아파트"로도 찾힌다. 카드가 이미 1평 그룹이라 예전처럼 평형 구간으로 접을 일이 없다.
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get('q')?.trim() ?? '';
  if (!q) return NextResponse.json([]);

  // 공백으로 분리, 각 토큰이 이름·구·동·시도 중 하나라도 포함되면 매칭
  const tokens = q.split(/\s+/).filter(Boolean);
  let query = supabase
    .from('complexes')
    .select('apt_key, name, merged_names, sido, gu, dong, year_built, hh')
    .limit(100);
  for (const tok of tokens) {
    query = query.or(`search_text.ilike.%${tok}%,gu.ilike.%${tok}%,dong.ilike.%${tok}%,sido.ilike.%${tok}%`);
  }
  const { data: complexes, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!complexes?.length) return NextResponse.json([]);

  const { data: cards, error: ce } = await supabase
    .from('sale_cards')
    .select('apt_key, pyeong, rep_area, avg_price, size_label, deal_count_12m, deal_count')
    .in('apt_key', complexes.map(c => c.apt_key))
    .order('pyeong');
  if (ce) return NextResponse.json({ error: ce.message }, { status: 500 });

  const byKey = new Map<string, typeof cards>();
  for (const c of cards ?? []) {
    const g = byKey.get(c.apt_key);
    if (g) g.push(c); else byKey.set(c.apt_key, [c]);
  }

  // 매매 카드가 없는 단지(전월세로만 연결된 단지)는 고를 평형이 없어 뺀다
  const result = complexes
    .filter(c => byKey.has(c.apt_key))
    .map(c => ({
      name: c.name, mergedNames: c.merged_names, sido: c.sido, gu: c.gu, dong: c.dong,
      year_built: c.year_built, hh: c.hh,
      variants: byKey.get(c.apt_key)!.map(v => ({
        aptId: cardId(v.apt_key, v.pyeong),
        pyeong: v.pyeong,
        area: Math.round(Number(v.rep_area)),
        price: v.avg_price == null ? null : Number(v.avg_price),   // 최근 6개월 거래가 없으면 null
        label: v.size_label,
        annualDeals: v.deal_count_12m,
        dealCount: v.deal_count,
      })),
    }));

  return NextResponse.json(result);
}
