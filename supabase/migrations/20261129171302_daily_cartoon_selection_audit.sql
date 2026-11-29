begin;

-- Public-news candidate comparisons are retained for offline quality evaluation.
-- This is worker-only metadata, not an extension of the public sources array.
-- Existing editions remain unchanged and their saved image prompts remain resumable.
alter table public.daily_cartoons
  add column selection_audit jsonb,
  add constraint daily_cartoons_selection_audit_check check (
    selection_audit is null or (
      jsonb_typeof(selection_audit) = 'object'
      and octet_length(selection_audit::text) <= 100000
    )
  );

-- The original table already revokes table-wide browser access and grants only
-- named public columns. Do not add this column to the authenticated SELECT list.
revoke all (selection_audit) on public.daily_cartoons from public, anon, authenticated;
comment on column public.daily_cartoons.selection_audit is
  'Private, bounded editorial selection audit. Only service_role may read or write; never include in public API payloads.';

commit;
