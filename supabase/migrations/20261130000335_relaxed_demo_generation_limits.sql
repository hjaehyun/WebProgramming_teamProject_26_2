begin;

-- Demonstration allowance stays active until a later policy change; it does not reset counters.
-- Keep these values aligned with src/lib/generation-limits.js (covered by database tests).
-- Request ownership, consent, locks, leases and idempotency are unchanged.
alter table public.daily_artworks drop constraint daily_artworks_attempts_check,
  add constraint daily_artworks_attempts_check check (attempts between 0 and 20);
alter table public.deleted_artwork_attempts drop constraint deleted_artwork_attempts_attempts_check,
  add constraint deleted_artwork_attempts_attempts_check check (attempts between 0 and 20);
alter table public.daily_cartoons drop constraint daily_cartoons_attempts_check,
  add constraint daily_cartoons_attempts_check check (attempts between 0 and 20);
alter table public.daily_connections drop constraint daily_connections_attempts_check,
  add constraint daily_connections_attempts_check check (attempts between 1 and 20),
  drop constraint daily_connections_request_ids_check,
  add constraint daily_connections_request_ids_check check (cardinality(request_ids) <= 20);
alter table public.deleted_connection_attempts drop constraint deleted_connection_attempts_attempts_check,
  add constraint deleted_connection_attempts_attempts_check check (attempts between 1 and 20),
  drop constraint deleted_connection_attempts_request_ids_check,
  add constraint deleted_connection_attempts_request_ids_check check (cardinality(request_ids) <= 20);
alter table public.ai_daily_usage drop constraint ai_daily_usage_calls_check,
  add constraint ai_daily_usage_calls_check check (calls between 0 and 40);


create or replace function public.close_day_for(p_user uuid, p_date date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_style text; v_snapshot jsonb; v_used integer; v_profile jsonb;
begin
  if p_date > (now() at time zone 'Asia/Seoul')::date then raise exception '미래의 날짜는 마감할 수 없어요.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || p_date::text, 0));
  select id into v_id from public.daily_artworks where user_id = p_user and artwork_date = p_date;
  if found then return v_id; end if;
  select art_style, case when art_profile_enabled then jsonb_strip_nulls(jsonb_build_object(
      'gender', nullif(art_profile->>'gender','unspecified'),
      'ageRange', nullif(art_profile->>'ageRange','unspecified'),
      'occupation', nullif(btrim(art_profile->>'occupation'),''),
      'appearance', nullif(btrim(art_profile->>'appearance'),'')
    )) else '{}'::jsonb end into v_style,v_profile
    from public.profiles where id = p_user and ai_consent_at is not null;
  if not found then raise exception '설정에서 AI 그림 생성에 동의해 주세요.'; end if;
  select jsonb_agg(jsonb_build_object('content', content, 'created_at', created_at) order by created_at) into v_snapshot
    from public.entries where user_id = p_user and entry_date = p_date;
  if v_snapshot is null then raise exception '먼저 조각글을 남겨 주세요.'; end if;
  select coalesce(max(attempts), 0) into v_used from public.deleted_artwork_attempts where user_id = p_user and artwork_date = p_date;
  insert into public.daily_artworks(user_id, artwork_date, art_style, entry_snapshot, profile_snapshot, attempts, status, error_message)
    values(p_user, p_date, v_style, v_snapshot, v_profile, v_used,
      case when v_used >= 20 then 'failed' else 'queued' end,
      case when v_used >= 20 then '이날 그림은 20회를 모두 그렸어요.' end)
    returning id into v_id;
  return v_id;
end; $$;

create or replace function public.request_team_artwork(p_date date, p_redraw boolean, p_request_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_job public.daily_artworks; v_style text; v_id uuid;
  v_snapshot jsonb; v_changed boolean; v_profile jsonb;
begin
  if v_user is null then raise exception '로그인이 필요해요.'; end if;
  select art_style, case when art_profile_enabled then jsonb_strip_nulls(jsonb_build_object(
      'gender', nullif(art_profile->>'gender','unspecified'),
      'ageRange', nullif(art_profile->>'ageRange','unspecified'),
      'occupation', nullif(btrim(art_profile->>'occupation'),''),
      'appearance', nullif(btrim(art_profile->>'appearance'),'')
    )) else '{}'::jsonb end into v_style,v_profile
    from public.profiles where id=v_user and ai_consent_at is not null and deleting_at is null for no key update;
  if not found then raise exception '프로필에서 AI 전송에 동의해 주세요.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text || p_date::text,0));
  select * into v_job from public.daily_artworks where user_id=v_user and artwork_date=p_date for update;
  if not found then
    if p_redraw then raise exception '그림을 찾을 수 없어요.'; end if;
    v_id := public.close_day(p_date);
    update public.daily_artworks set last_request_id=p_request_id where id=v_id;
    return v_id;
  end if;
  if v_job.last_request_id=p_request_id then return v_job.id; end if;
  if v_job.status in ('queued','processing') then return v_job.id; end if;
  if v_job.status='ready' and not p_redraw then return v_job.id; end if;
  if v_job.attempts>=20 then raise exception '이날 그림의 생성 시도 20회를 모두 사용했어요.'; end if;
  select jsonb_agg(jsonb_build_object('content',content,'created_at',created_at) order by created_at) into v_snapshot
    from public.entries where user_id=v_user and entry_date=p_date;
  if v_snapshot is null then raise exception '먼저 조각글을 남겨 주세요.'; end if;
  v_changed := (select array_agg(e->>'content' order by e->>'content') from jsonb_array_elements(v_snapshot) e)
    is distinct from (select array_agg(e->>'content' order by e->>'content') from jsonb_array_elements(v_job.entry_snapshot) e);
  v_changed := v_changed or (v_profile is distinct from v_job.profile_snapshot);
  update public.daily_artworks set status='queued', error_message=null, last_request_id=p_request_id,
    art_style=case when p_redraw then v_style else art_style end,
    image_prompt=case when p_redraw or v_changed then null else image_prompt end,
    entry_snapshot=v_snapshot,profile_snapshot=v_profile
  where id=v_job.id;
  return v_job.id;
end; $$;

create or replace function public.claim_artwork(p_id uuid default null) returns setof public.daily_artworks
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  update public.daily_artworks a set status='failed', error_message='생성이 중단됐어요. 다시 시도 횟수를 모두 사용했어요.'
    where status='processing' and claimed_at < now()-interval '10 minutes' and attempts>=20
    and exists(select 1 from public.profiles p where p.id=a.user_id and p.deleting_at is null);
  select a.id into v_id from public.daily_artworks a join public.profiles p on p.id=a.user_id
    where (p_id is null or a.id=p_id) and p.ai_consent_at is not null and p.deleting_at is null and a.attempts<20 and
    (a.status='queued' or (a.status='processing' and a.claimed_at < now()-interval '10 minutes'))
    order by a.created_at for update of a skip locked for no key update of p skip locked limit 1;
  if v_id is null then return; end if;
  return query update public.daily_artworks set status='processing', attempts=attempts+1, claimed_at=now(), claim_token=gen_random_uuid(), error_message=null where id=v_id returning *;
end; $$;

create or replace function public.retry_artwork(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and ai_consent_at is not null) then raise exception 'AI 그림 생성 동의가 필요해요.'; end if;
  update public.daily_artworks set status = 'queued', error_message = null where id = p_id and user_id = auth.uid() and status = 'failed' and attempts < 20;
  if not found then raise exception '다시 시도할 수 없어요. 생성은 하루에 최대 20회 시도할 수 있어요.'; end if;
end;
$$;

create or replace function harujogak_private.worker_tick()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_control harujogak_private.worker_control%rowtype;
  v_response record;
  v_payload jsonb;
  v_secret text;
  v_secret_count integer;
  v_request_id bigint;
  v_outcome text;
  v_now timestamptz := pg_catalog.now();
begin
  -- Also serialize manual calls. This lock lasts for the SQL transaction,
  -- while the persistent request ID below guards the asynchronous HTTP work.
  if not pg_catalog.pg_try_advisory_xact_lock(
    pg_catalog.hashtextextended('harujogak-artwork-worker', 0)
  ) then
    return 'tick_busy';
  end if;

  select * into strict v_control
  from harujogak_private.worker_control
  where singleton
  for update;

  update harujogak_private.worker_control set last_tick = v_now where singleton;
  if not v_control.enabled then
    update harujogak_private.worker_control set last_outcome = 'disabled' where singleton;
    return 'disabled';
  end if;

  if v_control.last_maintenance is null
    or v_control.last_maintenance < v_now - interval '1 day' then
    -- Limit retention cleanup to this application's own scheduler history.
    delete from cron.job_run_details d
    using cron.job j
    where d.jobid = j.jobid
      and j.jobname = 'harujogak-artwork-worker'
      and j.username = current_user
      and d.end_time < v_now - interval '7 days';
    delete from harujogak_private.worker_dispatches
    where dispatched_at < v_now - interval '14 days'
      and request_id is distinct from v_control.last_request_id;
    update harujogak_private.worker_control
      set last_maintenance = v_now where singleton;
  end if;

  -- Midnight is evaluated by the existing KST-aware, idempotent function.
  perform public.enqueue_closed_days();

  -- A final interrupted attempt must reach failed even when no other work is
  -- available. This is the same terminal transition as claim_artwork().
  update public.daily_artworks
  set status = 'failed',
      error_message = '생성이 중단됐어요. 다시 시도 횟수를 모두 사용했어요.'
  where status = 'processing'
    and claimed_at < v_now - interval '10 minutes'
    and attempts >= 20;

  if v_control.last_request_id is not null then
    select status_code, timed_out, error_msg, content into v_response
    from net._http_response where id = v_control.last_request_id;

    if found then
      -- Do not copy response content or error text to durable tables/logs.
      if coalesce(v_response.timed_out, false) or v_response.error_msg is not null then
        v_outcome := 'transport_error';
      elsif v_response.status_code is null
        or v_response.status_code not between 200 and 299 then
        v_outcome := 'http_error';
      else
        begin
          v_payload := v_response.content::jsonb;
        exception when others then
          v_payload := null;
        end;
        if v_payload -> 'processed' = 'false'::jsonb then
          v_outcome := 'no_work';
        elsif v_payload -> 'processed' = 'true'::jsonb
          and v_payload ->> 'status' in ('ready', 'failed', 'unknown') then
          v_outcome := v_payload ->> 'status';
        else
          v_outcome := 'invalid_response';
        end if;
      end if;

      update harujogak_private.worker_dispatches
      set finished_at = v_now,
          http_status = case when v_response.status_code between 100 and 599
            then v_response.status_code else null end,
          outcome = v_outcome
      where request_id = v_control.last_request_id and finished_at is null;
      update harujogak_private.worker_control
        set last_request_id = null, last_outcome = v_outcome where singleton;

    elsif exists (
      select 1 from net.http_request_queue where id = v_control.last_request_id
    ) or v_control.last_dispatched_at > v_now - interval '6 minutes' then
      -- A queued request can still be delivered after a delay. Do not add a
      -- second request simply because its wall-clock lease has elapsed.
      update harujogak_private.worker_control
        set last_outcome = 'pending_http' where singleton;
      return 'pending_http';
    else
      -- pg_net uses unlogged tables. A restart can lose transport state;
      -- artwork claims remain authoritative and are checked below.
      update harujogak_private.worker_dispatches
        set finished_at = v_now, outcome = 'lost_transport'
        where request_id = v_control.last_request_id and finished_at is null;
      update harujogak_private.worker_control
        set last_request_id = null, last_outcome = 'lost_transport' where singleton;
    end if;
  end if;

  -- A timeout does not prove that the remote worker stopped. Wait for the
  -- existing ten-minute claim expiry before allowing its recovery.
  if exists (
    select 1 from public.daily_artworks
    where status = 'processing'
      and (claimed_at is null or claimed_at >= v_now - interval '10 minutes')
  ) then
    update harujogak_private.worker_control
      set last_outcome = 'active_processing' where singleton;
    return 'active_processing';
  end if;

  if not exists (
    select 1 from public.daily_artworks a
    join public.profiles p on p.id = a.user_id
    where p.ai_consent_at is not null and a.attempts < 20
      and (a.status = 'queued' or (
        a.status = 'processing' and a.claimed_at < v_now - interval '10 minutes'
      ))
  ) then
    update harujogak_private.worker_control set last_outcome = 'idle' where singleton;
    return 'idle';
  end if;

  select count(*) into v_secret_count from vault.secrets
    where name = 'harujogak_worker_cron_secret';
  if v_secret_count <> 1 then
    update harujogak_private.worker_control set last_outcome = 'config_missing' where singleton;
    return 'config_missing';
  end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets
    where name = 'harujogak_worker_cron_secret';
  if v_secret is null or pg_catalog.char_length(v_secret) not between 32 and 256
    or pg_catalog.strpos(v_secret, pg_catalog.chr(13)) > 0
    or pg_catalog.strpos(v_secret, pg_catalog.chr(10)) > 0 then
    update harujogak_private.worker_control set last_outcome = 'config_invalid' where singleton;
    return 'config_invalid';
  end if;

  begin
    select net.http_post(
      url := 'https://harujogak-hihellow18.vercel.app/api/jobs',
      body := '{}'::jsonb,
      params := '{}'::jsonb,
      headers := pg_catalog.jsonb_build_object(
        'Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret
      ),
      timeout_milliseconds := 330000
    ) into v_request_id;
    if v_request_id is null then
      raise exception 'HTTP request was not queued';
    end if;
    insert into harujogak_private.worker_dispatches(request_id, dispatched_at, outcome)
      values (v_request_id, v_now, 'queued_http');
    update harujogak_private.worker_control
      set last_request_id = v_request_id, last_dispatched_at = v_now,
          last_outcome = 'queued_http' where singleton;
  exception when others then
    -- The subtransaction rolls back both the pg_net enqueue and its ledger.
    -- Never expose SQLERRM: a transport error may include request headers.
    update harujogak_private.worker_control
      set last_outcome = 'dispatch_error' where singleton;
    return 'dispatch_error';
  end;
  return 'queued_http';
exception when others then
  -- Roll back this tick's data changes before recording a sanitized failure.
  update harujogak_private.worker_control
    set last_tick = v_now, last_outcome = 'tick_error' where singleton;
  return 'tick_error';
end;
$$;

create or replace function public.claim_daily_cartoon(p_date date, p_retry_unavailable boolean)
returns setof public.daily_cartoons language plpgsql security invoker set search_path = '' as $$
declare v_job public.daily_cartoons;
begin
  if p_date is null or not isfinite(p_date) or p_date > (now() at time zone 'Asia/Seoul')::date then
    raise exception '오늘 또는 지난 날짜의 만평만 처리할 수 있어요.';
  end if;
  select * into v_job from public.daily_cartoons where cartoon_date = p_date for update skip locked;
  if not found then return; end if;

  if v_job.status = 'processing' and v_job.claimed_at < now() - interval '10 minutes' and v_job.attempts >= 20 then
    update public.daily_cartoons set status = 'failed', retry_after = null,
      error_message = '만평 생성이 중단됐어요. 이날의 생성 시도 횟수를 모두 사용했어요.'
      where cartoon_date = p_date;
    return;
  end if;

  if v_job.attempts >= 20 or not (
    v_job.status = 'queued'
    or (v_job.status = 'failed' and v_job.retry_after is not null and v_job.retry_after <= now())
    -- Older unavailable rows have no retry deadline; they are eligible only
    -- when the user explicitly requests a fresh search, within the same budget.
    or (v_job.status = 'unavailable' and p_retry_unavailable is true
      and (v_job.retry_after is null or v_job.retry_after <= now()))
    or (v_job.status = 'processing' and coalesce(v_job.claimed_at < now() - interval '10 minutes', false))
  ) then return; end if;

  return query update public.daily_cartoons set status = 'processing',
    stage = case when nullif(btrim(image_prompt), '') is not null then 'drawing' else 'searching' end,
    attempts = attempts + 1, claim_token = gen_random_uuid(), claimed_at = now(),
    retry_after = null, error_message = null, completed_at = null
    where cartoon_date = p_date returning *;
end;
$$;

create or replace function public.request_daily_connection(p_date date,p_refresh boolean,p_request_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_job public.daily_connections; v_input jsonb; v_used integer; v_ids uuid[]; v_id uuid;
begin
  if v_user is null then raise exception '로그인이 필요해요.'; end if;
  if p_date is null or p_date>(now() at time zone 'Asia/Seoul')::date or p_refresh is null or p_request_id is null then
    raise exception '요청 날짜와 내용을 확인해 주세요.';
  end if;
  perform 1 from public.profiles where id=v_user and ai_consent_at is not null and deleting_at is null for no key update;
  if not found then raise exception '프로필에서 AI 전송에 동의해 주세요.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text||p_date::text,0));
  select * into v_job from public.daily_connections where user_id=v_user and entry_date=p_date for update;
  if found then
    if v_job.last_request_id=p_request_id or p_request_id=any(v_job.request_ids) then return v_job.id; end if;
    if v_job.status='queued' or (v_job.status='processing' and v_job.claimed_at>=now()-interval '10 minutes') then return v_job.id; end if;
    if v_job.status in ('ready','no_match') and not p_refresh then return v_job.id; end if;
    if v_job.status='cancelled' and v_job.claimed_at>=now()-interval '10 minutes' then
      raise exception '취소한 하루연결 작업을 정리하고 있어요. 잠시 뒤 다시 시도해 주세요.';
    end if;
    if v_job.attempts>=20 then raise exception '이날 하루연결 생성 시도 20회를 모두 사용했어요.'; end if;
    if v_job.status='failed' and (v_job.retry_after is null or v_job.retry_after>now()) then
      raise exception '하루연결은 실패 후 30초 뒤 다시 시도할 수 있어요.';
    end if;
  end if;
  v_input:=public.current_connection_input(v_user,p_date);
  if jsonb_array_length(v_input->'entry_snapshot')=0 then raise exception '먼저 이날의 조각글을 남겨 주세요.'; end if;
  if v_job.id is null then
    select attempts,request_ids into v_used,v_ids from public.deleted_connection_attempts where user_id=v_user and entry_date=p_date;
    v_used:=coalesce(v_used,0); v_ids:=coalesce(v_ids,'{}');
    if p_request_id=any(v_ids) then raise exception '이미 처리한 요청이에요. 새 요청으로 다시 시도해 주세요.'; end if;
    if v_used>=20 then raise exception '이날 하루연결 생성 시도 20회를 모두 사용했어요.'; end if;
    insert into public.daily_connections(user_id,entry_date,entry_snapshot,artwork_summary,artwork_tags,input_fingerprint,attempts,last_request_id,request_ids)
      values(v_user,p_date,v_input->'entry_snapshot',v_input->>'artwork_summary',
        array(select jsonb_array_elements_text(v_input->'artwork_tags')),v_input->>'input_fingerprint',v_used+1,p_request_id,array_append(v_ids,p_request_id))
      returning id into v_id;
    return v_id;
  end if;
  update public.daily_connections set status='queued',stage='topics',attempts=attempts+1,
    entry_snapshot=v_input->'entry_snapshot',artwork_summary=v_input->>'artwork_summary',
    artwork_tags=array(select jsonb_array_elements_text(v_input->'artwork_tags')),input_fingerprint=v_input->>'input_fingerprint',
    topics='[]',headline=null,summary=null,connection_reason=null,caption=null,sources='[]',image_prompt=null,
    selected_at=null,news_from=now()-interval '7 days',news_to=now(),claim_token=null,claimed_at=null,
    retry_after=null,error_message=null,completed_at=null,last_request_id=p_request_id,request_ids=array_append(request_ids,p_request_id)
    where id=v_job.id;
  -- image_path deliberately survives until the worker has durably saved its replacement.
  return v_job.id;
end; $$;

create or replace function public.claim_daily_connection(p_id uuid default null) returns setof public.daily_connections
language plpgsql security definer set search_path='' as $$
declare r record; v_job public.daily_connections; v_stale boolean;
begin
  for r in select c.id,c.user_id,c.entry_date from public.daily_connections c
    join public.profiles p on p.id=c.user_id
    where (p_id is null or c.id=p_id) and p.ai_consent_at is not null and p.deleting_at is null
      and (c.status='queued' or (c.status='processing' and c.claimed_at<now()-interval '10 minutes'))
    order by c.created_at,c.id
  loop
    -- Match request/edit/delete lock ordering and skip occupied profiles/days instead of deadlocking.
    perform 1 from public.profiles where id=r.user_id and ai_consent_at is not null and deleting_at is null for no key update skip locked;
    if not found then continue; end if;
    if not pg_try_advisory_xact_lock(hashtextextended(r.user_id::text||r.entry_date::text,0)) then continue; end if;
    select * into v_job from public.daily_connections where id=r.id for update skip locked;
    if not found then continue; end if;
    v_stale:=v_job.status='processing' and v_job.claimed_at<now()-interval '10 minutes';
    if v_stale and v_job.attempts>=20 then
      update public.daily_connections set status='failed',claim_token=gen_random_uuid(),claimed_at=null,retry_after=null,
        entry_snapshot='[]',artwork_summary=null,artwork_tags='{}',
        error_message='하루연결 생성이 중단됐어요. 이날의 생성 시도 20회를 모두 사용했어요.' where id=v_job.id;
      continue;
    end if;
    if v_job.status<>'queued' and not v_stale then continue; end if;
    return query update public.daily_connections set status='processing',
      stage=case when nullif(btrim(image_prompt),'') is not null then 'drawing' when jsonb_array_length(topics)>0 then 'searching' else 'topics' end,
      attempts=attempts+case when v_stale then 1 else 0 end,claim_token=gen_random_uuid(),claimed_at=now(),retry_after=null,error_message=null
      where id=v_job.id returning *;
    return;
  end loop;
end; $$;

create or replace function public.reserve_curation() returns void language plpgsql security definer set search_path='' as $$
declare v_user uuid := auth.uid(); v_count integer;
begin
  if not exists(select 1 from public.profiles where id=v_user and ai_consent_at is not null and deleting_at is null) then raise exception '프로필에서 AI 전송에 동의해 주세요.'; end if;
  insert into public.ai_daily_usage(user_id,usage_date,kind,calls) values(v_user,(now() at time zone 'Asia/Seoul')::date,'curation',1)
  on conflict(user_id,usage_date,kind) do update set calls=public.ai_daily_usage.calls+1 where public.ai_daily_usage.calls<40 returning calls into v_count;
  if v_count is null then raise exception '오늘의 큐레이터 사용 한도 40회를 모두 사용했어요.'; end if;
end; $$;

-- Retain every function's prior ACL through CREATE OR REPLACE. No new RPC is exposed.

-- Reopen failures stopped by the previous three-attempt budget, without spending or erasing
-- an attempt. Existing later cooldowns are shortened once; expired deadlines stay expired.
-- Ready/queued/processing/cancelled rows, stored results and claim tokens are untouched.
update public.daily_cartoons
set retry_after = now() + interval '30 seconds',
    error_message = case when status = 'failed'
      then '뉴스 확인 또는 그림 생성이 잠시 지연되고 있어요. 30초 뒤 다시 시도할 수 있어요.'
      else error_message end
where attempts < 20 and status in ('failed', 'unavailable')
  and (retry_after > now() + interval '30 seconds'
    or (status = 'failed' and attempts >= 3 and retry_after is null));

update public.daily_connections
set retry_after = now() + interval '30 seconds',
    error_message = '뉴스 확인이나 그림 생성이 지연되고 있어요. 30초 뒤 다시 시도해 주세요.'
where attempts < 20 and status = 'failed'
  and exists (select 1 from public.profiles p
    where p.id = public.daily_connections.user_id and p.deleting_at is null)
  and (retry_after > now() + interval '30 seconds'
    or (attempts >= 3 and retry_after is null));

notify pgrst, 'reload schema';
commit;
