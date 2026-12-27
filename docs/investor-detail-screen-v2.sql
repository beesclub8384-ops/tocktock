-- 외국인·투신·사모 동시 매수 화면용 계산 (2판, 2026-12-27 Supabase tocktock 에 적용).
-- 1판(investor_detail_screen)은 되돌릴 때를 위해 DB 에 그대로 둔다.
create or replace function public.investor_detail_screen_v2(p_days integer)
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  with per_date as materialized (
    select date, count(*) as n
    from investor_detail_daily
    where date >= current_date - 130
    group by date
  ),
  judged as (
    -- 그날 자료가 다 들어왔는지: 바로 앞 10거래일 중 가장 많이 들어온 날의 80% 이상.
    -- 두 수집 중 하나만 들어온 날은 37%·63%라 걸러지고, 매주 목록 교체(열흘에 많아야 10% 안팎)는 통과한다.
    -- 130일 전체의 최댓값과 견주면 목록이 바뀔수록 옛날 수만 불어나 최신 날짜가 빠진다.
    select date, n,
           n >= 0.8 * coalesce(max(n) over (order by date rows between 10 preceding and 1 preceding), n) as full_day
    from per_date
  ),
  cal as materialized (
    select date, n, row_number() over (order by date desc) as rn
    from judged where full_day
  ),
  win as materialized (
    select date, rn from cal where rn <= p_days
  ),
  b as (
    select min(date) as d0, max(date) as d1 from win
  ),
  base as (
    select d.code, w.rn, d.close, d.foreign_amt, d.trust_amt, d.private_amt,
           (d.foreign_amt > 0 and d.trust_amt > 0 and d.private_amt > 0) as ok
    from win w join investor_detail_daily d on d.date = w.date
  ),
  agg as (
    select code,
           sum(foreign_amt)::bigint as f, sum(trust_amt)::bigint as t, sum(private_amt)::bigint as p,
           count(*)::int as n_days,
           count(*) filter (where ok)::int as n_joint,
           max(close) filter (where rn = 1) as close_end,
           jsonb_object_agg(rn, ok) as oks
    from base
    group by code
    -- 마지막 날 자료가 없는 종목(목록에서 빠짐·거래정지)은 뺀다
    having bool_or(rn = 1)
       and sum(foreign_amt) > 0 and sum(trust_amt) > 0 and sum(private_amt) > 0
  )
  select jsonb_build_object(
    'dates', (select jsonb_agg(date order by date) from win),
    'universe', (select n from cal where rn = 1),
    -- 자료가 덜 들어와 계산에서 뺀 날 (기간 시작일 이후)
    'partial', coalesce((select jsonb_agg(jsonb_build_object('date', date, 'n', n) order by date)
                         from judged, b where not full_day and date > b.d0), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'code', a.code, 'f', a.f, 't', a.t, 'p', a.p,
        'days', a.n_days, 'joint', a.n_joint,
        'close', a.close_end,
        -- 기간 첫날의 바로 앞 거래일 종가. 기간 중 상장한 종목은 null
        'prev', case when a.oks ? (p_days)::text then
                  (select x.close from investor_detail_daily x
                   where x.code = a.code and x.date < b.d0 and x.date >= b.d0 - 30
                   order by x.date desc limit 1) end,
        -- 날짜 칸 (오래된 → 최신). 1 셋 다 순매수, 0 아님, - 자료 없음
        'mask', (select string_agg(case when a.oks -> w.rn::text is null then '-'
                                        when (a.oks ->> w.rn::text)::boolean then '1' else '0' end, '' order by w.date)
                 from win w),
        -- 마지막 날부터 거꾸로, 시장 날짜를 하나도 건너뛰지 않고 센 연속일
        'streak', (select coalesce(min(c.rn) filter (where not coalesce(d.foreign_amt > 0 and d.trust_amt > 0 and d.private_amt > 0, false)) - 1, count(*))::int
                   from cal c left join investor_detail_daily d on d.code = a.code and d.date = c.date)
      ) order by a.f + a.t + a.p desc) from agg a), '[]'::jsonb)
  )
  from b;
$function$;

revoke all on function public.investor_detail_screen_v2(integer) from public, anon, authenticated;
grant execute on function public.investor_detail_screen_v2(integer) to service_role;
-- 서버 키로만 쓰는 표. 행 보안(RLS)에 더해 권한도 거둔다
revoke all on table public.investor_detail_daily from anon, authenticated;
