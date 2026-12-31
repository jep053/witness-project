-- db/triggers.sql
--
-- Everything applied through the Supabase SQL Editor after the initial
-- schema: signup trigger, notification triggers, and two integrity
-- guards. Idempotent — safe to re-run on an existing database.
--
-- NOTE: `supabase db dump --schema public` does not capture the trigger on
-- auth.users, so section 1 lives ONLY in this file. The public-schema
-- triggers below also show up in db/schema.sql after a re-dump; this file
-- stays as the readable "why" for each of them.

-- ── 1. Signup: create profile rows atomically ──────────────────────────
-- Runs after a new row lands in auth.users. SECURITY DEFINER bypasses RLS,
-- so users/user_settings need no INSERT policy. If it raises (e.g. the
-- username is taken), the auth.users INSERT rolls back too — no
-- "auth account without a profile" state is possible.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.users (id, username)
  values (new.id, new.raw_user_meta_data ->> 'username');

  insert into public.user_settings (user_id)
  values (new.id);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- ── 2. Integrity guards ─────────────────────────────────────────────────
-- Mirrors the app-level NotificationType union.
alter table public.notifications
  drop constraint if exists notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check
  check (type = any (array['candle', 'comment', 'follow_request', 'follow_accepted']));

-- Tag names are case-insensitive unique (the app lowercases; this is the
-- backstop for concurrent requests and anything bypassing the app).
create unique index if not exists tags_name_lower_key
  on public.tags (lower(name));

-- Active goals must have a cadence, and cadence_type must match
-- cadence_config->>'type' (or both be null for planned goals).
alter table public.goals
  drop constraint if exists goals_cadence_consistent;
alter table public.goals
  add constraint goals_cadence_consistent check (
    (cadence_type is null and cadence_config is null)
    or (cadence_type is not null and coalesce(cadence_config ->> 'type' = cadence_type, false))
  );

alter table public.goals
  drop constraint if exists goals_active_needs_cadence;
alter table public.goals
  add constraint goals_active_needs_cadence check (
    status <> 'active' or cadence_type is not null
  );

-- ── 3. Notifications ────────────────────────────────────────────────────
-- notifications has no INSERT policy; these SECURITY DEFINER triggers are
-- the only way rows get created. Shared rules: no notification for acting
-- on your own content, and the receiver's notify_* setting is respected.

-- Candle lit → notify the post author (deduplicated per sender+post so
-- toggling a candle off/on doesn't spam).
create or replace function public.handle_new_candle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  post_owner uuid;
  wants_notif boolean;
begin
  select user_id into post_owner from public.posts where id = new.post_id;

  if post_owner is null or post_owner = new.user_id then
    return new;
  end if;

  select notify_candle into wants_notif
  from public.user_settings
  where user_id = post_owner;

  if coalesce(wants_notif, true) is false then
    return new;
  end if;

  if exists (
    select 1 from public.notifications
    where sender_id = new.user_id
      and receiver_id = post_owner
      and post_id = new.post_id
      and type = 'candle'
  ) then
    return new;
  end if;

  insert into public.notifications (sender_id, receiver_id, type, post_id)
  values (new.user_id, post_owner, 'candle', new.post_id);

  return new;
end;
$$;

drop trigger if exists on_candle_light_created on public.candle_lights;
create trigger on_candle_light_created
  after insert on public.candle_lights
  for each row
  execute function public.handle_new_candle();

-- Comment posted → notify the post author (no dedup: each comment is
-- distinct content).
create or replace function public.handle_new_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  post_owner uuid;
  wants_notif boolean;
begin
  select user_id into post_owner from public.posts where id = new.post_id;

  if post_owner is null or post_owner = new.user_id then
    return new;
  end if;

  select notify_comment into wants_notif
  from public.user_settings
  where user_id = post_owner;

  if coalesce(wants_notif, true) is false then
    return new;
  end if;

  insert into public.notifications (sender_id, receiver_id, type, post_id)
  values (new.user_id, post_owner, 'comment', new.post_id);

  return new;
end;
$$;

drop trigger if exists on_comment_created on public.comments;
create trigger on_comment_created
  after insert on public.comments
  for each row
  execute function public.handle_new_comment();

-- Follow requested (row inserted as 'pending') → notify the followee.
create or replace function public.handle_new_follow_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  wants_notif boolean;
begin
  if new.status <> 'pending' then
    return new;
  end if;

  select notify_follow_request into wants_notif
  from public.user_settings
  where user_id = new.followee_id;

  if coalesce(wants_notif, true) is false then
    return new;
  end if;

  insert into public.notifications (sender_id, receiver_id, type, post_id)
  values (new.follower_id, new.followee_id, 'follow_request', null);

  return new;
end;
$$;

drop trigger if exists on_follow_request_created on public.follows;
create trigger on_follow_request_created
  after insert on public.follows
  for each row
  execute function public.handle_new_follow_request();

-- Follow accepted (pending → accepted) → notify the original requester.
-- Declining deletes the row instead, so it never reaches this trigger.
create or replace function public.handle_follow_accepted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  wants_notif boolean;
begin
  if old.status = 'pending' and new.status = 'accepted' then
    select notify_follow_accepted into wants_notif
    from public.user_settings
    where user_id = new.follower_id;

    if coalesce(wants_notif, true) is false then
      return new;
    end if;

    insert into public.notifications (sender_id, receiver_id, type, post_id)
    values (new.followee_id, new.follower_id, 'follow_accepted', null);
  end if;

  return new;
end;
$$;

drop trigger if exists on_follow_accepted on public.follows;
create trigger on_follow_accepted
  after update on public.follows
  for each row
  execute function public.handle_follow_accepted();