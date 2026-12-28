# Deferred Work

Temporary decisions and known gaps. Each entry names what to change, where, and
what unblocks it. Last cleaned: 2026-12-28.

Roadmap reference:
- **Step 4** — Screen implementation (read-only) — done
- **Step 5** — RLS policy design — done
- **Step 6** — Replace mock data with real Supabase queries — reads and writes
  are in; leftovers are listed below
- **Step 7** — Deployment prep

---

## Step 6 leftovers

### Mock data cleanup (6-5)
**Where:** `lib/mock-data/`, and anything still importing it

Find what still uses it:

```bash
grep -rn "mock-data" app components lib scripts --include=*.ts --include=*.tsx | grep -v "^lib/mock-data/"
```

Known candidates: `getUserPosts`, `getPostById`, `getPendingFollowRequests`.
Convert each to a real query, then delete `lib/mock-data/`.

**Check first:** `scripts/generate-seed.ts` was written to match the mock
fixtures. Decide whether the seed script is still needed before deleting.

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

### Keep `db/` in step with the live database
The database is changed through the SQL Editor, so `db/` is only a record.

- Save `triggers.sql` as `db/triggers.sql`, re-dump `db/schema.sql`, diff it,
  and add a line to `db/README.md`: "SQL here records manually applied changes;
  edit the file first, then run it in the SQL Editor."
- Copy `sql-record-goals.sql` into `db/` (`user_settings.timezone` column and
  the `post_goals` policy that only allows your own active goals), then
  regenerate `lib/types/database.ts` after any schema change.
- Goals integrity: confirm the two CHECK constraints (`goals_cadence_consistent`,
  `goals_active_needs_cadence`) are applied. Run the pre-check query first; it
  must return no rows. Until then `parseCadence` is the only gate.

### Not yet verified
- A guest submitting New Record is redirected to login.
- A tag used only on an "Only me" post doesn't appear in other accounts'
  filters.
- `post_goals` rejects linking a post to someone else's goal (run the test in
  a transaction with `set local role authenticated`; see the SQL in the policy
  notes).

---

## Goals and progress

### Streak isn't maintained
**Where:** `goals.streak_count`, `goals.last_recorded_at`

Nothing writes these columns, and nothing reads them. Decide what a streak
means for a weekly-count goal, and what changing a goal's frequency does to it,
before building anything.

### Goal links on a post can't change after posting
**Where:** `app/actions/posts.ts` (links are written once, in `createPost`)

Forgetting to link a goal means that check-in is lost. Scheduled together with
post editing. Until then the link is immutable.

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

### Seeded activity predates the current week
**Not a bug.** Seed posts carry August dates, so against seed data alone every
goal reads tier 1. Post through the app to see real tiers.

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

### A filtered tag can outlive the posts that used it
**Where:** `components/tag-filter.tsx` with `getMyTags()`

The filter list is derived from tags the user has actually used. If every post
carrying a selected tag is deleted, the tag disappears from the chip list while
the `?tags=` parameter still names it — leaving a filter active with no visible
way to see it's on.

**Not reachable yet:** there is no post delete. The "All" chip clears the
parameter, so a user can always get out.

**To handle:** when post deletion is built, drop any selected tag ids that no
longer appear in the user's tag list.

---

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