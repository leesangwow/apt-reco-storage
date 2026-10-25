import { NextRequest, NextResponse } from 'next/server';
import { recommend } from '@/lib/cards';

// 매매 추천 목록 (sale_cards). 로직은 전월세와 같아 lib/cards.ts에 있다.
export async function GET(req: NextRequest) {
  const { status, body } = await recommend('sale', req.nextUrl.searchParams);
  return NextResponse.json(body, { status });
}
