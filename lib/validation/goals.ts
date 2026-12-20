// → lib/validation/goals.ts
import type { CadenceConfig } from '@/lib/types'

export const GOAL_TITLE_MAX = 60
export const GOAL_DESCRIPTION_MAX = 200

// Weekly goals run 1–6. Seven a week is a daily goal — and the two are
// counted differently (daily counts distinct days, weekly counts every
// record), so offering 7 here would make them look interchangeable.
export const WEEKLY_TARGET_MIN = 1
export const WEEKLY_TARGET_MAX = 6
export const WEEKLY_TARGET_DEFAULT = 3

/**
 * Title is required; description (the goal's "minimum action") is optional.
 * Inputs are already trimmed.
 */
export function validateGoalText(
  title: string | null,
  description: string | null
): string | null {
  if (!title) return 'Give your goal a title.'
  if (title.length > GOAL_TITLE_MAX) {
    return `Title can be at most ${GOAL_TITLE_MAX} characters.`
  }
  if (description && description.length > GOAL_DESCRIPTION_MAX) {
    return `Minimum action can be at most ${GOAL_DESCRIPTION_MAX} characters.`
  }
  return null
}

/**
 * The client sends cadence as plain JSON, so nothing about its shape is
 * guaranteed. Narrow it to a real CadenceConfig, or null if it isn't one.
 * The database has no CHECK on cadence_config yet, so this is the only gate
 * until the integrity constraints in db/triggers.sql are applied.
 */
export function parseCadence(raw: unknown): CadenceConfig | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { type, target } = raw as { type?: unknown; target?: unknown }

  if (type === 'daily') return { type: 'daily' }

  if (
    type === 'weekly_count' &&
    typeof target === 'number' &&
    Number.isInteger(target) &&
    target >= WEEKLY_TARGET_MIN &&
    target <= WEEKLY_TARGET_MAX
  ) {
    return { type: 'weekly_count', target }
  }

  return null
}