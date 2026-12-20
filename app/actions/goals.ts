'use server'

// → app/actions/goals.ts

import { revalidatePath } from 'next/cache'
import { requireAuth } from '@/lib/auth/require-auth'
import {
  activateGoalById,
  createActiveGoal,
  createPlannedGoal,
  deleteGoalById,
  updateGoalById,
} from '@/lib/data/goals'
import { normalizeOptional } from '@/lib/validation/profile'
import { parseCadence, validateGoalText } from '@/lib/validation/goals'
import type { CadenceConfig } from '@/lib/types'

export type CreateGoalInput = {
  title: string
  /** The goal's "minimum action" (stored in goals.description). */
  description: string
  /** 'active' = Start now, 'planned' = Add to Planned. */
  mode: 'active' | 'planned'
  /** Required for 'active', ignored for 'planned'. */
  cadence: CadenceConfig | null
}

export type GoalActionResult = { ok: true } | { error: string }

export async function createGoal(
  input: CreateGoalInput,
  currentPath: string
): Promise<GoalActionResult> {
  const user = await requireAuth(currentPath)

  const title = normalizeOptional(input.title)
  const description = normalizeOptional(input.description)

  // Server-side check — the modal's limits are UX, not enforcement.
  const problem = validateGoalText(title, description)
  if (problem || !title) return { error: problem ?? 'Give your goal a title.' }

  let created
  if (input.mode === 'planned') {
    created = await createPlannedGoal(user.id, title, description)
  } else if (input.mode === 'active') {
    const cadence = parseCadence(input.cadence)
    if (!cadence) return { error: 'Choose how often you want to show up.' }
    created = await createActiveGoal(user.id, title, description, cadence.type, cadence)
  } else {
    return { error: 'Could not add your goal.' }
  }

  if (!created) return { error: 'Could not add your goal.' }

  revalidatePath('/', 'layout')
  return { ok: true }
}

/** Planned → active. Title and minimum action may change at the same time. */
export async function activateGoal(
  goalId: string,
  cadenceInput: CadenceConfig | null,
  text: { title: string; description: string },
  currentPath: string
): Promise<GoalActionResult> {
  const user = await requireAuth(currentPath)

  const title = normalizeOptional(text.title)
  const description = normalizeOptional(text.description)
  const problem = validateGoalText(title, description)
  if (problem || !title) return { error: problem ?? 'Give your goal a title.' }

  const cadence = parseCadence(cadenceInput)
  if (!cadence) return { error: 'Choose how often you want to show up.' }

  // The UPDATE only matches the caller's own goals that are still planned,
  // so another user's goal or an already-started one comes back as null.
  const goal = await activateGoalById(
    user.id,
    goalId,
    cadence.type,
    cadence,
    { title, description }
  )
  if (!goal) return { error: "This goal can't be started." }

  revalidatePath('/', 'layout')
  return { ok: true }
}

export type UpdateGoalInput = {
  title: string
  description: string
  /** Sent for active goals only. null keeps the goal's frequency as is. */
  cadence: CadenceConfig | null
}

/** Edit a goal you own. Frequency can only change on an active goal. */
export async function updateGoal(
  goalId: string,
  input: UpdateGoalInput,
  currentPath: string
): Promise<GoalActionResult> {
  const user = await requireAuth(currentPath)

  const title = normalizeOptional(input.title)
  const description = normalizeOptional(input.description)
  const problem = validateGoalText(title, description)
  if (problem || !title) return { error: problem ?? 'Give your goal a title.' }

  let cadence: CadenceConfig | undefined
  if (input.cadence !== null) {
    const parsed = parseCadence(input.cadence)
    if (!parsed) return { error: 'Choose how often you want to show up.' }
    cadence = parsed
  }

  const goal = await updateGoalById(user.id, goalId, { title, description, cadence })
  if (!goal) return { error: "This goal can't be updated." }

  revalidatePath('/', 'layout')
  return { ok: true }
}

/**
 * Delete a goal you own. post_goals rows cascade away (ON DELETE CASCADE),
 * so posts stay and only their link to this goal is removed.
 */
export async function deleteGoal(
  goalId: string,
  currentPath: string
): Promise<GoalActionResult> {
  const user = await requireAuth(currentPath)

  const deleted = await deleteGoalById(user.id, goalId)
  if (!deleted) return { error: "This goal can't be deleted." }

  revalidatePath('/', 'layout')
  return { ok: true }
}