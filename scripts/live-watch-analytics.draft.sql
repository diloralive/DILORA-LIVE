-- Draft only. Do not apply until LiveKit membership verification and anti-fraud review.
create table if not exists public.live_watch_sessions (
 session_id uuid primary key,
 host_id uuid not null references public.profiles(id) on delete cascade,
 viewer_id uuid not null references public.profiles(id) on delete cascade,
 room_name text not null,
 started_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now(),
 watch_seconds bigint not null default 0 check(watch_seconds>=0),
 check(host_id<>viewer_id),
 check(room_name='dilora-'||host_id::text)
);
alter table public.live_watch_sessions enable row level security;
revoke all on public.live_watch_sessions from anon,authenticated;
create or replace function public.record_live_watch_heartbeat(p_session_id uuid,p_host_id uuid,p_room_name text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_user uuid:=auth.uid(); v_row public.live_watch_sessions%rowtype; v_now timestamptz:=clock_timestamp(); v_delta integer;
begin
 if v_user is null or v_user=p_host_id or p_room_name<>'dilora-'||p_host_id::text then raise exception 'Invalid viewer or room'; end if;
 insert into public.live_watch_sessions(session_id,host_id,viewer_id,room_name,started_at,last_seen_at)
 values(p_session_id,p_host_id,v_user,p_room_name,v_now,v_now) on conflict(session_id) do nothing;
 select * into v_row from public.live_watch_sessions where session_id=p_session_id for update;
 if v_row.viewer_id<>v_user or v_row.host_id<>p_host_id or v_row.room_name<>p_room_name then raise exception 'Session mismatch'; end if;
 v_delta:=floor(extract(epoch from v_now-v_row.last_seen_at));
 if v_delta>=10 then update public.live_watch_sessions set last_seen_at=v_now,watch_seconds=watch_seconds+least(v_delta,20) where session_id=p_session_id; end if;
end $$;
revoke all on function public.record_live_watch_heartbeat(uuid,uuid,text) from public;
grant execute on function public.record_live_watch_heartbeat(uuid,uuid,text) to authenticated;
create or replace function public.get_live_watch_analytics(p_days integer default 7)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
 with rows as (select * from public.live_watch_sessions where host_id=auth.uid() and started_at>=now()-make_interval(days=>greatest(1,least(90,p_days))))
 select jsonb_build_object('total_seconds',coalesce(sum(watch_seconds),0),'today_seconds',coalesce(sum(watch_seconds) filter(where started_at>=date_trunc('day',now())),0),'unique_viewers',count(distinct viewer_id),'average_seconds',coalesce(avg(watch_seconds),0),'live_sessions',count(distinct room_name||started_at::date)) from rows;
$$;
revoke all on function public.get_live_watch_analytics(integer) from public;
grant execute on function public.get_live_watch_analytics(integer) to authenticated;
-- Limitations: client heartbeats are not proof of LiveKit attendance. Multiple sessions
-- can inflate totals. Session count is an approximation until a server-issued broadcast ID exists.
-- Do not use for payouts, eligibility, or public verified counters. Add server-side LiveKit
-- membership validation, broadcast IDs, daily anti-abuse limits, retention, and replay storage first.
