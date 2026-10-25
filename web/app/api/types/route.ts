import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { parseCardId } from '@/lib/cards';

type Num = number | string | null;   // numeric 열은 문자열로 올 수 있다
interface TypeDbRow {
  area: Num; type_hh?: number | null; area_source?: string | null;
  avg_price?: Num; avg_deposit?: Num; deal_count: number;
  latest_price?: Num; latest_deposit?: Num; latest_floor: number | null; latest_contract_date: string | null;
  freshness: string; deal_count_12m: number; peak_price?: Num; peak_date?: string | null; latest_to_peak?: Num;
  latest_direct?: boolean | null; peak_direct?: boolean | null;
}
interface HistoryDbRow {
  deal_date: string; price: Num; area: Num; direct: boolean | null;
  prev_price: Num; prev_date: string | null; days_to_break: number | null;
}
interface YearDbRow { year: number; deals: number }
const num = (v: Num | undefined) => (v == null ? null : Number(v));

// 펼쳐 보기: 카드(단지 + 1평 그룹) 안의 타입별(전용면적) 값. 같은 34평이라도 84.94·84.98처럼
// 실제 타입이 여럿이다. 매매면 그 그룹의 최근 신고가 이력(최대 5건)과 연도별 거래 수
// (이 평형 / 단지 전체, 해제 제외·직거래 포함)도 함께 준다.
//   GET /api/types?id=A0004993-34&deal=buy|rent
export async function GET(req: NextRequest) {
  const card = parseCardId(req.nextUrl.searchParams.get('id'));
  if (!card) return NextResponse.json({ error: 'id required' }, { status: 400 });
  const rent = req.nextUrl.searchParams.get('deal') === 'rent';

  const typesQuery = rent
    ? supabase.from('rent_types')
        .select('area, avg_deposit, deal_count, latest_deposit, latest_floor, latest_contract_date, freshness, deal_count_12m')
        .eq('apt_key', card.aptKey).eq('pyeong', card.pyeong).order('area')
    : supabase.from('sale_types')
        .select('area, type_hh, area_source, avg_price, deal_count, latest_price, latest_floor, latest_contract_date, latest_direct, freshness, deal_count_12m, peak_price, peak_date, peak_direct, latest_to_peak')
        .eq('apt_key', card.aptKey).eq('pyeong', card.pyeong).order('area');
  const historyQuery = rent
    ? Promise.resolve({ data: [], error: null })
    : supabase.from('sale_peak_history')
        .select('deal_date, price, area, direct, prev_price, prev_date, days_to_break')
        .eq('apt_key', card.aptKey).eq('pyeong', card.pyeong).order('deal_date', { ascending: false });
  const none = Promise.resolve({ data: [] as YearDbRow[], error: null });
  const groupYearQuery = rent ? none
    : supabase.from('sale_group_year').select('year, deals').eq('apt_key', card.aptKey).eq('pyeong', card.pyeong);
  const complexYearQuery = rent ? none
    : supabase.from('complex_year').select('year, deals').eq('apt_key', card.aptKey);

  const [{ data: types, error }, { data: history, error: he }, { data: gy, error: ge }, { data: cy, error: ce }] =
    await Promise.all([typesQuery, historyQuery, groupYearQuery, complexYearQuery]);
  const err = error ?? he ?? ge ?? ce;
  if (err) return NextResponse.json({ error: err.message }, { status: 500 });

  // 연도별: 단지 전체 거래가 있는 해를 기준으로 이 평형 거래 수를 맞춰 붙인다 (없는 해는 0)
  const groupByYear = new Map(((gy ?? []) as YearDbRow[]).map(r => [r.year, r.deals]));
  const years = ((cy ?? []) as YearDbRow[])
    .map(r => ({ year: r.year, deals: groupByYear.get(r.year) ?? 0, complexDeals: r.deals }))
    .sort((a, b) => a.year - b.year);

  return NextResponse.json({
    types: ((types ?? []) as TypeDbRow[]).map(t => ({
      area: Number(t.area),
      hh: t.type_hh ?? null,
      areaSource: t.area_source ?? null,
      price: num(t.avg_price ?? t.avg_deposit),
      dealCount: t.deal_count,
      latestPrice: num(t.latest_price ?? t.latest_deposit),
      latestFloor: t.latest_floor,
      latestContractDate: t.latest_contract_date,
      latestDirect: t.latest_direct === true,
      freshness: t.freshness,
      annualDeals: t.deal_count_12m,
      peakPrice: num(t.peak_price),
      peakDate: t.peak_date ?? null,
      peakDirect: t.peak_direct === true,
      latestToPeak: num(t.latest_to_peak),
    })),
    peakHistory: ((history ?? []) as HistoryDbRow[]).map(h => ({
      date: h.deal_date, price: Number(h.price), area: num(h.area), direct: h.direct === true,
      prevPrice: num(h.prev_price), prevDate: h.prev_date, daysToBreak: h.days_to_break,
    })),
    years,
  });
}
