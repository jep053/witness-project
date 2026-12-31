-- Helper functions used by the RLS policies in policies.sql.
--
-- Run this BEFORE policies.sql. Both functions are security definer so they
-- can read `users` and `follows` from inside a policy that guards those same
-- tables — without it, evaluating a policy would call a function that reads a
-- table that evaluates a policy, and so on. `set search_path = public` is the
-- required companion: it stops a caller from redirecting these elevated
-- functions at a different schema.
--
-- Keep these in sync with getProfileAccess() and getFollowingIds() in
-- lib/data/. They encode the same rule and are the reason those two exist in
-- one place each rather than being repeated per query.

-- Whether `follower` has an accepted follow of `followee`.
--
-- Pending is deliberately excluded: `followers_only` means nothing if
-- requesting access grants it.
create or replace function public.is_accepted_follower(
  follower uuid,
  followee uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.follows f
    where f.follower_id = follower
      and f.followee_id = followee
      and f.status = 'accepted'
  );
$$;

-- Whether `viewer` may see `target`'s content.
--
--   viewer = target      -> always, whatever the setting
--   public               -> everyone, including signed-out visitors
--   followers_only       -> accepted followers only
--   private              -> nobody but the owner
--
-- `private` is checked before any follow lookup because it outranks the
-- follow relationship entirely: a private account stays closed to its own
-- accepted followers.
create or replace function public.can_view_profile(
  viewer uuid,
  target uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when viewer is not null and viewer = target then true
    else (
      select case u.profile_visibility
        when 'public' then true
        when 'private' then false
        when 'followers_only' then
          viewer is not null
          and public.is_accepted_follower(viewer, target)
        else false
      end
      from public.users u
      where u.id = target
    )
  end;
$$;

-- Helper functions used by the RLS policies in policies.sql.
--
-- Run this BEFORE policies.sql. Both functions are security definer so they
-- can read `users` and `follows` from inside a policy that guards those same
-- tables — without it, evaluating a policy would call a function that reads a
-- table that evaluates a policy, and so on. `set search_path = public` is the
-- required companion: it stops a caller from redirecting these elevated
-- functions at a different schema.
--
-- Keep these in sync with getProfileAccess() and getFollowingIds() in
-- lib/data/. They encode the same rule and are the reason those two exist in
-- one place each rather than being repeated per query.

-- Whether `follower` has an accepted follow of `followee`.
--
-- Pending is deliberately excluded: `followers_only` means nothing if
-- requesting access grants it.
create or replace function public.is_accepted_follower(
  follower uuid,
  followee uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.follows f
    where f.follower_id = follower
      and f.followee_id = followee
      and f.status = 'accepted'
  );
$$;

-- Whether `viewer` may see `target`'s content.
--
--   viewer = target      -> always, whatever the setting
--   public               -> everyone, including signed-out visitors
--   followers_only       -> accepted followers only
--   private              -> nobody but the owner
--
-- `private` is checked before any follow lookup because it outranks the
-- follow relationship entirely: a private account stays closed to its own
-- accepted followers.
create or replace function public.can_view_profile(
  viewer uuid,
  target uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when viewer is not null and viewer = target then true
    else (
      select case u.profile_visibility
        when 'public' then true
        when 'private' then false
        when 'followers_only' then
          viewer is not null
          and public.is_accepted_follower(viewer, target)
        else false
      end
      from public.users u
      where u.id = target
    )
  end;
$$;

-- ---------------------------------------------------------------------------
-- RPC functions
-- ---------------------------------------------------------------------------

-- STEP 2: edit text, tags and "Only me" in ONE transaction.
-- (v2: adds p_is_hidden. If you ran the 3-argument version before, the drop
-- below removes it so only one update_post exists.)
-- SECURITY INVOKER: RLS still applies, and we also pin the owner explicitly.
-- Tags are deleted before new ones are inserted so a per-post tag-count guard
-- never sees the old and new sets at the same time.
drop function if exists public.update_post(uuid, text, uuid[]);

create or replace function public.update_post(
  p_post_id uuid,
  p_content text,
  p_tag_ids uuid[],
  p_is_hidden boolean
) returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if btrim(coalesce(p_content, '')) = '' then
    raise exception 'content is empty' using errcode = '22023';
  end if;
  if p_is_hidden is null then
    raise exception 'is_hidden is required' using errcode = '22023';
  end if;

  update public.posts
     set content = btrim(p_content),
         is_hidden = p_is_hidden
   where id = p_post_id
     and user_id = auth.uid();

  if not found then
    raise exception 'post not found' using errcode = 'P0002';
  end if;

  delete from public.post_tags
   where post_id = p_post_id
     and tag_id <> all (coalesce(p_tag_ids, '{}'));

  insert into public.post_tags (post_id, tag_id)
  select p_post_id, t.tag_id
  from (select distinct unnest(coalesce(p_tag_ids, '{}')) as tag_id) t
  where not exists (
    select 1 from public.post_tags pt
    where pt.post_id = p_post_id and pt.tag_id = t.tag_id
  );
end;
$$;

revoke all on function public.update_post(uuid, text, uuid[], boolean) from public, anon;
grant execute on function public.update_post(uuid, text, uuid[], boolean) to authenticated;