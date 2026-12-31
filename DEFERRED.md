# Deferred Work

Temporary decisions and known gaps. Each entry names what to change, where, and
what unblocks it. Last cleaned: 2026-12-31.

Roadmap reference:
- **Step 4** — Screen implementation (read-only) — done
- **Step 5** — RLS policy design — done
- **Step 6** — Replace mock data with real Supabase queries — done; `lib/mock-data/`
  and the seed script were removed (2026-12-30, see git history)
- **Step 7** — Deployment prep

---

## Open items

### Notifications don't link anywhere
**Where:** `components/notification-item.tsx`

Each row is a static list item. Candle and comment notifications should open
the post; follow notifications should open the actor's profile.

**Why deferred:** post links need a `/post/[id]` route that doesn't exist.
Splitting the two kinds would leave half the rows clickable and half not —
more confusing than none.

**To change:** add `/post/[id]`, then make the whole row a link.

### Comments are fetched for every post upfront
**Where:** `lib/data/interactions.ts` — `getComments()`, called from the
My Journey page for each post

Comment sections are collapsed by default, but every post's comments are
fetched when the page renders: one round trip per post on every page load, for
data most visitors never expand.

**To change:** move the fetch to expand time. PostCard loads its own comments
on first open (loading state inside the section, client-side call). Keep
`comment_count` on `PostWithMeta` so the button label stays correct without
fetching.

### Database rebuild is untested
`db/schema.sql` is a `supabase db dump` snapshot (2026-12-31); `functions.sql`,
`policies.sql` and `triggers.sql` are the hand-edited sources. Nobody has tried
rebuilding an empty project from them, so the run order is unconfirmed. Do this
before David sets up his own project or a staging environment. After any
schema change: edit the file, run it in the SQL Editor, re-dump `schema.sql`,
and regenerate `lib/types/database.ts`.

### Post edit and delete
- No "edited" marker; `updatePost` rewrites `content` and nothing records
  that it changed.
- A failed edit can leave a new, unused tag behind (tags are created before
  the database function runs). Same cleanup as "Ghost tag cleanup" below.

### Not yet verified
- A tag used only on an "Only me" post doesn't appear in other accounts'
  filters (and does once the post becomes public).
- `post_goals` rejects linking a post to someone else's goal (test in a
  transaction with `set local role authenticated`).

---

## Goals and progress

### Streak isn't maintained
**Where:** `goals.streak_count`, `goals.last_recorded_at`

Nothing writes these columns, and nothing reads them. Decide what a streak
means for a weekly-count goal, and what changing a goal's frequency does to it,
before building anything.

### Goal links are fixed after posting
**Where:** `app/actions/posts.ts` — `updatePost` changes text, tags and
"Only me", not goal links

Decided 2026-12-28: a post's goal links can't change after it is created, so
forgetting to link a goal means that check-in is lost. Deleting a post removes
its check-in. "Only me" doesn't affect goal progress either way.

### Changing frequency re-scores the current week
**Where:** `updateGoal` / `lib/data/goals.ts`

Progress is computed live from this week's linked posts, so a new frequency
applies to the current week immediately (the edit modal says so). Past weeks
aren't stored, so nothing historical breaks.

### Daily goals always divide by 7
**Where:** `completionRatio()` in `lib/data/goals.ts`

A goal started on Thursday can reach at most 4/7 in its first week. Confirmed
band logic is untouched; revisit only if it feels unfair in use.

### Delete is permanent
**Where:** goal edit modal → "Delete goal"

Deleting removes the goal and its `post_goals` links (posts stay). `goals.status`
already allows `archived`, which would keep the record while hiding the goal.

### `getActiveGoals` is called repeatedly
**Where:** Profile render (page, `getBonfireBrightness`, `getGoalTiers`), plus
My Journey and `createPost`

Each call is a separate query. Fine for now; pass the list down or cache per
request if it shows up.

### Time zone has no UI
**Where:** `user_settings.timezone`, `components/timezone-sync.tsx`

The zone is copied from the browser once per account and browser. There is no
way to see or change it in Settings, and it defaults to UTC until the first
sync. Progress is owner-only, so other viewers never see a value computed in a
different zone.

### No screen lists another user's posts
`getUserPosts` and `getPostById` had no callers and were removed with the mock
data (2026-12-30). Other people's posts appear only in the Others feed. If a
profile or `/post/[id]` page needs them, write real queries (they need the
viewer's id for `viewer_has_lit`).

---

## Blocked on Design

### Bonfire is a wireframe bar
**Where:** Profile screen

Four stacked segments (high / mid / low / off) rather than the intended
burning-fire visual. `getBrightnessTier()` returns 1–4 and maps to the right
segment, which is what needed proving.

**To change:** swap the component internals only. The `BrightnessTier` (1–4)
contract stays. Goal cards draw `tier - 1` flames; tier 1 shows none.

### Avatar images
**Where:** `components/avatar.tsx`

Avatars render initials over a deterministic color. `users.avatar_url` exists
but is unused, and the Edit profile row says "Name, bio, profile picture" while
the picture can't be changed.

**Why deferred:** needs Supabase Storage, an upload UI, resizing and CDN
handling.

**To change:** render `avatar_url` when present, keep initials as the fallback.

### `display_name` is stored but shown nowhere
Profile shows `username` only. Decided direction: show `display_name` in the
Profile header with `username` smaller beneath. `username` stays the immutable
handle; `display_name` is the only place for non-Latin names.

### Figma still carries retired designs
- Active goals split into "진행 중 (기록 있음)" and "아직 시작 안 함". The
  confirmed spec has one grid (the code already follows it).
- Three-tier post privacy (`Public` / `Followers` / `Private`). The spec uses
  account-level `profile_visibility` plus a per-post `is_hidden` override; no
  per-post visibility selector is needed.

Ask David to update the Figma so the two don't drift further.

---

## UI Refactor (one design pass)

- **Modal accessibility** — `GoalAddModal` and `ProfileEditModal` have no focus
  trap, no scroll lock, and don't restore focus on close; focus is lost when
  moving to step 2. Weekly-count buttons are 36px against a 44px target, and
  small text uses `text-muted-foreground` instead of the higher-contrast
  `#635a52` (hard-coded in `goal-card.tsx`; make it a token). Consider one real
  Dialog primitive for all modals (check `components/ui/dialog.tsx`; Base UI's
  part names differ from the Radix-style API in the Figma code).
- **FollowButton** — unfollow fires immediately with no confirmation or hover
  preview ("Following" doesn't read as "Unfollow").
- **Goal vs tag chips** — selected goals are filled, selected tags are
  outlined. Confirm the rule in the design pass.
- **Login / Sign up UI** — both pages are unstyled forms.

---

## Blocked on Step 7 (deployment prep)

### Email verification is off
Supabase `confirm email` is disabled for MVP convenience.
**Must be enabled before any public deployment.** Without it, anyone can
register with an address they don't control.

**Also required:** the built-in SMTP has a very low hourly send limit and is
not usable in production. A custom SMTP provider must be configured at the
same time verification is turned on, or sign-ups will silently fail once the
limit is hit.

### Google OAuth
Deferred until email/password auth is stable.

### Default `app/page.tsx`
Still the create-next-app starter. Guests get redirected to `/others`, so this
is only visible when signed in. Should redirect to `/my-journey` or be deleted.

---

## Guest experience

### Sign-in prompt on the login page
Guests can see all sidebar links; non-`/others` links redirect to login.
`requireAuth()` already carries `?next=` with the original path.

**To do:** show a message on the login page when `next` is present, explaining
why they were redirected — framed around starting their own journey rather
than "make an account".

---

## Known gaps

## Post MVP

### Tags
- Ghost tag cleanup: periodic delete of tags with no `post_tags` rows (rare
  now: tags are created together with their post; only failure paths leave
  orphans)
- Tag merge (admin) and a blocklist for tag names
- `getAllTags` / `searchTags` rely on PostgREST's default 1000-row cap;
  paginate or move to an RPC if the tag list grows

### Account
- Change password is disabled in Settings (the three fields and the button).
  It goes through Supabase Auth.
- Delete account (shown disabled in Settings).