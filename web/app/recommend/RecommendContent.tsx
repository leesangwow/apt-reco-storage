'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import type { SortKey, SortDir, AddedRegion } from '../types';
import { areaLabel, getScopeChips, guName, SIDO_SHORT, NEIGHBOR_LABEL } from '@/lib/regions';
import { naverMapUrl, naverLandUrl } from '@/lib/naver';

function won(n: number): string {
  const v = Math.abs(n);
  const t = Number.isInteger(v) ? String(v) : v.toFixed(1);
  return t + '억';
}

const PAGE_SIZE = 3;   // 한 번에 펼쳐 보여줄 추천 개수
const THUMB_COLORS = ['#F2B705', '#6AB7A8', '#E8855B', '#9C8AD6', '#7FA6E0'];

// id는 카드 식별자 'A0004993-34' (apt_key-평형). 카드 하나 = 단지 + 1평 그룹.
interface BaseApt {
  id: string; aptKey: string; name: string; sido: string; gu: string; dong: string;
  address: string | null;   // 도로명주소 ('율하3로 100'). 지도 링크가 쓴다
  naverNo?: number | null;  // 네이버 부동산 단지번호 (있으면 부동산 버튼이 단지 페이지로)
  // pyeong은 통칭 평형(전용 84㎡ → 34평), sizeLabel은 그 평형 구간에 실제로 있는
  // 평형 범위("34평" 또는 "32~35평"). area는 전용면적 그대로다.
  price: number; pyeong: number; area: number; areaExact: number; sizeTier: number; sizeLabel: string;
  year: number | null; hh: number | null;
  dealCount: number; annualDeals: number; latestDate: string; freshness: Freshness;
  latestPrice: number; latestFloor: number | null; latestContractDate: string;
  // v2: 전고점(2016~, 해제 제외)과 최근가 대비, 타입 수 (매매만)
  typeCount: number | null; peakPrice: number | null; peakDate: string | null; peakArea: number | null;
  latestToPeak: number | null; jeonseRatio: number | null;
  latestDirect: boolean; peakDirect: boolean;   // 직거래 (빼지 않고 '직'으로만 표시)
  mergedNames?: string | null;   // 한 단지로 합쳐진 실거래 이름들 (벽적골두산 · 벽적골우성 · 벽적골한신)
  flowSummary?: string | null;   // 흐름 요약 1~2문장 (매매. 로컬에서 규칙으로 만든 문장)
  // 평균가의 근거: 평균에 쓴 거래 (최대 3건, 최근순)
  avgDeals?: { date: string; price: number; floor: number | null; area: number; direct: boolean }[];
  priceMode?: boolean;
}
type Freshness = 'fresh_high' | 'fresh_mid' | 'fresh_low' | 'scarce';

interface RecItem {
  id: string; aptKey: string; name: string; sido: string; gu: string; dong: string;
  address: string | null;   // 도로명주소 ('율하3로 100'). 지도 링크가 쓴다
  naverNo?: number | null;  // 네이버 부동산 단지번호 (있으면 부동산 버튼이 단지 페이지로)
  price: number; pyeong: number; area: number; areaExact: number; sizeTier: number; sizeLabel: string;
  year: number | null; hh: number | null;
  km: number | null; mins: string | null;
  dealCount: number; annualDeals: number; latestDate: string; freshness: Freshness;
  latestPrice: number; latestFloor: number | null; latestContractDate: string;
  typeCount: number | null; peakPrice: number | null; peakDate: string | null; peakArea: number | null;
  latestToPeak: number | null; jeonseRatio: number | null;
  latestDirect: boolean; peakDirect: boolean;   // 직거래 (빼지 않고 '직'으로만 표시)
  // 같은 단지에서 이 가격 band에 함께 걸린 다른 평형 (참고용)
  otherTiers?: RecItem[];
}

// 카드에 바로 펼쳐 둘 다른 평형 수. 넘치면 "+N"으로 접는다.
const OTHER_TIERS_SHOWN = 3;

const FRESHNESS_CONFIG: Record<Freshness, { label: string; color: string; bg: string }> = {
  fresh_high: { label: '3건 · 1개월↓', color: '#0A8A4A', bg: '#E2F5EC' }, // 진초록
  fresh_mid:  { label: '3건 · 3개월↓', color: '#16A06A', bg: '#EDF7F2' }, // 연초록
  fresh_low:  { label: '3건 · 6개월↓', color: '#B07D00', bg: '#FFF8DC' }, // 노랑
  scarce:     { label: '',              color: '#E8552D', bg: '#FBEAE2' }, // 주황 (건수 동적)
};

/**
 * 연간 거래량 뱃지. 최신성(freshness)과 다른 축이라 나란히 붙는다.
 *
 * 구간으로 뭉개지 않고 숫자를 그대로 보여준다. "많음/보통"으로 바꾸면 사용자가
 * 판단할 정보를 잃는다 — "연 24건"은 월 2건이라는 뜻이고 그 자체로 읽힌다.
 * 색은 표본이 얼마나 두터운지만 옅게 구분한다.
 */
function annualTone(n: number): { color: string; bg: string } {
  if (n >= 24) return { color: '#0A6E8A', bg: '#E2F0F5' };  // 월 2건 이상
  if (n >= 12) return { color: '#3A7A96', bg: '#EDF5F8' };  // 월 1건 이상
  return { color: '#8A8A82', bg: '#F4F4F0' };
}

function AnnualBadge({ n }: { n: number }) {
  const t = annualTone(n);
  return (
    // '연'이라 쓰면 올해(1월~) 거래 수로 읽힌다. 실제로는 기준일까지 최근 12개월이다
    <span className="text-[10px] font-bold px-[6px] py-[2px] rounded-[5px] whitespace-nowrap flex-none"
      style={{ color: t.color, background: t.bg }} title="기준일까지 최근 12개월 거래">
      1년 {n.toLocaleString()}건
    </span>
  );
}

/**
 * 네이버지도·네이버 부동산 바로가기 뱃지. 새 탭으로 연다.
 * 카드 전체가 클릭 영역(다시 탐색)이라 전파를 끊어야 카드 클릭이 같이 안 일어난다.
 */
function NaverLinks({ apt }: { apt: { name: string; sido: string; gu: string; dong: string; address: string | null; naverNo?: number | null } }) {
  const cls = 'text-[10px] font-bold px-[6px] py-[2px] rounded-[5px] whitespace-nowrap flex-none no-underline';
  return (
    <>
      <a href={naverMapUrl(apt)} target="_blank" rel="noopener noreferrer"
        onClick={e => e.stopPropagation()} className={cls}
        style={{ color: '#03A94D', background: '#E6F6EC' }}>지도</a>
      <a href={naverLandUrl(apt)} target="_blank" rel="noopener noreferrer"
        onClick={e => e.stopPropagation()} className={cls}
        style={{ color: '#1E6FD9', background: '#E8F0FB' }}>부동산</a>
    </>
  );
}

interface ApiResult { base: BaseApt; total: number; truncated?: boolean; items: RecItem[]; sameComplex?: RecItem[]; }

// 펼쳐 보기 응답 (/api/types): 같은 1평 그룹 안의 실제 타입(전용면적)과 그룹의 최근 신고가
interface TypeRow {
  area: number; hh: number | null; areaSource: string | null; price: number | null; dealCount: number;
  latestPrice: number | null; latestFloor: number | null; latestContractDate: string | null;
  freshness: Freshness; annualDeals: number; peakPrice: number | null; peakDate: string | null;
  latestDirect: boolean; peakDirect: boolean;
}
interface TypesResult {
  types: TypeRow[];
  peakHistory: { date: string; price: number; area: number | null; direct: boolean; prevPrice: number | null; daysToBreak: number | null }[];
  years: { year: number; deals: number; complexDeals: number }[];   // 매매만. 올해는 기준일까지
}

/** '2026-02-19' → '26.02' */
function ym(d: string | null | undefined): string {
  return d ? `${d.slice(2, 4)}.${d.slice(5, 7)}` : '';
}

/**
 * 직거래 표시. 직거래는 가족 간 거래처럼 시세와 크게 다른 값이 섞여(같은 분기 중개 중위가보다 20% 넘게 싼 거래 11%,
 * 10% 넘게 비싼 거래 11%) 빼고 싶지만, 2022년 이후 거래의 8~16%라 빼기도 애매하다. 그래서 값은 그대로 두고
 * 옆에 옅게 '직'만 붙인다. 거래유형은 2021-11 계약분부터 있어 그 전 거래에는 붙지 않는다.
 */
function Direct({ on }: { on: boolean }) {
  return on ? <span title="직거래 (중개 없이 신고된 거래)"> · 직</span> : null;
}

const YEARS_SHOWN = 6;

/** 전고점은 최근 거래와 같은 회색이면 한 줄씩 비슷해 헷갈린다. 옅은 갈색으로 따로 읽히게 한다 (강조색은 아님) */
const PEAK = 'text-[#A0703C]';
/**
 * 전고점의 기준. 신축은 입주 뒤 한동안 거래가 분양권·입주권으로 신고돼 아파트 매매 자료에 없다
 * (올림픽파크포레온은 2026-04부터 잡힘). 그 거래는 넣지 않기로 해서 기준을 밝혀 둔다.
 */
const PEAK_NOTE = '전고점은 2016년 이후 아파트 매매 신고 기준이에요 (분양권·입주권 거래, 해제된 거래 제외)';

function ymd(d: string): string {
  return `${d.slice(2, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}`;
}

/** 억 단위 소수 둘째 자리까지 (끝의 0은 뺀다: 5.60 → 5.6억) */
function eok2(n: number): string {
  return `${Number(n.toFixed(2))}억`;
}

export default function RecommendContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const aptId = searchParams.get('aptId') ?? '';
  const priceMode = !aptId && !!searchParams.get('price');
  const priceParam = Number(searchParams.get('price') ?? '0');
  const sidoParam  = searchParams.get('sido') ?? '';
  const guParam    = searchParams.get('gu')   ?? '';

  const [dealMode, setDealMode] = useState<'buy' | 'rent'>(
    searchParams.get('deal') === 'rent' ? 'rent' : 'buy'
  );

  const [scope, setScope] = useState(priceMode ? 'gu' : 'gu');
  const [sort, setSort] = useState<SortKey>('diff');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  // 화면에 몇 곳까지 펼쳐 보일지. 서버는 조건에 맞는 곳을 한 번에 다 내려주고,
  // "더보기"는 이 숫자만 늘린다 (네트워크 없음).
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [band, setBand] = useState('5%');
  // null=전체, 'fresh_high'=1개월3건, 'fresh_mid_up'=3개월3건이상
  const [freshnessFilter, setFreshnessFilter] = useState<null | 'fresh_high' | 'fresh_mid_up'>(null);
  const [addedRegions, setAddedRegions] = useState<AddedRegion[]>([]);
  const [regionId, setRegionId] = useState<string | null>(null);

  const [data, setData] = useState<ApiResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [noRentData, setNoRentData] = useState(false);
  const lastBaseRef = useRef<BaseApt | null>(null); // 마지막으로 성공한 기준 아파트 캐시

  const [liked, setLiked] = useState<Record<string, boolean>>({});
  // 카드별 "다른 평형" 칩을 전부 펼쳤는지
  const [expandedTiers, setExpandedTiers] = useState<Record<string, boolean>>({});
  // 기준 카드의 타입별 펼쳐 보기 (/api/types). 어느 카드의 것인지 키로 들고 있어
  // 기준 카드가 바뀌면 저절로 닫힌다 (effect로 지우지 않는다)
  const [typesState, setTypesState] = useState<{ key: string; open: boolean; data: TypesResult | null }>({ key: '', open: false, data: null });
  const [searchOpen, setSearchOpen] = useState(false);
  const [q, setQ] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{
    name: string; sido: string; gu: string; dong: string; year_built: number | null; hh: number | null;
    mergedNames: string | null;
    // 1평 그룹마다 한 개 (aptId = 카드 식별자)
    variants: { aptId: string; pyeong: number; area: number; price: number | null;
                label: string; annualDeals: number; dealCount: number }[];
  }>>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [selectedAptId, setSelectedAptId] = useState<string | null>(null);
  type SearchComplex = typeof searchResults[0];
  const [selectedComplex, setSelectedComplex] = useState<SearchComplex | null>(null);

  const [regionOpen, setRegionOpen] = useState(false);
  const [sheetSido, setSheetSido] = useState<string | null>(null);
  const [sidoList, setSidoList] = useState<string[]>([]);
  const [guList, setGuList] = useState<{ gu: string; count: number }[]>([]);
  const [guLoading, setGuLoading] = useState(false);
  const [toast, setToast] = useState(false);

  // 추천 API 호출
  const fetchRecommend = useCallback(async () => {
    if (!aptId && !priceMode) return;
    setLoading(true);
    setData(null);
    setNoRentData(false);
    try {
      const params = new URLSearchParams({
        ...(priceMode
          ? { price: String(priceParam), sido: sidoParam, gu: guParam }
          : { aptId }),
        scope,
        // 정렬은 DB가 한다. 상위 100곳이 무엇이냐가 정렬 기준에 따라 달라지므로
        // 브라우저에서 뒤집을 수 없다 (준공순 오름차순과 내림차순은 다른 100곳이다).
        sort,
        dir: sortDir,
        band,
        ...(freshnessFilter ? { freshnessFilter } : {}),
        ...(regionId ? { regionId } : {}),
      });
      const endpoint = dealMode === 'rent' ? '/api/rent' : '/api/recommend';
      const res = await fetch(`${endpoint}?${params}`);
      if (!res.ok) {
        if (res.status === 404 && dealMode === 'rent') setNoRentData(true);
        return;
      }
      const json = await res.json();
      setData(json);
      if (json.base) lastBaseRef.current = json.base;
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
    // visible은 일부러 뺐다. 더보기는 받아둔 목록에서 표시만 늘리므로 요청이 없다.
  }, [aptId, priceMode, priceParam, sidoParam, guParam, scope, sort, sortDir, band, freshnessFilter, regionId, dealMode]);

  useEffect(() => { fetchRecommend(); }, [fetchRecommend]);

  const typesKey = `${aptId}|${dealMode}`;
  const typesOpen = typesState.key === typesKey && typesState.open;
  const typesData = typesState.key === typesKey ? typesState.data : null;

  async function toggleTypes() {
    if (typesOpen) { setTypesState(t => ({ ...t, open: false })); return; }
    setTypesState(t => (t.key === typesKey ? { ...t, open: true } : { key: typesKey, open: true, data: null }));
    if (typesData || !aptId) return;
    try {
      const res = await fetch(`/api/types?id=${encodeURIComponent(aptId)}&deal=${dealMode}`);
      if (res.ok) {
        const data: TypesResult = await res.json();
        setTypesState(t => (t.key === typesKey ? { ...t, data } : t));
      }
    } catch (e) {
      console.error(e);
    }
  }


  // 시/도 목록 (최초 1회)
  useEffect(() => {
    fetch('/api/regions')
      .then(r => r.json())
      .then(d => setSidoList(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, []);

  // 시군구 목록 (시/도 선택 시)
  useEffect(() => {
    if (!sheetSido) return;
    setGuLoading(true);
    setGuList([]);
    fetch(`/api/regions?sido=${encodeURIComponent(sheetSido)}`)
      .then(r => r.json())
      .then(d => setGuList(Array.isArray(d) ? d : []))
      .catch(() => {})
      .finally(() => setGuLoading(false));
  }, [sheetSido]);

  // 검색 API 호출
  useEffect(() => {
    if (!searchOpen || q.trim().length < 1) { setSearchResults([]); return; }
    const t = setTimeout(async () => {
      setSearchLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        setSearchResults(await res.json());
      } finally {
        setSearchLoading(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q, searchOpen]);

  function handleSetSort(k: SortKey) {
    const defaults: Record<SortKey, SortDir> = { diff: 'asc', dist: 'asc', area: 'desc', year: 'desc', price: 'asc', deals: 'desc' };
    if (sort === k) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSort(k); setSortDir(defaults[k]); }
    setVisible(PAGE_SIZE);
  }

  function handleSelectScope(k: string, rid: string | null = null) {
    setScope(k); setRegionId(rid); setVisible(PAGE_SIZE);
  }

  function toggleRegion(id: string, sido: string, gu: string) {
    setAddedRegions(prev => {
      const exists = prev.some(a => a.id === id);
      if (exists) {
        const next = prev.filter(a => a.id !== id);
        if (regionId === id) { setScope('seoul'); setRegionId(null); }
        return next;
      }
      handleSelectScope(id, id);
      return [...prev, { id, sido, gu }];
    });
    setVisible(PAGE_SIZE);
  }

  function handleCardClick(r: RecItem) {
    router.push(`/recommend?aptId=${r.id}`);
    setVisible(PAGE_SIZE);
  }

  function handlePickComplex(c: typeof searchResults[0]) {
    if (c.variants.length === 1 && c.variants[0].price != null) {
      router.push(`/recommend?aptId=${c.variants[0].aptId}`);
      setSearchOpen(false);
    } else {
      setSelectedComplex(c);
      setSelectedAptId(null);
    }
  }

  function handlePickPyeong(aid: string) {
    router.push(`/recommend?aptId=${aid}`);
    setSearchOpen(false); setSelectedComplex(null); setQ(''); setVisible(PAGE_SIZE); setScope('gu');
  }

  function showToast() { setToast(true); setTimeout(() => setToast(false), 2000); }

  const my = data?.base;
  const total = data?.total ?? 0;

  // 서버가 이미 같은 기준으로 정렬해 보내지만 여기서 한 번 더 세운다.
  // 가격차순은 서버가 기준가 아래·위를 따로 받아 합친 것이라 순서가 섞여 있고,
  // 이렇게 두면 화면 순서가 어느 경우에도 이 비교 함수와 같다.
  // 평형순은 areaExact(반올림 전 전용면적)로 본다 — pyeong은 통칭 평형이라 정수여서
  // 같은 34평끼리 순서가 정해지지 않는다.
  const sortedItems = useMemo(() => {
    const src = data?.items ?? [];
    const myPrice = data?.base?.price ?? 0;
    const asc = sortDir === 'asc';
    return [...src].sort((a, b) => {
      let v = 0;
      if      (sort === 'price') v = a.price - b.price;
      else if (sort === 'area')  v = a.areaExact - b.areaExact;
      else if (sort === 'year')  v = (a.year ?? 0) - (b.year ?? 0);
      else if (sort === 'deals') v = (a.annualDeals ?? 0) - (b.annualDeals ?? 0);
      else                       v = Math.abs(a.price - myPrice) - Math.abs(b.price - myPrice);
      return asc ? v : -v;
    });
  }, [data, sort, sortDir]);

  const items = sortedItems.slice(0, visible);
  const allShown = items.length >= total;

  const scopeChips = my
    ? getScopeChips(my.sido, my.gu).map(c => ({ ...c, active: c.key === scope && !regionId }))
    : [];
  const sortOptions: { key: SortKey; label: string }[] = [
    { key: 'diff', label: '가격차순' },
    { key: 'price', label: '가격순' },
    { key: 'area', label: '평형순' },
    { key: 'year', label: '준공순' },
    { key: 'deals', label: '거래량순' },
  ];

  return (
    <div className="min-h-screen bg-[#F5F5F1] flex flex-col items-center">
      <div className="w-full max-w-[390px] relative">

        {/* Top nav */}
        <div className="flex items-center px-[18px] pt-[14px] pb-[2px]">
          <button onClick={() => router.push('/')}
            className="flex items-center gap-[5px] border-none bg-transparent cursor-pointer p-0 text-[#8A8A82] hover:text-[#191919] transition-colors">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M9 2L2 9l7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              <path d="M2 9h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            <span className="text-[13px] font-semibold">처음으로</span>
          </button>
        </div>

        {/* 매매/전세 스위치 */}
        <div className="flex bg-[#EAEAE4] rounded-[12px] p-[3px] mx-[18px] mb-[10px]">
          {(['buy', 'rent'] as const).map(m => (
            <button key={m} onClick={() => { setDealMode(m); setVisible(PAGE_SIZE); setScope('gu'); setData(null); setNoRentData(false); }}
              className={`flex-1 text-[13px] font-bold py-[7px] rounded-[9px] transition-all cursor-pointer border-none ${dealMode === m ? 'bg-white text-[#191919] shadow-sm' : 'bg-transparent text-[#8A8A82]'}`}>
              {m === 'buy' ? '매매' : '전세'}
            </button>
          ))}
        </div>

        {/* My apartment header */}
        <div className="px-[18px] pt-[8px] pb-[14px]">
          <div className="bg-white rounded-[20px] p-[15px_17px] shadow-[0_2px_10px_rgba(0,0,0,.04)]">
            <div className="flex justify-between items-center mb-[9px]">
              <span className="text-[11px] font-extrabold text-[#C99A00] bg-[#FFF6D6] px-[9px] py-[4px] rounded-[8px]">
                {my?.priceMode ? '기준 — 가격대 탐색' : dealMode === 'rent' ? '기준 — 전세 시세' : '기준 — 내 관심 아파트'}
              </span>
              <button onClick={() => my?.priceMode ? router.push('/?tab=price') : (setSearchOpen(true), setQ(''), setSelectedComplex(null))}
                className="border-none bg-[#F2F2EE] text-[#3A3A36] text-[12px] font-bold px-[13px] py-[7px] rounded-[10px] cursor-pointer">
                {my?.priceMode ? '변경' : '검색·변경'}
              </button>
            </div>
            {loading && !my && !noRentData ? (
              <div className="h-[52px] bg-[#F4F4F0] rounded-[12px] animate-pulse" />
            ) : noRentData ? (
              /* 전세 데이터 없음 */
              <div className="flex items-start justify-between gap-[10px]">
                <div className="min-w-0 flex-1">
                  <div className="text-[18px] font-extrabold text-[#191919] tracking-tight line-clamp-2 break-keep">
                    {lastBaseRef.current?.name ?? '—'}
                  </div>
                  <div className="text-[12.5px] text-[#8A8A82] mt-[3px]">
                    {lastBaseRef.current ? `${areaLabel(lastBaseRef.current.sido, lastBaseRef.current.gu, lastBaseRef.current.dong)} · ${lastBaseRef.current.sizeLabel}` : ''}
                  </div>
                </div>
                <div className="text-right flex-none">
                  <div className="text-[20px] font-extrabold text-[#ADADA4]">—</div>
                  <span className="text-[10px] font-bold px-[6px] py-[2px] rounded-[5px] bg-[#F2F2EE] text-[#ADADA4] whitespace-nowrap mt-[4px] inline-block">전세 정보 없음</span>
                </div>
              </div>
            ) : my?.priceMode ? (
              /* 가격대 탐색 모드 카드 */
              <div className="flex items-center justify-between gap-[10px]">
                <div className="min-w-0">
                  <div className="text-[18px] font-extrabold text-[#191919] tracking-tight">{won(my.price)}대</div>
                  <div className="text-[12.5px] text-[#8A8A82] mt-[3px]">{SIDO_SHORT[my.sido] ?? my.sido}{guName(my.sido, my.gu) ? ` ${guName(my.sido, my.gu)}` : ' 전체'}</div>
                </div>
                <div className="text-right flex-none">
                  <div className="text-[11px] text-[#ADADA4]">가격 기준 탐색</div>
                </div>
              </div>
            ) : my ? (
              <div className="flex items-start justify-between gap-[10px]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-[6px]">
                    <div className="text-[18px] font-extrabold text-[#191919] tracking-tight line-clamp-2 break-keep">{my.name}</div>
                    <button onClick={showToast} className="border-none cursor-pointer text-[12px] leading-none px-[5px] py-[2px] bg-[#F4F4F0] text-[#ADADA4] rounded-[5px] hover:bg-[#EAEAE4] transition-colors flex-none">›</button>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-[6px] gap-y-[3px] mt-[3px]">
                    <span className="text-[12.5px] text-[#8A8A82] break-keep">{areaLabel(my.sido, my.gu, my.dong)} · {my.sizeLabel} · {my.year ?? '-'}년</span>
                    {/* 실거래 이름 여럿이 한 단지로 합쳐진 곳: 거래 수·평균이 합산이라는 걸 보이게 */}
                    {my.mergedNames && (
                      <span className="w-full text-[11px] text-[#ADADA4] break-keep">{my.mergedNames} 합산</span>
                    )}
                    {my.freshness && (() => {
                      const f = FRESHNESS_CONFIG[my.freshness];
                      const label = my.freshness === 'scarce' ? `${my.dealCount}건 · 6개월↓` : f.label;
                      return (
                        <span className="text-[10px] font-bold px-[6px] py-[2px] rounded-[5px] whitespace-nowrap flex-none"
                          style={{ color: f.color, background: f.bg }}>{label}</span>
                      );
                    })()}
                    {my.annualDeals > 0 && <AnnualBadge n={my.annualDeals} />}
                  </div>
                  <div className="flex items-center gap-[5px] mt-[5px]">
                    <NaverLinks apt={my} />
                  </div>
                </div>
                <div className="text-right flex-none">
                  <div className="text-[20px] font-extrabold text-[#191919]">{won(my.price)}</div>
                  {(my.avgDeals?.length ?? 0) > 0 ? (
                    <div className="text-[11px] text-[#ADADA4] mt-[2px]">최근 {my.avgDeals!.length}건 평균</div>
                  ) : my.latestContractDate && (
                    <div className="text-[11px] text-[#ADADA4] mt-[2px]">
                      최근 {my.latestContractDate.slice(0, 7).replace('-', '.')}
                      {my.latestFloor ? ` · ${my.latestFloor}층` : ''} {won(my.latestPrice)}
                      {dealMode === 'buy' && <Direct on={my.latestDirect} />}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
            {/* 흐름 요약: 숫자 대신 방향·전고점과의 거리·거래량을 말로. 숫자는 바로 아래 근거와 전고점 줄에 있다 */}
            {my && !my.priceMode && dealMode === 'buy' && my.flowSummary && (
              <div className="mt-[10px] text-[12px] leading-[1.55] text-[#6F6F68] break-keep">{my.flowSummary}</div>
            )}
            {/* 평균가의 근거. 평균은 6개월 안 마지막 3건이라 직거래·저층 한 건에 크게 흔들린다 (병점역아이파크캐슬 24평:
                직거래 5.2억 + 8.59 + 8.2 → 7.33억). 어떤 거래로 낸 평균인지 카드 너비로 옅게 보여준다 */}
            {my && !my.priceMode && !noRentData && (my.avgDeals?.length ?? 0) > 0 && (() => {
              const deals = my.avgDeals!;
              const manyTypes = new Set(deals.map(d => d.area)).size > 1;
              return (
                <div className="mt-[8px] text-[11px] text-[#ADADA4]">
                  {deals.map((d, i) => (
                    <div key={i} className="flex justify-between gap-[8px] leading-[1.7]">
                      <span>
                        {ymd(d.date)}{d.floor != null ? ` · ${d.floor}층` : ''}
                        {manyTypes ? ` · ${d.area.toFixed(2)}㎡` : ''}
                        {dealMode === 'buy' && <Direct on={d.direct} />}
                      </span>
                      <span className="text-[#80807A]">{eok2(d.price)}</span>
                    </div>
                  ))}
                </div>
              );
            })()}
            {/* 전고점은 오른쪽 가격 칸에 넣으면 칸이 넓어져 왼쪽 단지 정보가 한두 글자씩 접힌다. 카드 너비로 따로 둔다 */}
            {my && !my.priceMode && !noRentData && dealMode === 'buy' && my.peakPrice != null && (
              <div className="flex justify-between text-[11.5px] text-[#8A8A82] mt-[8px]">
                <span><span className={PEAK} title={PEAK_NOTE}>전고점</span> · {ym(my.peakDate)}{my.peakArea ? ` · ${my.peakArea.toFixed(2)}㎡` : ''}<Direct on={my.peakDirect} /></span>
                <span>
                  <b className={PEAK}>{won(my.peakPrice)}</b>
                  {/* 비율은 마지막 중개 거래로 계산한다. 최근 거래가 직거래면 그 값과 다르므로 '중개가'라고 밝힌다 */}
                  {my.latestToPeak != null ? ` · 최근${my.latestDirect ? ' 중개' : ''}가 ${Math.round(my.latestToPeak * 100)}%` : ''}
                </span>
              </div>
            )}
            {/* 펼쳐 보기: 같은 평형(1평 그룹) 안의 실제 타입. 같은 34평이라도 84.94·84.98처럼 여럿이다 */}
            {my && !my.priceMode && !noRentData && (
              <div className="mt-[10px] border-t border-[#F4F4F0] pt-[8px]">
                <button onClick={toggleTypes}
                  className="border-none bg-transparent p-0 text-[11.5px] font-bold text-[#80807A] cursor-pointer">
                  {typesOpen ? '타입별 접기 ▴' : `타입별 보기${my.typeCount ? ` (${my.typeCount})` : ''} ▾`}
                </button>
                {typesOpen && (
                  !typesData ? (
                    <div className="h-[40px] mt-[8px] bg-[#F4F4F0] rounded-[10px] animate-pulse" />
                  ) : (
                    <div className="mt-[8px] flex flex-col gap-[6px]">
                      {typesData.types.map(t => (
                        <div key={t.area} className="flex items-center justify-between gap-[8px] text-[12px]">
                          <span className="text-[#3A3A36] font-bold whitespace-nowrap">
                            {t.area.toFixed(2)}㎡{t.hh ? <span className="text-[#ADADA4] font-normal"> · {t.hh.toLocaleString()}세대</span> : null}
                          </span>
                          <span className="text-right text-[#8A8A82] whitespace-nowrap">
                            {t.price != null ? <b className="text-[#191919]">{won(t.price)}</b> : '거래 없음'}
                            {t.latestContractDate ? ` · 최근 ${ym(t.latestContractDate)}` : ''}
                            {dealMode === 'buy' && t.latestContractDate && <Direct on={t.latestDirect} />}
                            {dealMode === 'buy' && t.peakPrice != null && <> · <span className={PEAK}>전고점 {won(t.peakPrice)}</span></>}
                            {dealMode === 'buy' && t.peakPrice != null && <Direct on={t.peakDirect} />}
                          </span>
                        </div>
                      ))}
                      {/* 신고가 흐름: 오래된 것부터 한 줄씩. 소수 한 자리로 줄이면 같은 달 5.55·5.62억이 둘 다 5.6억으로 보여
                          둘째 자리까지, 날짜는 일까지. 타입이 여럿이면 어느 타입의 거래인지 옅게 붙인다 */}
                      {typesData.peakHistory.length > 0 && (
                        <div className="mt-[4px] pt-[6px] border-t border-[#F4F4F0] text-[11px] text-[#ADADA4]">
                          {/* 타입별이 아니라 평형(1평 그룹) 전체 흐름이다. 한 타입의 전고점이라도 그룹 최고가보다 낮으면 여기 없다 */}
                          <div className="mb-[3px]">{my.sizeLabel} 전체 신고가</div>
                          {[...typesData.peakHistory].reverse().map(h => (
                            <div key={h.date} className="flex justify-between gap-[8px] leading-[1.7]">
                              <span>
                                {ymd(h.date)}
                                {typesData.types.length > 1 && h.area != null ? ` · ${h.area.toFixed(2)}㎡` : ''}
                                <Direct on={h.direct} />
                              </span>
                              <span className="text-[#80807A]">{eok2(h.price)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {/* 연도별 매매 거래 수: 최근 몇 해만, 같은 옅은 글씨로. 올해는 기준일까지라 덜 찬 값이다 */}
                      {dealMode === 'buy' && typesData.years.length > 0 && (() => {
                        const ys = typesData.years.slice(-YEARS_SHOWN);
                        const cols = { gridTemplateColumns: `auto repeat(${ys.length}, minmax(0, 1fr))` };
                        return (
                          <div className="mt-[4px] pt-[6px] border-t border-[#F4F4F0] text-[11px] text-[#ADADA4]">
                            <div className="mb-[3px]">연도별 거래</div>
                            <div className="grid gap-x-[6px] leading-[1.7] text-right" style={cols}>
                              <span className="text-left" />
                              {ys.map(y => <span key={y.year}>{String(y.year).slice(2)}년</span>)}
                              <span className="text-left">{my.sizeLabel}</span>
                              {ys.map(y => <span key={y.year} className="text-[#80807A]">{y.deals}</span>)}
                              <span className="text-left">단지</span>
                              {ys.map(y => <span key={y.year}>{y.complexDeals}</span>)}
                            </div>
                            <div className="mt-[2px] text-[10px]">올해는 기준일까지 · 해제 제외, 직거래 포함</div>
                          </div>
                        );
                      })()}
                      {/* 휴대폰에서는 마우스를 올려 보는 설명(title)이 안 보이므로 펼친 곳 끝에 한 줄로도 둔다 */}
                      {dealMode === 'buy' && (
                        <div className="mt-[2px] text-[10px] text-[#ADADA4]">{PEAK_NOTE}</div>
                      )}
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        </div>

        {/* 같은 단지 다른 평형 — 추천 목록과 성격이 달라 따로 둔다.
            본 목록은 "비슷한 값의 다른 단지"고, 여기는 "같은 단지 안에서의 선택지"다.
            가격대가 크게 벌어져 본 목록의 가격 band에는 애초에 안 걸린다. */}
        {(data?.sameComplex?.length ?? 0) > 0 && my && !my.priceMode && (
          <div className="px-[18px] pb-[12px]">
            <div className="text-[11px] text-[#A0A098] font-bold mb-[6px]">같은 단지 다른 평형</div>
            <div className="flex gap-[8px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {data!.sameComplex!.map(o => {
                const diff = o.price - my.price;
                return (
                  <button key={o.id} onClick={() => handlePickPyeong(o.id)}
                    className="flex-none text-left border border-[#EAEAE4] bg-white rounded-[12px] px-[13px] py-[10px] cursor-pointer hover:border-[#D2D2CA] transition-colors"
                  >
                    <div className="text-[13px] font-extrabold text-[#191919] whitespace-nowrap">
                      {o.sizeLabel} · {won(o.price)}
                    </div>
                    <div className="flex items-center gap-[5px] mt-[3px]">
                      <span className="text-[11px] font-bold whitespace-nowrap"
                        style={{ color: diff > 0 ? '#C8452A' : diff < 0 ? '#2A6BC8' : '#8A8A82' }}>
                        {diff === 0 ? '동일' : `${diff > 0 ? '+' : '−'}${won(diff)}`}
                      </span>
                      {o.annualDeals > 0 && <AnnualBadge n={o.annualDeals} />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Scope chips */}
        <div className="flex gap-[8px] px-[18px] pb-[10px] pt-[2px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {scopeChips.map(c => (
            <button key={c.key} onClick={() => handleSelectScope(c.key, null)}
              className={`flex-none border cursor-pointer text-[13px] px-[15px] py-[9px] rounded-[13px] whitespace-nowrap transition-all ${c.active ? 'bg-[#FFD400] text-[#1A1A1A] font-extrabold border-transparent shadow-[0_3px_9px_rgba(255,212,0,.45)]' : 'border-[#EAEAE4] bg-white text-[#76766E] font-bold'}`}
            >{c.label}</button>
          ))}
          {addedRegions.map(a => (
            <button key={a.id} onClick={() => handleSelectScope(a.id, a.id)}
              className={`flex-none border cursor-pointer text-[13px] px-[15px] py-[9px] rounded-[13px] whitespace-nowrap transition-all ${regionId === a.id ? 'bg-[#FFD400] text-[#1A1A1A] font-extrabold border-transparent shadow-[0_3px_9px_rgba(255,212,0,.45)]' : 'border-[#EAEAE4] bg-white text-[#76766E] font-bold'}`}
            >{a.gu ? a.gu : `${SIDO_SHORT[a.sido] ?? a.sido} 전체`}</button>
          ))}
          <button onClick={() => setRegionOpen(true)} className="flex-none border border-dashed border-[#D2D2CA] bg-white cursor-pointer text-[13px] font-bold px-[14px] py-[9px] rounded-[13px] text-[#6E6E66] whitespace-nowrap">＋ 지역</button>
        </div>

        {/* Subtitle */}
        <div className="px-[22px] pb-[10px] text-[12.5px] text-[#8A8A82]">
          {regionId
            ? (regionId.includes('/') ? regionId.replace('/', ' ') : `${SIDO_SHORT[regionId] ?? regionId} 전체`)
            : scopeChips.find(c => c.key === scope)?.label ?? ''
          } · 가격차 {band === '5%' ? '5% 이내' : band === '10%' ? '10% 이내' : `${band}억 이내`} · {total}곳{data?.truncated ? '+' : ''}
        </div>

        {/* Freshness filter */}
        <div className="flex gap-[6px] px-[18px] pb-[10px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden items-center">
          <span className="text-[11px] text-[#A0A098] font-bold flex-none">신뢰도</span>
          {([
            { key: null,           label: '전체',           dot: '#C0C0B8' },
            { key: 'fresh_mid_up', label: '3건 · 3개월↓',  dot: '#16A06A' },
            { key: 'fresh_high',   label: '3건 · 1개월↓',  dot: '#0A8A4A' },
          ] as const).map(opt => {
            const on = freshnessFilter === opt.key;
            return (
              <button key={String(opt.key)} onClick={() => { setFreshnessFilter(opt.key); setVisible(PAGE_SIZE); }}
                className={`flex items-center gap-[5px] flex-none border cursor-pointer text-[12px] font-bold px-[12px] py-[6px] rounded-[10px] transition-all ${on ? 'bg-[#1A1A1A] text-white border-transparent' : 'border-[#EAEAE4] bg-white text-[#76766E]'}`}
              >
                <span className="w-[6px] h-[6px] rounded-full flex-none" style={{ background: on ? 'white' : opt.dot }} />
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Band chips */}
        <div className="flex gap-[6px] px-[18px] pb-[10px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden items-center">
          <span className="text-[11px] text-[#A0A098] font-bold flex-none">가격범위</span>
          {(['5%', '10%', '1', '2'] as const).map(b => {
            const label = b === '5%' ? '±5%' : b === '10%' ? '±10%' : `±${b}억`;
            const on = band === b;
            return (
              <button key={b} onClick={() => { setBand(b); setVisible(PAGE_SIZE); }}
                className={`flex-none border cursor-pointer text-[12px] px-[12px] py-[6px] rounded-[10px] whitespace-nowrap transition-all ${on ? 'bg-[#1A1A1A] text-white font-extrabold border-transparent' : 'border-[#EAEAE4] bg-white text-[#80807A] font-semibold'}`}
              >{label}</button>
            );
          })}
        </div>

        {/* Sort chips */}
        <div className="flex gap-[6px] px-[18px] pb-[12px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden items-center">
          <span className="text-[11px] text-[#A0A098] font-bold flex-none">정렬</span>
          {sortOptions.map(o => {
            const on = sort === o.key;
            return (
              <button key={o.key} onClick={() => handleSetSort(o.key)}
                className={`flex-none border cursor-pointer text-[12px] px-[12px] py-[6px] rounded-[10px] whitespace-nowrap transition-all ${on ? 'bg-[#1A1A1A] text-white font-extrabold border-transparent' : 'border-[#EAEAE4] bg-white text-[#80807A] font-semibold'}`}
              >{o.label}{on ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}</button>
            );
          })}
        </div>

        {/* Legend */}
        <div className="flex items-center gap-[6px] px-[22px] pb-[12px] text-[11px] text-[#B0B0A8] font-semibold">
          <span className="text-[#16A06A]">◂ 더 저렴</span>
          <span className="flex-1" />
          <span className="text-[#E8552D]">더 비쌈 ▸</span>
        </div>

        {/* 전세 데이터 없음 안내 */}
        {noRentData && (
          <div className="mx-[16px] mb-[4px] bg-[#F8F8F6] rounded-[16px] p-[20px] text-center border border-[#EAEAE4]">
            <div className="text-[13px] text-[#9A9A92]">최근 6개월간 전세 거래 내역이 없습니다</div>
          </div>
        )}

        {/* Cards */}
        <div className="flex flex-col gap-[10px] px-[16px] pb-[4px]">
          {noRentData ? null : loading && items.length === 0 ? (
            [0,1,2].map(i => <div key={i} className="h-[120px] bg-white rounded-[16px] animate-pulse" />)
          ) : items.map((r, idx) => {
            const diff = +(r.price - (my?.price ?? 0)).toFixed(1);
            const pos = diff > 0;
            const isLiked = !!liked[r.id];
            const barW = Math.min(Math.round(Math.abs(diff) * 52), 66);
            const center = 70;
            let barLeft: number, barWidth: number, barColor: string;
            if (diff === 0) { barLeft = center-1; barWidth = 2; barColor = '#C8C8C0'; }
            else if (pos) { barLeft = center; barWidth = barW; barColor = '#E8552D'; }
            else { barLeft = center-barW; barWidth = barW; barColor = '#16A06A'; }
            const diffText = diff === 0 ? '내 관심과 동일' : pos ? `${won(diff)} 높아요` : `${won(Math.abs(diff))} 저렴해요`;
            const diffColor = diff === 0 ? '#8A8A82' : pos ? '#E8552D' : '#16A06A';
            const color = THUMB_COLORS[idx % THUMB_COLORS.length];

            return (
              <div key={r.id} onClick={() => handleCardClick(r)}
                className="bg-white rounded-[16px] p-[13px_14px] shadow-[0_2px_9px_rgba(0,0,0,.04)] cursor-pointer active:scale-[0.99] transition-transform">
                <div className="flex justify-between items-center gap-[10px]">
                  <div className="flex items-center gap-[11px] min-w-0">
                    <div className="flex-none w-[46px] h-[46px] rounded-[11px] relative overflow-hidden"
                      style={{ backgroundColor: `${color}26`, backgroundImage: `repeating-linear-gradient(135deg, ${color}3d 0 7px, transparent 7px 15px)` }}>
                      <span className="absolute bottom-[4px] left-[4px] font-mono text-[7px] text-black/40 leading-none">단지</span>
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-[6px]">
                        <span className="text-[14.5px] font-extrabold text-[#191919] line-clamp-2 break-keep">{r.name}</span>
                        <button onClick={e => { e.stopPropagation(); showToast(); }}
                          className="border-none cursor-pointer text-[12px] leading-none px-[5px] py-[2px] bg-[#F4F4F0] text-[#ADADA4] rounded-[5px] hover:bg-[#EAEAE4] transition-colors flex-none">›</button>
                        <button onClick={e => { e.stopPropagation(); setLiked(l => ({ ...l, [r.id]: !l[r.id] })); }}
                          className="border-none cursor-pointer text-[15px] leading-none p-0 bg-transparent"
                          style={{ color: isLiked ? '#FF4D4F' : '#CFCFC8' }}>
                          {isLiked ? '♥' : '♡'}
                        </button>
                      </div>
                      <div className="text-[11px] text-[#9A9A92] mt-[2px]">
                        {SIDO_SHORT[r.sido] ?? r.sido} {areaLabel(r.sido, r.gu, r.dong)}{r.km ? ` · 직선 ${r.km}km · ${r.mins}` : ''}
                      </div>
                      <div className="flex items-center gap-[5px] mt-[4px]">
                        <NaverLinks apt={r} />
                      </div>
                    </div>
                  </div>
                  <div className="text-[16px] font-extrabold text-[#191919] whitespace-nowrap">{won(r.price)}</div>
                </div>
                <div className="flex items-center gap-[10px] mt-[11px]">
                  <div className="relative w-[140px] h-[10px] bg-[#F2F2EE] rounded-[5px] flex-none">
                    <div className="absolute left-[69px] top-0 bottom-0 w-[2px] bg-[#D8D8D0]" />
                    <div className="absolute top-[1px] bottom-[1px] rounded-[4px]" style={{ left: barLeft, width: barWidth, background: barColor }} />
                  </div>
                  <span className="text-[12px] font-extrabold" style={{ color: diffColor }}>{diffText}</span>
                </div>
                <div className="mt-[9px] border-t border-[#F4F4F0] pt-[9px]">
                  {/* 최근 실거래 */}
                  <div className="flex items-center justify-between mb-[5px]">
                    <span className="text-[11px] text-[#ADADA4]">
                      {dealMode === 'rent' ? '최근 전세' : '최근 거래'}
                      {r.latestFloor ? ` · ${r.latestFloor}층` : ''}
                      {' · '}{r.latestContractDate?.slice(0, 7).replace('-', '.')}
                      {dealMode === 'buy' && <Direct on={r.latestDirect} />}
                    </span>
                    <span className="text-[12px] font-bold text-[#ADADA4]">{won(r.latestPrice)}</span>
                  </div>
                  {dealMode === 'buy' && r.peakPrice != null && (
                    <div className="flex items-center justify-between mb-[5px]">
                      <span className="text-[11px] text-[#ADADA4]"><span className={PEAK} title={PEAK_NOTE}>전고점</span> · {ym(r.peakDate)}<Direct on={r.peakDirect} /></span>
                      <span className="text-[12px] font-bold text-[#ADADA4]">
                        <span className={PEAK}>{won(r.peakPrice)}</span>{r.latestToPeak != null ? ` (최근${r.latestDirect ? ' 중개' : ''} ${Math.round(r.latestToPeak * 100)}%)` : ''}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#ADADA4]">
                    {r.sizeLabel}({r.area}㎡) · {r.year ?? '-'}년 · {r.hh ? r.hh.toLocaleString() + '세대' : '-'}
                  </span>
                  {(() => {
                    const f = FRESHNESS_CONFIG[r.freshness];
                    const label = r.freshness === 'scarce'
                      ? `${r.dealCount}건 · 6개월↓`
                      : f.label;
                    return (
                      <span className="text-[10px] font-bold px-[6px] py-[2px] rounded-[5px] whitespace-nowrap flex-none"
                        style={{ color: f.color, background: f.bg }}>
                        {label}
                      </span>
                    );
                  })()}
                  {r.annualDeals > 0 && <AnnualBadge n={r.annualDeals} />}
                  </div>
                </div>
                {/* 같은 단지의 다른 평형 중 이 가격대에 함께 걸린 것. 카드는 단지당 하나로
                    두고 여기서만 참고로 보여준다. 누르면 그 평형 기준으로 다시 탐색한다. */}
                {(r.otherTiers?.length ?? 0) > 0 && (() => {
                  const others = r.otherTiers!;
                  const open = !!expandedTiers[r.id];
                  const shown = open ? others : others.slice(0, OTHER_TIERS_SHOWN);
                  const hidden = others.length - shown.length;
                  return (
                    <div className="mt-[9px] border-t border-[#F4F4F0] pt-[9px]">
                      <div className="text-[11px] text-[#ADADA4] mb-[6px]">이 가격대 다른 평형</div>
                      <div className="flex flex-wrap gap-[6px]">
                        {shown.map(o => {
                          const d = +(o.price - (my?.price ?? 0)).toFixed(1);
                          return (
                            <button key={o.id} onClick={e => { e.stopPropagation(); handleCardClick(o); }}
                              className="flex items-center gap-[5px] border border-[#EAEAE4] bg-[#FAFAF7] rounded-[9px] px-[9px] py-[5px] cursor-pointer hover:border-[#D2D2CA] transition-colors">
                              <span className="text-[12px] font-extrabold text-[#3A3A36] whitespace-nowrap">{o.sizeLabel} · {won(o.price)}</span>
                              <span className="text-[10.5px] font-bold whitespace-nowrap"
                                style={{ color: d > 0 ? '#E8552D' : d < 0 ? '#16A06A' : '#8A8A82' }}>
                                {d === 0 ? '동일' : `${d > 0 ? '+' : '−'}${won(d)}`}
                              </span>
                              {o.annualDeals > 0 && <AnnualBadge n={o.annualDeals} />}
                            </button>
                          );
                        })}
                        {others.length > OTHER_TIERS_SHOWN && (
                          <button onClick={e => { e.stopPropagation(); setExpandedTiers(x => ({ ...x, [r.id]: !open })); }}
                            className="border border-dashed border-[#D2D2CA] bg-white rounded-[9px] px-[9px] py-[5px] text-[12px] font-bold text-[#80807A] cursor-pointer">
                            {open ? '접기' : `+${hidden}`}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>

        {/* More / fold */}
        {!noRentData && total > PAGE_SIZE && (
          <div className="px-[18px] pt-[14px] pb-[28px]">
            <button onClick={() => { if (allShown) setVisible(PAGE_SIZE); else setVisible(v => v + PAGE_SIZE); }}
              className="w-full border border-[#E6E6E0] bg-white text-[#3A3A36] text-[14px] font-extrabold py-[14px] rounded-[15px] cursor-pointer">
              {allShown ? '접기' : `더보기 · 남은 ${total - items.length}곳`}
            </button>
          </div>
        )}

        {/* Region bottom sheet */}
        {regionOpen && (
          <>
            <div className="fixed inset-0 z-40 bg-[rgba(20,20,18,.34)]" onClick={() => setRegionOpen(false)} />
            <div className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-[390px] bg-white rounded-t-[26px] px-[20px] pt-[10px] pb-[26px] max-h-[88dvh] overflow-y-auto overscroll-contain" style={{animation:'sheetUp .26s cubic-bezier(.22,1,.36,1)'}}>
              <div className="w-[38px] h-[4px] bg-[#E2E2DC] rounded-[3px] mx-auto mb-[16px] mt-[6px]" />
              <div className="flex justify-between items-center mb-[5px]">
                <div className="text-[17px] font-extrabold text-[#191919]">{addedRegions.length > 0 ? `지역 추가 · ${addedRegions.length}곳 선택됨` : '지역 추가'}</div>
                <button onClick={() => setRegionOpen(false)} className="border-none bg-[#FFD400] text-[#1A1A1A] text-[13px] font-extrabold px-[16px] py-[8px] rounded-[11px] cursor-pointer">완료</button>
              </div>
              <div className="text-[12.5px] text-[#9A9A92] mb-[14px]">전국에서 비교할 지역을 골라 칩으로 추가하세요</div>

              {/* 시/도 그리드 */}
              <div className="grid grid-cols-2 gap-[8px] mb-[16px]">
                {sidoList.map(sd => {
                  const on = sd === sheetSido;
                  return (
                    <button key={sd} onClick={() => setSheetSido(sd)}
                      className={`border cursor-pointer text-[13px] px-[14px] py-[10px] rounded-[12px] text-left transition-all ${on ? 'bg-[#1A1A1A] text-white font-extrabold border-transparent' : 'border-[#EAEAE4] bg-white text-[#3A3A36] font-semibold'}`}
                    >{sd}</button>
                  );
                })}
              </div>

              {/* 시군구 목록 */}
              {sheetSido && (
                <>
                  <div className="text-[12px] font-bold text-[#A0A098] mb-[10px]">{sheetSido} · 시군구 선택</div>
                  {/* 시도 전체 선택 버튼 */}
                  {(() => {
                    const sidoChecked = addedRegions.some(a => a.id === sheetSido);
                    return (
                      <button
                        onClick={() => {
                          setAddedRegions(prev => {
                            const exists = prev.some(a => a.id === sheetSido);
                            if (exists) {
                              if (regionId === sheetSido) { setScope('gu'); setRegionId(null); }
                              return prev.filter(a => a.id !== sheetSido);
                            }
                            setRegionId(sheetSido);
                            setScope(sheetSido);
                            setVisible(PAGE_SIZE);
                            return [...prev, { id: sheetSido, sido: sheetSido, gu: '' }];
                          });
                        }}
                        className={`flex justify-between items-center w-full cursor-pointer px-[14px] py-[13px] rounded-[14px] mb-[9px] ${sidoChecked ? 'border-[1.5px] border-[#FFD400] bg-[#FFFBE6]' : 'border border-[#EAEAE4] bg-[#F8F8F6]'}`}
                      >
                        <div className="text-left">
                          <div className="text-[14.5px] font-extrabold text-[#191919]">{SIDO_SHORT[sheetSido] ?? sheetSido} 전체</div>
                          <div className="text-[11.5px] text-[#9A9A92] mt-[1px]">시군구 구분 없이 전체 검색</div>
                        </div>
                        <span className="text-[18px] font-extrabold" style={{ color: sidoChecked ? '#C99A00' : '#B8B8B0' }}>{sidoChecked ? '✓' : '＋'}</span>
                      </button>
                    );
                  })()}
                  {guLoading ? (
                    <div className="text-center text-[13px] text-[#ADADA4] py-[20px]">불러오는 중...</div>
                  ) : (
                    <div className="flex flex-col gap-[9px]">
                      {guList.map(({ gu, count }) => {
                        const id = `${sheetSido}/${gu}`;
                        const checked = addedRegions.some(a => a.id === id);
                        return (
                          <button key={gu} onClick={() => sheetSido && toggleRegion(id, sheetSido, gu)}
                            className={`flex justify-between items-center gap-[8px] w-full cursor-pointer px-[14px] py-[13px] rounded-[14px] ${checked ? 'border-[1.5px] border-[#FFD400] bg-[#FFFBE6]' : 'border border-[#EDEDE7] bg-white'}`}>
                            <div className="text-left">
                              <div className="text-[14.5px] font-bold text-[#191919]">{gu}</div>
                              <div className="text-[11.5px] text-[#9A9A92] mt-[2px]">{count.toLocaleString()}개 단지</div>
                            </div>
                            <span className="text-[18px] font-extrabold" style={{ color: checked ? '#C99A00' : '#B8B8B0' }}>{checked ? '✓' : '＋'}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}

        {/* Search bottom sheet */}
        {searchOpen && (
          <>
            <div className="fixed inset-0 z-40 bg-[rgba(20,20,18,.34)]" onClick={() => { setSearchOpen(false); setSelectedComplex(null); setQ(''); }} />
            <div className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-[390px] bg-white rounded-t-[26px] px-[20px] pt-[10px] pb-[26px] max-h-[84dvh] overflow-y-auto overscroll-contain" style={{animation:'sheetUp .26s cubic-bezier(.22,1,.36,1)'}}>
              <div className="w-[38px] h-[4px] bg-[#E2E2DC] rounded-[3px] mx-auto mb-[16px] mt-[6px]" />
              {selectedComplex ? (
                <>
                  <button onClick={() => setSelectedComplex(null)} className="flex items-center gap-[6px] text-[13px] text-[#9A9A92] font-semibold mb-[14px] border-none bg-transparent cursor-pointer p-0">‹ 다시 검색</button>
                  <div className="text-[17px] font-extrabold text-[#191919] mb-[4px]">{selectedComplex.name}</div>
                  <div className="text-[12.5px] text-[#8A8A82] mb-[20px]">{areaLabel(selectedComplex.sido, selectedComplex.gu, selectedComplex.dong)} · {selectedComplex.year_built ?? '-'}년</div>
                  <div className="text-[12px] font-bold text-[#A0A098] mb-[12px]">평형을 선택하세요</div>
                  <div className="flex flex-col gap-[9px]">
                    {selectedComplex.variants.map(v => (
                      <button key={v.aptId} onClick={() => handlePickPyeong(v.aptId)}
                        disabled={v.price == null}   // 최근 6개월 거래가 없으면 기준 가격이 없어 추천할 수 없다
                        className="flex items-center justify-between border border-[#EDEDE7] bg-white rounded-[14px] px-[16px] py-[14px] cursor-pointer w-full hover:border-[#FFD400] hover:bg-[#FFFBE6] transition-colors disabled:cursor-default disabled:opacity-60 disabled:hover:border-[#EDEDE7] disabled:hover:bg-white">
                        <div className="text-left">
                          <div className="flex items-center gap-[6px]">
                            <span className="text-[15px] font-extrabold text-[#191919]">{v.label}</span>
                            {v.annualDeals > 0 && <AnnualBadge n={v.annualDeals} />}
                          </div>
                          <div className="text-[11.5px] text-[#9A9A92] mt-[2px]">전용 {v.area}㎡</div>
                        </div>
                        <span className="text-[16px] font-extrabold text-[#191919]">{v.price != null ? won(v.price) : <span className="text-[13px] text-[#ADADA4]">최근 거래 없음</span>}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-[17px] font-extrabold text-[#191919] mb-[13px]">관심 아파트 선택</div>
                  <div className="flex items-center gap-[8px] bg-[#F4F4F0] rounded-[14px] px-[14px] py-[12px] mb-[16px]">
                    <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
                      <circle cx="6.5" cy="6.5" r="5" stroke="#B0B0A8" strokeWidth="2"/>
                      <path d="M10.5 10.5L13 13" stroke="#B0B0A8" strokeWidth="2" strokeLinecap="round"/>
                    </svg>
                    <input value={q} onChange={e => setQ(e.target.value)} placeholder="아파트명으로 검색" autoFocus
                      className="border-none bg-transparent outline-none text-[14px] flex-1 text-[#191919] placeholder:text-[#ADADA4]" />
                  </div>
                  <div className="text-[12px] font-bold text-[#A0A098] mb-[9px]">검색 결과</div>
                  {searchLoading && <div className="text-center text-[13px] text-[#ADADA4] py-[16px]">검색 중...</div>}
                  <div className="flex flex-col gap-[8px]">
                    {searchResults.map(c => (
                      <button key={`${c.name}-${c.gu}`} onClick={() => handlePickComplex(c)}
                        className="flex items-center justify-between gap-[10px] border border-[#EFEFE9] bg-white rounded-[14px] px-[14px] py-[12px] cursor-pointer w-full hover:border-[#FFD400] hover:bg-[#FFFBE6] transition-colors">
                        <div className="text-left min-w-0">
                          <div className="flex items-center gap-[6px]">
                            <span className="text-[14.5px] font-bold text-[#191919] truncate">{c.name}</span>
                            <span className="text-[10px] font-semibold text-[#C99A00] bg-[#FFF6D6] px-[5px] py-[1px] rounded-[4px] flex-none whitespace-nowrap">
                              {c.sido.replace('특별시','').replace('광역시','').replace('특별자치시','').replace('특별자치도','').replace('도','').replace('시','')}
                            </span>
                          </div>
                          <div className="text-[11.5px] text-[#9A9A92] mt-[2px]">{areaLabel(c.sido, c.gu, c.dong)} · {c.variants.map(v => v.label).join('/')}</div>
                          {/* 실거래 이름 여럿이 한 단지로 합쳐진 곳: 거래 수·평균이 합산이라는 걸 보이게 */}
                          {c.mergedNames && <div className="text-[11px] text-[#ADADA4] mt-[1px] break-keep">{c.mergedNames} 합산</div>}
                        </div>
                        <span className="text-[12px] text-[#9A9A92] whitespace-nowrap">평형 선택 ›</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {/* Toast */}
        <div className={`fixed bottom-[32px] left-1/2 -translate-x-1/2 bg-[#1A1A1A] text-white text-[13px] font-semibold px-[18px] py-[11px] rounded-[12px] shadow-lg transition-all duration-200 whitespace-nowrap pointer-events-none z-50 ${toast ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}`}>
          서비스 준비중입니다
        </div>

      </div>
    </div>
  );
}
