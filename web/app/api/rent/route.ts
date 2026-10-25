import { NextRequest, NextResponse } from 'next/server';
import { recommend } from '@/lib/cards';

// 전세 추천 목록 (rent_cards, 전세·신규 계약 기준). 로직은 매매와 같아 lib/cards.ts에 있다.
export async function GET(req: NextRequest) {
  const { status, body } = await recommend('rent', req.nextUrl.searchParams);
  return NextResponse.json(body, { status });
}
