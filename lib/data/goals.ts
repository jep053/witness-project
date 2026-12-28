import { createClient } from '@/lib/supabase/server'
import { getWeekRange, localDateKey, safeTimeZone } from '@/lib/time/week'
import type { Goal, GoalCadenceType, CadenceConfig, BrightnessTier } from '@/lib/types'

export async function getGoals(userId: string): Promise<Goal[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('goals')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('[getGoals] query failed:', error.message)
    return []
  }
  return data as Goal[]
}

export async function deleteGoalById(
  userId: string,
  goalId: string
): Promise<boolean> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('goals')
    .delete()
    .eq('id', goalId)
    .eq('user_id', userId)
    .select('id')

  if (error) {
    console.error('[deleteGoalById] delete failed:', error.message)
    return false
  }
  return (data?.length ?? 0) > 0
}

export async function updateGoalById(
  userId: string,
  goalId: string,
  fields: {
    title: string
    description: string | null
    cadence?: CadenceConfig
  }
): Promise<Goal | null> {
  const supabase = await createClient()

  let query = supabase
    .from('goals')
    .update({
      title: fields.title,
      description: fields.description,
      ...(fields.cadence
        ? { cadence_type: fields.cadence.type, cadence_config: fields.cadence }
        : {}),
    })
    .eq('id', goalId)
    .eq('user_id', userId)

  if (fields.cadence) query = query.eq('status', 'active')

  const { data, error } = await query.select().maybeSingle()

  if (error) {
    console.error('[updateGoalById] update failed:', error.message)
    return null
  }
  return data as Goal | null
}

export async function getActiveGoals(userId: string): Promise<Goal[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('goals')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: false })

  if (error) {
    console.error('[getActiveGoals] query failed:', error.message)
    return []
  }
  return data as Goal[]
}

export async function getPlannedGoals(userId: string): Promise<Goal[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('goals')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'planned')
    .order('created_at', { ascending: false })

  if (error) {
    console.error('[getPlannedGoals] query failed:', error.message)
    return []
  }
  return data as Goal[]
}

// Write paths. RLS ("Users manage their own goals") checks user_id = auth.uid();
// the explicit .eq('user_id', …) filters below are belt and braces.
export async function createPlannedGoal(
  userId: string,
  title: string,
  description: string | null
): Promise<Goal | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('goals')
    .insert({ user_id: userId, title, description, status: 'planned' })
    .select()
    .single()

  if (error) {
    console.error('[createPlannedGoal] insert failed:', error.message)
    return null
  }
  return data as Goal
}

export async function createActiveGoal(
  userId: string,
  title: string,
  description: string | null,
  cadenceType: GoalCadenceType,
  cadenceConfig: CadenceConfig
): Promise<Goal | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('goals')
    .insert({
      user_id: userId,
      title,
      description,
      status: 'active',
      cadence_type: cadenceType,
      cadence_config: cadenceConfig,
    })
    .select()
    .single()

  if (error) {
    console.error('[createActiveGoal] insert failed:', error.message)
    return null
  }
  return data as Goal
}

// Planned → active. Matches only the caller's own goal that is still planned,
// so a foreign or already-started goal updates 0 rows and returns null.
// Title / minimum action can be changed in the same write.
export async function activateGoalById(
  userId: string,
  goalId: string,
  cadenceType: GoalCadenceType,
  cadenceConfig: CadenceConfig,
  text?: { title: string; description: string | null }
): Promise<Goal | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('goals')
    .update({
      ...(text ? { title: text.title, description: text.description } : {}),
      status: 'active',
      cadence_type: cadenceType,
      cadence_config: cadenceConfig,
    })
    .eq('id', goalId)
    .eq('user_id', userId)
    .eq('status', 'planned')
    .select()
    .maybeSingle()

  if (error) {
    console.error('[activateGoalById] update failed:', error.message)
    return null
  }
  return data as Goal | null
}


// The owner's time zone, for "this week" and "which day" (user_settings is
// owner-readable under RLS; anyone else gets no row and falls back to UTC).
async function getUserTimezone(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string
): Promise<string> {
  const { data, error } = await supabase
    .from('user_settings')
    .select('timezone')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) {
    console.error('[getUserTimezone] query failed:', error.message)
    return 'UTC'
  }
  return safeTimeZone(data?.timezone)
}

// Check-ins for several goals within the current calendar week, in ONE query:
// goal_id → created_at of every linked post. A hidden ("Only me") post counts
// too — progress is owner-only, and it is the owner's own record.
//
// NOTE: seed posts are dated in August; "this week" is evaluated against the
// real current date, so against seed data alone every goal has 0 check-ins and
// every tier reads as 1 (unlit). Expected.
async function getThisWeekCheckIns(
  supabase: Awaited<ReturnType<typeof createClient>>,
  goalIds: string[],
  weekStart: Date,
  weekEnd: Date
): Promise<Map<string, string[]>> {
  const byGoal = new Map<string, string[]>()
  if (goalIds.length === 0) return byGoal

  const { data, error } = await supabase
    .from('post_goals')
    .select('goal_id, posts!inner(created_at)')
    .in('goal_id', goalIds)
    .gte('posts.created_at', weekStart.toISOString())
    .lt('posts.created_at', weekEnd.toISOString()) // end is exclusive

  if (error) {
    console.error('[getThisWeekCheckIns] query failed:', error.message)
    return byGoal
  }

  for (const row of data ?? []) {
    const createdAt = (row.posts as unknown as { created_at: string }).created_at
    const list = byGoal.get(row.goal_id) ?? []
    list.push(createdAt)
    byGoal.set(row.goal_id, list)
  }
  return byGoal
}

// Completion ratio (0–1) for one active goal, from its check-ins this week.
function completionRatio(goal: Goal, checkIns: string[], tz: string): number {
  if (goal.cadence_type === 'daily') {
    // Distinct days on the owner's calendar, so two posts on one day count once.
    const uniqueDays = new Set(checkIns.map((c) => localDateKey(new Date(c), tz)))
    return Math.min(uniqueDays.size / 7, 1)
  }

  if (
    goal.cadence_type === 'weekly_count' &&
    goal.cadence_config?.type === 'weekly_count'
  ) {
    // Every linked record counts, even several in one day.
    return Math.min(checkIns.length / goal.cadence_config.target, 1)
  }

  return 0
}

// goal id → completion ratio for the user's active goals.
async function getGoalRatios(userId: string): Promise<Map<string, number>> {
  const supabase = await createClient()
  const [activeGoals, tz] = await Promise.all([
    getActiveGoals(userId),
    getUserTimezone(supabase, userId),
  ])
  if (activeGoals.length === 0) return new Map()

  const { start, end } = getWeekRange(new Date(), tz)
  const checkIns = await getThisWeekCheckIns(
    supabase,
    activeGoals.map((g) => g.id),
    start,
    end
  )

  return new Map(
    activeGoals.map((goal) => [
      goal.id,
      completionRatio(goal, checkIns.get(goal.id) ?? [], tz),
    ])
  )
}

// Bonfire brightness as a 0–1 ratio (average completion across active goals).
// No active goals → 0 (unlit).
export async function getBonfireBrightness(userId: string): Promise<number> {
  const ratios = [...(await getGoalRatios(userId)).values()]
  if (ratios.length === 0) return 0

  return ratios.reduce((sum, r) => sum + r, 0) / ratios.length
}

// Confirmed bands: 0–24% → 1, 25–49% → 2, 50–74% → 3, 75–100% → 4.
export function getBrightnessTier(ratio: number): BrightnessTier {
  const percent = ratio * 100
  if (percent >= 75) return 4
  if (percent >= 50) return 3
  if (percent >= 25) return 2
  return 1
}

/**
 * Per-goal brightness for the goal grid.
 *
 * Deliberately a separate path from getBonfireBrightness(): the bonfire
 * averages raw ratios and quantizes once at the end, while each card
 * quantizes its own ratio. Averaging these tiers would be the rejected
 * approach — see DECISIONS.md.
 */
export async function getGoalTiers(
  userId: string
): Promise<Map<string, BrightnessTier>> {
  const ratios = await getGoalRatios(userId)

  return new Map(
    [...ratios].map(([goalId, ratio]) => [goalId, getBrightnessTier(ratio)] as const)
  )
}