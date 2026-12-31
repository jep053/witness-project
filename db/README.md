# Database

SQL for the Supabase database. The database itself is changed by hand in the
SQL Editor, so these files are the record of what was applied.

**Workflow:** edit the file first, then run it in the SQL Editor, then
re-dump `schema.sql` and review `git diff db/schema.sql`. Regenerate
`lib/types/database.ts` after any schema change.

| File | What it holds |
|---|---|
| `schema.sql` | Snapshot from `npx supabase db dump` (public schema). Generated, not edited by hand. |
| `functions.sql` | Helper functions, including `can_view_profile()` (used by the policies) and `update_post()` (edit a post's text, tags and "Only me" in one transaction) |
| `policies.sql` | RLS policies |
| `triggers.sql` | Triggers and integrity guards (CHECK constraints on goals, etc.) |
| `verify.sql` | Checks that the visibility policies behave as intended |

The hand-written files are the readable source for the rules. `schema.sql`
should match them; if a diff shows otherwise, the live database was changed
without updating the files.

Rebuilding an empty project from these files has not been tried yet (see
`DEFERRED.md`). The accounts in `auth.users` must exist first, because
`public.users.id` is a foreign key to it.

## Seed data

There is none in the repository. The original fixtures (five accounts that
cover every visibility branch: public, followers-only followed and not
followed, private, and a pending request next to an accepted one) were loaded
once and are still in the hosted database. The generator script and the mock
data were removed on 2026-12-30; they are in git history.

## Changing the visibility rules

The rule lives in `can_view_profile()` and is mirrored by `getProfileAccess()`
in `lib/data/users.ts`. Both must change together — the database enforces it,
and the application decides what to render before a query is ever made.

Re-run `verify.sql` after any change. Its expected results are written into
the comments.