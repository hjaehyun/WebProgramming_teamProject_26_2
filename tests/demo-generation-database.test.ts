import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { GENERATION_MAX_ATTEMPTS, NEWS_RETRY_MS, CURATION_DAILY_LIMIT } from "../src/lib/generation-limits";

// Real SQL/roles, but cron and HTTP are inert local substitutes. PGlite serializes its single
// connection: these checks cover transitions/idempotency, not independent-session contention.
const migration = "20261129235524_relaxed_demo_generation_limits.sql";
const alice = "00000000-0000-4000-8000-000000000001";
const bob = "00000000-0000-4000-8000-000000000002";
const id = (n: number) => `00000000-0000-4000-8000-${String(100 + n).padStart(12, "0")}`;
type Job = { id: string; status: string; attempts: number; request_ids: string[]; claim_token: string | null; retry_after: Date | null };
let db: PGlite, today: string, past: string, sqlMigration: string;
const owner = () => db.exec("reset role");
const worker = () => db.exec("reset role; set role service_role");
async function user(who = alice) {
  await owner(); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [who]); await db.exec("set role authenticated");
}
const save = (n = 1) => db.query("select public.save_team_entry($1,'코딩하며 산책한 하루',$2::date)", [id(n), past]);
const requestArt = async (n = 10, redraw = false) => (await db.query<{ id: string }>("select public.request_team_artwork($1::date,$2,$3) as id", [past, redraw, id(n)])).rows[0].id;
const requestConnection = async (n = 10, refresh = false) => (await db.query<{ id: string }>("select public.request_daily_connection($1::date,$2,$3) as id", [past, refresh, id(n)])).rows[0].id;
async function artClaim(art: string) { await worker(); const rows = (await db.query<Job>("select * from public.claim_artwork($1)", [art])).rows; await user(); return rows; }
async function artReady(art: string) { await worker(); await db.query("update public.daily_artworks set status='ready' where id=$1", [art]); await user(); }
async function connectionReady(job: string) { await worker(); await db.query("update public.daily_connections set status='ready' where id=$1", [job]); await user(); }
async function rows<T = Job>(table: string) { await owner(); const result = (await db.query<T>(`select * from ${table}`)).rows; await user(); return result; }
const cartoonClaim = (retry = false) => db.query<Job>("select * from public.claim_daily_cartoon($1::date,$2)", [past, retry]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage; create schema extensions;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema public,auth,storage to anon,authenticated,service_role;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security;
    grant select on storage.objects to anon,authenticated;
    create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
    create schema cron; create schema net; create schema vault;
    create table cron.job(jobid bigserial primary key,jobname text,username text,schedule text,command text);
    create table cron.job_run_details(jobid bigint,end_time timestamptz);
    create function cron.schedule(text,text,text) returns bigint language sql as $$insert into cron.job(jobname,username,schedule,command) values($1,current_user,$2,$3) returning jobid$$;
    create table net.http_request_queue(id bigserial primary key,url text,body jsonb,headers jsonb);
    create table net._http_response(id bigint,status_code integer,timed_out boolean,error_msg text,content text);
    create function net.http_post(url text,body jsonb,params jsonb,headers jsonb,timeout_milliseconds integer) returns bigint language sql as $$insert into net.http_request_queue(url,body,headers) values($1,$2,$4) returning id$$;
    create table vault.secrets(name text);
    create table vault.decrypted_secrets(name text,decrypted_secret text);
  `);
  for (const name of (await readdir("supabase/migrations")).filter(name => name.endsWith(".sql") && name < migration).sort()) {
    // Provisioning/bootstrap is outside this policy change; no hosted secret is needed locally.
    if (name.includes("seal_worker_bootstrap")) continue;
    const sql = (await readFile(`supabase/migrations/${name}`, "utf8"))
      .replace(/^create extension if not exists pg_(?:cron|net)[^;]*;\r?\n/gm, "");
    await db.exec(sql);
  }
  sqlMigration = await readFile(`supabase/migrations/${migration}`, "utf8");
  await db.exec(sqlMigration);
  ({ today, past } = (await db.query<{ today: string; past: string }>("select d::text today,(d-1)::text past from (select (now() at time zone 'Asia/Seoul')::date d) s")).rows[0]);
}, 30000);

beforeEach(async () => {
  await owner();
  await db.exec(`truncate auth.users cascade; truncate public.daily_cartoons;
    truncate net.http_request_queue,net._http_response,vault.secrets,vault.decrypted_secrets,harujogak_private.worker_dispatches;
    update harujogak_private.worker_control set enabled=false,last_tick=null,last_request_id=null,last_dispatched_at=null,last_outcome='disabled',last_maintenance=null;`);
  await db.query("insert into auth.users values($1),($2)", [alice,bob]);
  await db.exec("update public.profiles set ai_consent_at=now(),onboarded=true");
  await user();
});
afterAll(async () => { await db?.close(); });

describe("relaxed demonstration generation policy in PostgreSQL", () => {
  test("artwork requests and claims cross the old cap, allow exactly 20, and remain idempotent", async () => {
    expect(GENERATION_MAX_ATTEMPTS).toBe(20);
    await save(); const art = await requestArt();
    for (let attempt = 1; attempt <= GENERATION_MAX_ATTEMPTS; attempt++) {
      if (attempt > 1) await requestArt(10 + attempt, true);
      expect((await artClaim(art))[0].attempts).toBe(attempt);
      expect(await requestArt(500 + attempt, true)).toBe(art);
      expect(await artClaim(art)).toEqual([]);
      await artReady(art);
      // The last completed request can be replayed without a new paid generation.
      expect(await requestArt(attempt === 1 ? 10 : 10 + attempt, true)).toBe(art);
      expect((await rows("public.daily_artworks"))[0].attempts).toBe(attempt);
    }
    await expect(requestArt(1000, true)).rejects.toThrow(/20회/);
    expect(await requestArt(1001)).toBe(art); // Finished reads are still cached.
  });

  test("the legacy artwork retry RPC can queue a fourth attempt but cannot bypass 20", async () => {
    await save(); const art = await requestArt();
    await worker(); await db.query("update public.daily_artworks set status='failed',attempts=3 where id=$1", [art]);
    await user(); await db.query("select public.retry_artwork($1)", [art]);
    expect((await artClaim(art))[0].attempts).toBe(4);
    await worker(); await db.query("update public.daily_artworks set status='failed',attempts=20 where id=$1", [art]);
    await user(); await expect(db.query("select public.retry_artwork($1)", [art])).rejects.toThrow(/20회/);
  });

  test("deleting and restoring an artwork preserves more than three attempts", async () => {
    await save(); const art = await requestArt();
    await worker(); await db.query("update public.daily_artworks set status='ready',attempts=4 where id=$1", [art]);
    await user(); await db.query("select public.remove_team_entry($1)", [id(1)]);
    expect((await rows("public.deleted_artwork_attempts"))[0].attempts).toBe(4);
    await db.query("select public.restore_trash_item($1)", [art]);
    expect((await rows("public.daily_artworks"))[0].attempts).toBe(4);
    await requestArt(20, true); expect((await artClaim(art))[0].attempts).toBe(5);
  });

  test("rewriting a deleted exhausted day cannot reset its artwork budget", async () => {
    await save(); const art = await requestArt();
    await worker(); await db.query("update public.daily_artworks set status='ready',attempts=20 where id=$1", [art]);
    await user(); await db.query("select public.remove_team_entry($1)", [id(1)]);
    await save(2); const replacement = await requestArt(30);
    expect((await rows("public.daily_artworks"))[0]).toMatchObject({ id: replacement, status: "failed", attempts: 20 });
    expect(await artClaim(replacement)).toEqual([]);
  });

  test("connections retain all 20 request IDs, including through deletion and recreation", async () => {
    await save(); let job = await requestConnection();
    for (let attempt = 1; attempt <= GENERATION_MAX_ATTEMPTS; attempt++) {
      if (attempt > 1) job = await requestConnection(10 + attempt, true);
      const value = (await rows("public.daily_connections"))[0];
      expect(value.attempts).toBe(attempt); expect(value.request_ids).toHaveLength(attempt);
      await connectionReady(job);
      if (attempt === 4) {
        await db.query("select public.remove_team_entry($1)", [id(1)]);
        const deleted = (await rows("public.deleted_connection_attempts"))[0];
        expect(deleted.attempts).toBe(4); expect(deleted.request_ids).toHaveLength(4);
        await save(2);
      }
    }
    // Old IDs remain idempotent after later completions and after an earlier deletion.
    expect(await requestConnection(10, true)).toBe(job);
    expect((await rows("public.daily_connections"))[0].attempts).toBe(20);
    await expect(requestConnection(1000, true)).rejects.toThrow(/20회/);
    await db.query("select public.remove_team_entry($1)", [id(2)]);
    const deleted = (await rows("public.deleted_connection_attempts"))[0];
    expect(deleted.attempts).toBe(20); expect(deleted.request_ids).toHaveLength(20);
    await save(3); await expect(requestConnection(1001)).rejects.toThrow(/20회/);
  });

  test("connection claims keep the ten-minute lease and stop stale recovery after 20", async () => {
    await save(); const job = await requestConnection();
    await worker(); await db.query("select * from public.claim_daily_connection($1)", [job]);
    expect((await db.query("select * from public.claim_daily_connection($1)", [job])).rows).toEqual([]);
    await db.query("update public.daily_connections set attempts=3,claimed_at=now()-interval '11 minutes' where id=$1", [job]);
    expect((await db.query<Job>("select * from public.claim_daily_connection($1)", [job])).rows[0].attempts).toBe(4);
    await db.query("update public.daily_connections set attempts=19,claimed_at=now()-interval '11 minutes' where id=$1", [job]);
    expect((await db.query<Job>("select * from public.claim_daily_connection($1)", [job])).rows[0].attempts).toBe(20);
    await db.query("update public.daily_connections set claimed_at=now()-interval '11 minutes' where id=$1", [job]);
    expect((await db.query("select * from public.claim_daily_connection($1)", [job])).rows).toEqual([]);
    expect((await rows("public.daily_connections"))[0]).toMatchObject({ status: "failed", attempts: 20 });
  });

  test("cartoons share 20 attempts per news date and unavailable rows still require explicit retry", async () => {
    await worker(); await db.query("select * from public.enqueue_daily_cartoon($1::date)", [past]);
    for (let attempt = 1; attempt <= GENERATION_MAX_ATTEMPTS; attempt++) {
      if (attempt > 1) await db.exec("update public.daily_cartoons set status='unavailable',retry_after=now()-interval '1 second'");
      if (attempt > 1) expect((await cartoonClaim()).rows).toEqual([]);
      expect((await cartoonClaim(true)).rows[0].attempts).toBe(attempt);
      expect((await cartoonClaim(true)).rows).toEqual([]);
    }
    await db.exec("update public.daily_cartoons set status='failed',retry_after=now()-interval '1 second'");
    expect((await cartoonClaim(true)).rows).toEqual([]);
    expect((await db.query<Job>("select * from public.daily_cartoons")).rows[0].attempts).toBe(20);
  });

  test("the automatic artwork dispatcher accepts a fourth attempt without duplicating HTTP work", async () => {
    await save(); const art = await requestArt(); await owner();
    await db.query("update public.daily_artworks set status='processing',attempts=3,claimed_at=now()-interval '11 minutes',claim_token=gen_random_uuid() where id=$1", [art]);
    await db.exec(`update harujogak_private.worker_control set enabled=true;
      insert into vault.secrets values('harujogak_worker_cron_secret');
      insert into vault.decrypted_secrets values('harujogak_worker_cron_secret','local-test-placeholder-with-no-network-access');`);
    expect((await db.query<{ outcome: string }>("select harujogak_private.worker_tick() as outcome")).rows[0].outcome).toBe("queued_http");
    expect((await db.query<{ outcome: string }>("select harujogak_private.worker_tick() as outcome")).rows[0].outcome).toBe("pending_http");
    expect((await db.query("select id from net.http_request_queue")).rows).toHaveLength(1);
    expect((await artClaim(art))[0].attempts).toBe(4);
  });

  test("curation crosses 8 calls, stops at 40, and remains scoped to user and KST day", async () => {
    expect(CURATION_DAILY_LIMIT).toBe(40);
    for (let i = 1; i <= CURATION_DAILY_LIMIT; i++) await db.exec("select public.reserve_curation()");
    await expect(db.exec("select public.reserve_curation()")).rejects.toThrow(/40회/);
    expect((await db.query<{ calls: number; usage_day: string }>("select calls,usage_date::text as usage_day from public.ai_daily_usage")).rows).toEqual([{ calls: 40, usage_day: today }]);
    await user(bob); await db.exec("select public.reserve_curation()");
    expect((await db.query<{ calls: number }>("select calls from public.ai_daily_usage")).rows).toEqual([{ calls: 1 }]);
  });

  test("news retry RPCs respect a 30-second deadline without shortening the active lease", async () => {
    expect(NEWS_RETRY_MS).toBe(30_000);
    await save(); const job = await requestConnection(); await worker();
    await db.query("update public.daily_connections set status='failed',attempts=3,retry_after=now()+interval '30 seconds' where id=$1", [job]);
    await user(); await expect(requestConnection(11)).rejects.toThrow(/30초/);
    await worker(); await db.query("update public.daily_connections set retry_after=now()-interval '1 second' where id=$1", [job]);
    await user(); await requestConnection(11); expect((await rows("public.daily_connections"))[0].attempts).toBe(4);
    await worker(); await db.query("insert into public.daily_cartoons(cartoon_date,status,attempts,retry_after) values($1,'failed',3,now()+interval '30 seconds')", [past]);
    expect((await cartoonClaim(true)).rows).toEqual([]);
    await db.exec("update public.daily_cartoons set retry_after=now()-interval '1 second'");
    expect((await cartoonClaim(true)).rows[0].attempts).toBe(4);
  });

  test("migration reopens old exhausted failures and shortens cooldowns without changing active or ready data", async () => {
    await owner();
    const states = ["failed", "failed", "failed", "unavailable", "ready", "processing", "queued"];
    for (const [index, state] of states.entries()) {
      await db.query("insert into public.daily_cartoons(cartoon_date,status,attempts,retry_after,headline,claim_token,claimed_at) values($1::date-$2::int,$3,$4,case when $2=0 or $2=2 then null else now()+interval '15 minutes' end,'preserve headline',gen_random_uuid(),now())", [past,index,state,index === 2 ? 1 : 3]);
    }
    for (const [index, state] of ["failed", "failed", "failed", "ready", "processing", "queued", "cancelled"].entries()) {
      await db.query("insert into public.daily_connections(user_id,entry_date,status,attempts,retry_after,last_request_id,request_ids,claim_token,claimed_at,headline) values($1,$2::date-$3::int,$4,$5,case when $3=0 or $3=2 then null else now()+interval '5 minutes' end,$6,array[$6::uuid],gen_random_uuid(),now(),'preserve headline')", [alice,past,index,state,index === 2 ? 1 : 3,id(index+400)]);
    }
    const before = await db.query<{ kind: string; value: Record<string, unknown> }>("select 'cartoon' kind,to_jsonb(c) value from public.daily_cartoons c union all select 'connection',to_jsonb(c) from public.daily_connections c");
    await db.exec(sqlMigration);
    const after = await db.query<{ kind: string; value: Record<string, unknown>; seconds: number }>("select 'cartoon' kind,to_jsonb(c) value,extract(epoch from retry_after-now()) seconds from public.daily_cartoons c union all select 'connection',to_jsonb(c),extract(epoch from retry_after-now()) from public.daily_connections c");
    for (const previous of before.rows) {
      const original = previous.value;
      const current = after.rows.find(row => row.kind === previous.kind && (row.kind === "cartoon"
        ? row.value.cartoon_date === original.cartoon_date : row.value.id === original.id))!;
      const changed = current.value;
      const eligible = (original.status === "failed" || original.status === "unavailable") && !(original.attempts === 1 && original.retry_after === null);
      if (!eligible) { expect(changed).toEqual(original); continue; }
      expect(Number(current.seconds)).toBeGreaterThan(25); expect(Number(current.seconds)).toBeLessThanOrEqual(30);
      const oldRest = { ...original }, newRest = { ...changed };
      delete oldRest.retry_after; delete oldRest.error_message;
      delete newRest.retry_after; delete newRest.error_message;
      expect(newRest).toEqual(oldRest);
    }
  });

  test("migration skips an account being deleted instead of aborting on its owner trigger", async () => {
    await owner();
    await db.query("insert into public.daily_connections(user_id,entry_date,status,attempts,last_request_id) values($1,$2,'failed',3,$3)", [bob,past,id(500)]);
    await db.query("update public.profiles set deleting_at=now() where id=$1", [bob]);
    const before = (await db.query("select to_jsonb(c) as value from public.daily_connections c")).rows;
    await db.exec(sqlMigration);
    expect((await db.query("select to_jsonb(c) as value from public.daily_connections c")).rows).toEqual(before);
  });

  test("larger allowances do not expose privileged calls or another user's generation data", async () => {
    await save(); const art = await requestArt(); const job = await requestConnection();
    await user(bob);
    expect((await db.query("select id from public.daily_artworks where id=$1", [art])).rows).toEqual([]);
    expect((await db.query("select id from public.daily_connections where id=$1", [job])).rows).toEqual([]);
    await expect(db.query("select * from public.claim_artwork($1)", [art])).rejects.toThrow(/permission denied/);
    await expect(db.query("select * from public.claim_daily_connection($1)", [job])).rejects.toThrow(/permission denied/);
    await expect(cartoonClaim(true)).rejects.toThrow(/permission denied/);
    await expect(db.exec("select harujogak_private.worker_tick()")).rejects.toThrow(/permission denied/);
    await owner(); await db.exec("set role anon");
    await expect(db.exec("select public.reserve_curation()")).rejects.toThrow(/permission denied/);
  });
});
