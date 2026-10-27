import { areaLabel, guName } from './regions';

/**
 * 네이버지도·네이버 부동산으로 가는 바깥 링크.
 *
 * 부동산은 네이버 단지번호(complexes.naver_no)가 있으면 단지 페이지로 바로 간다. 번호는 로컬 기준정보 처리에서
 * 법정동 코드 + 이름으로 맞췄고(웹 단지의 약 90%), 못 찾았거나 네이버에서 여러 단지로 나뉘는 단지는 비어 있어
 * 지금처럼 검색으로 간다. 지도는 좌표가 없어 검색 URL이다.
 *
 * 지도는 도로명주소로 검색한다. 단지명으로 찾으면 이름이 비슷한 이웃 단지가 먼저
 * 걸리는 일이 있었다 ('동래구 사직동 사직쌍용예가'). 주소는 건물 하나로 떨어져서
 * 그런 혼동이 없다. 국토부 자료의 도로명은 시군구가 빠진 '율하3로 100' 꼴이라
 * 시도·시군구를 앞에 붙인다 ('중구 ○○로 1'은 여러 도시에 있다).
 */
interface Place { name: string; sido: string; gu: string; dong: string; address: string | null; naverNo?: number | null; }

/** 건물번호까지 있는 도로명만 쓴다. 비었거나 '-'·도로 이름만 있으면 위치가 안 정해진다. */
function roadAddress(p: Place): string | null {
  const a = p.address?.trim();
  if (!a || !/\d+(-\d+)?$/.test(a)) return null;
  // v2 데이터의 주소(K-apt 도로명주소)는 '서울특별시 송파구 송파대로 345'처럼 시도·시군구가 이미 붙어 있다
  if (a.startsWith(p.sido)) return a;
  return [p.sido, guName(p.sido, p.gu), a].filter(Boolean).join(' ');
}

/** 이름 검색어. 국토부 단지명은 흔해서('현대', '삼성') 동을 붙여 지역을 좁힌다. */
function nameQuery(p: Place): string {
  return `${areaLabel(p.sido, p.gu, p.dong)} ${p.name}`.trim();
}

export function naverMapUrl(p: Place): string {
  return `https://map.naver.com/p/search/${encodeURIComponent(roadAddress(p) ?? nameQuery(p))}`;
}

/**
 * 부동산 검색어는 "동 단지명"이다. 구까지 붙인 "구 동 단지명"은 네이버 부동산 검색이
 * "찾을 수 없습니다"로 떨어지는 단지가 많았고, 동만 붙이면 대부분 맞게 찾는다
 * (사용자가 직접 비교해 확인). 동이 비면 단지명만 쓴다.
 */
export function naverLandUrl(p: Place): string {
  // 단지 상세 (fin.land). 예전 new.land·m.land의 단지번호와 같은 번호다
  if (p.naverNo) return `https://fin.land.naver.com/complexes/${p.naverNo}`;
  const q = [p.dong, p.name].filter(Boolean).join(' ');
  return `https://m.land.naver.com/search/result/${encodeURIComponent(q)}`;
}
