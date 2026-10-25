'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * 데이터 동기화 현황.
 *
 * 수집과 계산은 이 앱이 하지 않는다. 기준정보 처리 레포(local_data_preprocess)가 로컬 PC에서
 * 실거래·K-apt를 받아 계산하고, Supabase에 바뀐 행만 올린다 (scripts/publish.py sync).
 * 이 화면은 그 동기화 기록(sync_runs)과 데이터 기준일(data_status)을 보여준다.
 */
interface Run {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  status: string;
  mode: string;
  asOf: string | null;
  inserts: number;
  updates: number;
  deletes: number;
  changes: Record<string, { insert: number; update: number; delete: number }> | null;
  note: string | null;
}

interface Status {
  asOf: string | null;
  syncedAt: string | null;
  runs: Run[];
  sidos: { sido: string; cards: number }[];
}

/** 동기화는 주 2회 기준. 4일 넘게 안 돌면 지연으로 본다. */
const STALE_MS = 4 * 24 * 60 * 60 * 1000;

function ago(iso: string | null): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}분 전`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.floor(hours / 24)}일 전`;
}

function isStale(iso: string | null): boolean {
  return !!iso && Date.now() - new Date(iso).getTime() > STALE_MS;
}

function when(iso: string): string {
  return iso.slice(5, 16).replace('T', ' ');
}

function seconds(a: string, b: string | null): string {
  if (!b) return '—';
  return `${Math.max(0, (new Date(b).getTime() - new Date(a).getTime()) / 1000).toFixed(1)}초`;
}

const TONE = {
  ok:   'bg-[#E6F4EA] text-[#1E6B3A]',
  warn: 'bg-[#FDF3D8] text-[#8A6100]',
  bad:  'bg-[#FBEAEA] text-[#A32D2D]',
};

export default function AdminContent() {
  const router = useRouter();
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    fetch('/api/admin/status')
      .then(async res => {
        if (res.status === 401) { router.replace('/admin/login'); return null; }
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? '불러오지 못했습니다');
        return body;
      })
      .then(body => { if (body) setData(body); })
      .catch(e => setError(e.message));
  }, [router]);

  async function logout() {
    await fetch('/api/admin/login', { method: 'DELETE' });
    router.replace('/admin/login');
  }

  const last = data?.runs[0];
  const health = !data ? null
    : !last ? { label: '기록 없음', tone: 'warn' as const }
    : last.status !== 'ok' ? { label: '마지막 동기화 실패', tone: 'bad' as const }
    : isStale(data.syncedAt) ? { label: '지연', tone: 'warn' as const }
    : { label: '정상', tone: 'ok' as const };
  const totalCards = data?.sidos.reduce((s, r) => s + r.cards, 0) ?? 0;

  return (
    <>
      <div className="flex items-baseline justify-between mb-6">
        <h1 className="text-[18px] font-medium">데이터 동기화 현황</h1>
        <button onClick={logout} className="text-[13px] text-[#8A8A82] hover:text-[#1F1F1D]">
          로그아웃
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
        {[
          { label: '상태', value: health?.label ?? '—' },
          { label: '데이터 기준일', value: data?.asOf ?? '—' },
          { label: '마지막 동기화', value: ago(data?.syncedAt ?? null) },
          { label: '매매 카드', value: data ? totalCards.toLocaleString() : '—' },
        ].map(c => (
          <div key={c.label} className="rounded-lg bg-[#F5F5F0] p-4">
            <p className="text-[13px] text-[#8A8A82] mb-1">{c.label}</p>
            <p className="text-[20px] font-medium">{c.value}</p>
          </div>
        ))}
      </div>

      {error && (
        <div className="rounded-lg bg-[#FBEAEA] text-[#A32D2D] text-[13px] p-4 mb-6">
          현황을 불러오지 못했습니다: {error}
        </div>
      )}
      {!data && !error && <p className="text-[14px] text-[#8A8A82]">불러오는 중...</p>}

      {data && (
        <>
          <h2 className="text-[14px] font-medium mb-3">최근 동기화</h2>
          <div className="rounded-xl border border-[#E6E6DE] overflow-x-auto mb-8">
            <table className="w-full min-w-[640px] text-[13px]">
              <thead>
                <tr className="text-left text-[#8A8A82]">
                  <th className="font-normal px-4 py-3">시각</th>
                  <th className="font-normal py-3">상태</th>
                  <th className="font-normal py-3">방식</th>
                  <th className="font-normal py-3">기준일</th>
                  <th className="font-normal py-3 text-right">추가</th>
                  <th className="font-normal py-3 text-right">변경</th>
                  <th className="font-normal py-3 text-right">삭제</th>
                  <th className="font-normal px-4 py-3 text-right">소요</th>
                </tr>
              </thead>
              <tbody>
                {data.runs.map(r => (
                  <tr key={r.id} onClick={() => setOpen(open === r.id ? null : r.id)}
                    className="border-t border-[#EFEFE9] cursor-pointer hover:bg-[#FAFAF7]">
                    <td className="px-4 py-3">
                      {when(r.startedAt)}
                      {open === r.id && r.changes && (
                        <div className="mt-2 font-mono text-[12px] text-[#8A8A82] whitespace-pre-wrap">
                          {Object.entries(r.changes).map(([t, c]) => `${t}  +${c.insert} ~${c.update} -${c.delete}`).join('\n')}
                          {r.note ? `\n${r.note}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-3">
                      <span className={`inline-block px-2 py-1 rounded text-[12px] ${r.status === 'ok' ? TONE.ok : TONE.bad}`}>
                        {r.status === 'ok' ? '성공' : '실패'}
                      </span>
                    </td>
                    <td className="py-3 text-[#8A8A82]">{r.mode === 'full' ? '전체' : '바뀐 행만'}</td>
                    <td className="py-3 text-[#8A8A82]">{r.asOf ?? '—'}</td>
                    <td className="py-3 text-right">{r.inserts.toLocaleString()}</td>
                    <td className="py-3 text-right">{r.updates.toLocaleString()}</td>
                    <td className="py-3 text-right">{r.deletes.toLocaleString()}</td>
                    <td className="px-4 py-3 text-right text-[#8A8A82]">{seconds(r.startedAt, r.finishedAt)}</td>
                  </tr>
                ))}
                {data.runs.length === 0 && (
                  <tr><td colSpan={8} className="px-4 py-6 text-center text-[#8A8A82]">아직 동기화 기록이 없습니다</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <h2 className="text-[14px] font-medium mb-3">시도별 매매 카드</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-6">
            {data.sidos.map(s => (
              <div key={s.sido} className="rounded-md border border-[#EFEFE9] px-3 py-2 flex justify-between text-[13px]">
                <span>{s.sido}</span>
                <span className="text-[#8A8A82]">{s.cards.toLocaleString()}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <p className="mt-4 text-[12px] text-[#8A8A82]">
        데이터는 기준정보 처리 PC에서 주 2회 수집·계산해 바뀐 행만 올립니다. 행을 누르면 테이블별 변경 수가 열립니다.
        <br />
        카드 하나는 단지 + 1평 그룹(통칭평형)입니다. 평균가·신선도·12개월 거래 수는 데이터 기준일 기준입니다.
      </p>
    </>
  );
}
