import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';

export const maxDuration = 60;

export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    revalidatePath('/api/credit-balance');
    revalidatePath('/api/credit-vs-index');
    revalidatePath('/api/credit-overheat');

    // 2026-12-18 재발 방지: 캐시를 비운 뒤 과열지수를 실제로 다시 계산해 보고,
    // 자료를 못 받았거나 0 으로만 나오면 cron 응답을 오류로 남긴다(예전에는 전부 0 이어도 success 였다).
    const check = await checkOverheat(new URL('/api/credit-overheat', request.url).toString());
    if (!check.ok) {
      console.error('refresh-credit: 과열지수 점검 실패', check);
      return NextResponse.json(
        { success: false, error: `과열지수 점검 실패: ${check.reason}`, check, timestamp: new Date().toISOString() },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: '신용융자 데이터 캐시 갱신 완료',
      check,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: String(error) }, { status: 500 });
  }
}

interface OverheatCheck {
  ok: boolean;
  reason?: string;
  status?: number;
  source?: string;
  dataPoints?: number;
  zeros?: number;
  lastDate?: string;
  current?: number;
}

async function checkOverheat(url: string): Promise<OverheatCheck> {
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(50000) });
    const json = (await res.json()) as {
      error?: string;
      reason?: string;
      source?: string;
      data?: { date: string; index: number }[];
      stats?: { current: number };
    };
    if (!res.ok) return { ok: false, status: res.status, reason: json.reason ?? json.error ?? `HTTP ${res.status}` };
    const data = json.data ?? [];
    const zeros = data.filter((d) => !(d.index > 0)).length;
    const base = {
      status: res.status,
      source: json.source,
      dataPoints: data.length,
      zeros,
      lastDate: data[data.length - 1]?.date,
      current: json.stats?.current,
    };
    if (data.length === 0) return { ok: false, reason: '자료 0건', ...base };
    if (zeros > 0) return { ok: false, reason: `0 인 날 ${zeros}일`, ...base };
    if (json.source !== 'marketCap') return { ok: false, reason: `시가총액 자료 대신 근사치(${json.source}) 사용 중`, ...base };
    return { ok: true, ...base };
  } catch (e) {
    return { ok: false, reason: String(e) };
  }
}
