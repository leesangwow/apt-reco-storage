// 매매·전월세 카드 공통 처리 (v2 데이터: sale_cards / rent_cards).
//
// 카드 하나 = 단지(apt_key) + 1평 그룹(pyeong). 예전 apts 행은 (단지명, 구, 동, 전용면적)이라
// 같은 34평이 84.28·84.74·84.97로 쪼개져 화면에서 접어야 했지만(예전 lib/tier.ts), v2 카드는
// 이미 1평 그룹이라 접을 것이 없다. 타입별(전용면적) 값은 /api/types가 따로 준다.
//
// 화면이 주고받는 식별자는 'A0004993-34' (apt_key-평형). 매매와 전월세가 같은 식별자를 쓴다.
// 값은 로컬 기준정보 처리 레포(local_data_preprocess)가 미리 계산해 올린다. 여기서 계산하는 것은
// 단지당 대표 카드를 고르는 일뿐이다.
import { supabase } from '@/lib/supabase';
import { NEIGHBORS } from '@/lib/regions';

export type DealKind = 'sale' | 'rent';

export function cardId(aptKey: string, pyeong: number): string {
  return `${aptKey}-${pyeong}`;
}

export function parseCardId(id: string | null): { aptKey: string; pyeong: number } | null {
  const m = /^(A\d{7})-(\d{1,3})$/.exec(id ?? '');
  return m ? { aptKey: m[1], pyeong: Number(m[2]) } : null;
}

// 테이블마다 가격 열 이름만 다르다 (매매 avg_price / 전월세 avg_deposit, 억 원)
const SPEC = {
  sale: { table: 'sale_cards', price: 'avg_price', latest: 'latest_price',
          avgDeals: 'sale_avg_deals', dealPrice: 'price', dealExtra: ', direct',
          extra: 'type_count, rep_area, latest_direct, peak_price, peak_date, peak_area, peak_direct, prev_peak_price, days_to_break, record_count, latest_to_peak, jeonse_ratio, flow_summary' },
  rent: { table: 'rent_cards', price: 'avg_deposit', latest: 'latest_deposit',
          avgDeals: 'rent_avg_deals', dealPrice: 'deposit', dealExtra: '',
          extra: 'rep_area, jeonse_ratio, monthly_new_count, monthly_avg_deposit, monthly_avg_rent, renewal_median_increase' },
} as const;

const COMMON = 'apt_key, pyeong, name, sido, gu, dong, year_built, hh, deal_count, latest_date, oldest_date, latest_floor, latest_contract_date, freshness, deal_count_12m, size_tier, size_label';

export function columns(kind: DealKind): string {
  const s = SPEC[kind];
  // 지도 링크에 쓰는 도로명주소는 단지 테이블에서 함께 받는다 (외래키 embed)
  return `${COMMON}, ${s.price}, ${s.latest}, ${s.extra}, complexes(road_address, merged_names, naver_no)`;
}

// PostgREST 행. 열이 많고 매매·전월세가 달라 느슨하게 둔다 (예전 라우트와 같은 방식)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

// 화면에 내보내는 한 건. 예전 응답과 같은 이름을 쓰고 v2에서 생긴 값을 더한다.
export function toItem(kind: DealKind, r: Row) {
  const s = SPEC[kind];
  // 대표 타입 전용면적. 비어 있으면(타입 정보가 없는 단지) 평형에서 거꾸로 셈한다 (정렬·표시용 근사)
  const area = r.rep_area != null ? Number(r.rep_area) : Math.round(r.pyeong * 3.3058 * 0.75 * 100) / 100;
  return {
    id: cardId(r.apt_key, r.pyeong), aptKey: r.apt_key as string,
    name: r.name, sido: r.sido, gu: r.gu, dong: r.dong,
    address: (r.complexes?.road_address as string | undefined) ?? null,
    // 한 단지로 합쳐진 매매 실거래 이름들 (벽적골두산 · 벽적골우성 · 벽적골한신). 하나면 null
    mergedNames: (r.complexes?.merged_names as string | undefined) ?? null,
    naverNo: r.complexes?.naver_no != null ? Number(r.complexes.naver_no) : null,   // 네이버 부동산 단지번호
    price: Number(r[s.price]),
    pyeong: r.pyeong,
    area: Math.round(area),
    areaExact: area,
    sizeTier: r.size_tier, sizeLabel: r.size_label,
    year: r.year_built, hh: r.hh,
    km: null, mins: null,
    dealCount: r.deal_count, annualDeals: r.deal_count_12m,
    latestDate: r.latest_date, freshness: r.freshness,
    latestPrice: Number(r[s.latest]),
    latestFloor: r.latest_floor,
    latestContractDate: r.latest_contract_date,
    // v2에서 생긴 값 (매매). 직거래는 빼지 않고 화면에 '직'으로만 표시한다 (거래유형은 2021-11 계약분부터)
    latestDirect: r.latest_direct === true,
    typeCount: r.type_count ?? null,
    peakPrice: r.peak_price != null ? Number(r.peak_price) : null,
    peakDate: r.peak_date ?? null,
    peakArea: r.peak_area != null ? Number(r.peak_area) : null,
    peakDirect: r.peak_direct === true,
    latestToPeak: r.latest_to_peak != null ? Number(r.latest_to_peak) : null,
    jeonseRatio: r.jeonse_ratio != null ? Number(r.jeonse_ratio) : null,
    flowSummary: (r.flow_summary as string | undefined) ?? null,   // 흐름 요약 1~2문장 (매매)
  };
}

const MAX_COMPLEXES = 100;   // 화면에 보여줄 단지 수 상한
const FETCH_ROWS = 500;      // 같은 단지의 여러 평형이 하나로 접히므로 넉넉히 받는다

/**
 * 추천 목록. 매매(/api/recommend)와 전월세(/api/rent)가 같은 로직이라 여기 둔다.
 * 쿼리 파라미터는 예전과 같다 (aptId는 카드 식별자 문자열로 바뀌었다).
 */
export async function recommend(kind: DealKind, p: URLSearchParams) {
  const s = SPEC[kind];
  const cols = columns(kind);
  const card = parseCardId(p.get('aptId'));
  const scope           = p.get('scope')           ?? 'gu';
  const sort            = p.get('sort')            ?? 'diff';
  const dir             = p.get('dir')             ?? 'asc';
  const band            = p.get('band')            ?? '5%';
  const freshnessFilter = p.get('freshnessFilter');
  const regionId        = p.get('regionId');

  // 가격대 탐색 모드
  const priceMode  = !card && !!p.get('price');
  const priceParam = Number(p.get('price') ?? '0');
  const sidoParam  = p.get('sido') ?? '';
  const guParam    = p.get('gu')   ?? '';
  if (!card && !priceMode) return { status: 400, body: { error: 'aptId or price required' } };

  let base: Row | null = null;
  let myPrice = priceParam;
  if (card) {
    const { data, error } = await supabase.from(s.table).select(cols)
      .eq('apt_key', card.aptKey).eq('pyeong', card.pyeong).single();
    // 전월세 화면은 404를 "전세 정보 없음"으로 보여준다
    if (error || !data) return { status: 404, body: { error: kind === 'rent' ? 'base apt not found in rent data' : 'base apt not found' } };
    base = data as Row;
    myPrice = Number(base[s.price]);
  }

  const PRICE_BAND = band === '5%'  ? myPrice * 0.05
                   : band === '10%' ? myPrice * 0.1
                   : Number(band);

  const refSido  = priceMode ? sidoParam : String(base!.sido);
  const refGu    = priceMode ? guParam   : String(base!.gu);
  const refDong  = priceMode ? ''        : String(base!.dong);
  const sidoOnly = priceMode && !refGu;

  // 쿼리 빌드. 가격차순은 기준가 아래·위를 따로 받아야 해서 두 번 만든다.
  const buildQuery = () => {
    let query = supabase.from(s.table).select(cols)
      .gte(s.price, myPrice - PRICE_BAND)
      .lte(s.price, myPrice + PRICE_BAND);

    if (regionId) {
      if (regionId.includes('/')) {
        const [sido, gu] = regionId.split('/');      // 시군구 단위: "서울특별시/강남구"
        query = query.eq('sido', sido).eq('gu', gu);
      } else {
        query = query.eq('sido', regionId);         // 시도 전체: "서울특별시"
      }
    } else {
      switch (scope) {
        case 'dong':
          if (sidoOnly) query = query.eq('sido', refSido);
          else if (priceMode) query = query.eq('sido', refSido).eq('gu', refGu);
          else query = query.eq('sido', refSido).eq('gu', refGu).eq('dong', refDong);
          break;
        case 'gu':
          query = (sidoOnly || !refGu) ? query.eq('sido', refSido) : query.eq('sido', refSido).eq('gu', refGu);
          break;
        case 'all':
          query = query.eq('sido', refSido);
          break;
        case 'neighbors': {
          const neighborSidos = NEIGHBORS[refSido] ?? [];
          query = neighborSidos.length > 0 ? query.in('sido', neighborSidos) : query.eq('sido', refSido);
          break;
        }
      }
    }

    if (freshnessFilter === 'fresh_high') query = query.eq('freshness', 'fresh_high');
    else if (freshnessFilter === 'fresh_mid_up') query = query.in('freshness', ['fresh_high', 'fresh_mid']);
    return query;
  };

  // 같은 단지의 다른 평형. 59㎡와 84㎡는 가격이 크게 벌어져 본 목록의 band에 안 걸리므로
  // band 없이 따로 받는다. 카드가 1평 그룹이라 기준 카드 하나만 빼면 된다.
  const sameComplexQuery = base
    ? supabase.from(s.table).select(cols).eq('apt_key', base.apt_key).neq('pyeong', base.pyeong).order('pyeong')
    : null;

  // 기준 카드 평균가의 근거: 평균에 쓴 거래 (최대 3건, 최근순). 직거래·저층이 섞여 평균이 낮아진 이유를 보여준다
  const avgDealsQuery = base
    ? supabase.from(s.avgDeals).select(`seq, contract_date, ${s.dealPrice}, floor, area${s.dealExtra}`)
        .eq('apt_key', base.apt_key).eq('pyeong', base.pyeong).order('seq')
    : null;

  // 정렬을 DB에 맡겨 정확한 상위 N을 받는다 (조건에 맞는 곳이 500을 넘을 수 있다).
  const asc = dir === 'asc';
  const ORDER_COL: Record<string, string> = {
    price: s.price, area: 'rep_area', year: 'year_built', deals: 'deal_count_12m',
  };
  const listQueries = ORDER_COL[sort]
    ? [buildQuery().order(ORDER_COL[sort], { ascending: asc, nullsFirst: false }).limit(FETCH_ROWS)]
    : [
        buildQuery().lte(s.price, myPrice).order(s.price, { ascending: false }).limit(FETCH_ROWS),
        buildQuery().gt(s.price,  myPrice).order(s.price, { ascending: true  }).limit(FETCH_ROWS),
      ];

  const none = Promise.resolve({ data: [] as Row[], error: null });
  const [sameRes, avgDealsRes, ...listRes] = await Promise.all([
    sameComplexQuery ?? none,
    avgDealsQuery ?? none,
    ...listQueries,
  ]);
  const listErr = listRes.find(r => r.error)?.error;
  if (listErr) return { status: 500, body: { error: listErr.message } };
  const rows = listRes.flatMap(r => (r.data ?? []) as Row[]);
  const truncated = listRes.some(r => (r.data?.length ?? 0) >= FETCH_ROWS);

  // 서버에서도 화면과 같은 기준으로 줄을 세운다. 가격차순은 두 묶음을 합쳐 순서가 섞여 있다.
  const gap = (r: Row) => Math.abs(Number(r[s.price]) - myPrice);
  const areaOf = (r: Row) => Number(r.rep_area ?? r.pyeong);
  const cmp = (a: Row, b: Row) => {
    let v = 0;
    if      (sort === 'price') v = Number(a[s.price]) - Number(b[s.price]);
    else if (sort === 'area')  v = areaOf(a) - areaOf(b);
    else if (sort === 'year')  v = (a.year_built ?? 0) - (b.year_built ?? 0);
    else if (sort === 'deals') v = Number(a.deal_count_12m ?? 0) - Number(b.deal_count_12m ?? 0);
    else                       v = gap(a) - gap(b);
    return asc ? v : -v;
  };

  // 단지당 카드 1장. 대표는 지금 정렬에서 맨 앞에 오는 평형이고, 같은 band에 함께 걸린
  // 같은 단지의 다른 평형은 카드에 참고로 붙인다 (카드를 늘리면 다른 단지가 밀려난다).
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    if (base && r.apt_key === base.apt_key) continue;   // 기준 단지 본인
    const g = groups.get(r.apt_key);
    if (g) g.push(r); else groups.set(r.apt_key, [r]);
  }
  const reps: Row[] = [];
  const siblingsOf = new Map<string, Row[]>();
  for (const g of groups.values()) {
    let rep = g[0];
    for (const r of g) {
      const c = cmp(r, rep);
      if (c < 0 || (c === 0 && gap(r) < gap(rep))) rep = r;
    }
    reps.push(rep);
    const others = g.filter(r => r !== rep).sort((a, b) => a.pyeong - b.pyeong);
    if (others.length > 0) siblingsOf.set(rep.apt_key, others);
  }
  const sorted = reps.sort(cmp);
  const items = sorted.slice(0, MAX_COMPLEXES).map(r => ({
    ...toItem(kind, r),
    otherTiers: (siblingsOf.get(r.apt_key) ?? []).map(o => toItem(kind, o)),
  }));

  const basePayload = priceMode
    ? { id: '', aptKey: '', name: '', sido: sidoParam, gu: guParam, dong: '', address: null, mergedNames: null, naverNo: null, price: myPrice,
        pyeong: 0, area: 0, areaExact: 0, sizeTier: 0, sizeLabel: '', year: null, hh: null,
        dealCount: 0, annualDeals: 0, latestDate: '', freshness: 'fresh_high' as const,
        latestPrice: 0, latestFloor: null, latestContractDate: '', latestDirect: false,
        typeCount: null, peakPrice: null, peakDate: null, peakArea: null, peakDirect: false, latestToPeak: null, jeonseRatio: null,
        flowSummary: null, avgDeals: [], priceMode: true }
    : {
        ...toItem(kind, base!), price: myPrice, priceMode: false,
        avgDeals: ((avgDealsRes.data ?? []) as Row[]).map(d => ({
          date: d.contract_date as string, price: Number(d[s.dealPrice]), floor: d.floor as number | null,
          area: Number(d.area), direct: d.direct === true,
        })),
      };

  // 최근 6개월 거래가 없는 평형은 비교할 값이 없어 뺀다 (0억으로 보였다)
  const sameComplex = ((sameRes.data ?? []) as Row[]).filter(r => r[s.price] != null).map(r => toItem(kind, r));
  return {
    status: 200,
    body: { base: basePayload, total: items.length, truncated: truncated || sorted.length > MAX_COMPLEXES, items, sameComplex },
  };
}
