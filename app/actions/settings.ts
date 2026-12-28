'use server'

import { revalidatePath } from 'next/cache'
import { requireAuth } from '@/lib/auth/require-auth'
import { createClient } from '@/lib/supabase/server'
import type { ProfileVisibility } from '@/lib/types'

export type ActionResult = { ok: true } | { error: string }

const VISIBILITIES: readonly string[] = ['public', 'followers_only', 'private']

// The only user_settings columns this action may change. Checked at runtime
// too: the type alone doesn't stop a direct call from the browser.
const NOTIFICATION_KEYS = [
  'notify_candle',
  'notify_comment',
  'notify_follow_request',
  'notify_follow_accepted',
] as const

export type NotificationKey = (typeof NOTIFICATION_KEYS)[number]

export async function updateProfileVisibility(
  visibility: ProfileVisibility
): Promise<ActionResult> {
  const user = await requireAuth('/settings')

  if (!VISIBILITIES.includes(visibility)) {
    return { error: 'Invalid visibility.' }
  }

  const supabase = await createClient()

  const { error } = await supabase
    .from('users')
    .update({ profile_visibility: visibility })
    .eq('id', user.id)

  if (error) {
    console.error('[updateProfileVisibility] update failed:', error.message)
    return { error: 'Could not update visibility.' }
  }

  revalidatePath('/settings')
  revalidatePath('/', 'layout') // profile card elsewhere may reflect this
  return { ok: true }
}

export async function updateNotificationSetting(
  key: NotificationKey,
  value: boolean
): Promise<ActionResult> {
  const user = await requireAuth('/settings')

  if (!(NOTIFICATION_KEYS as readonly string[]).includes(key)) {
    return { error: 'Unknown setting.' }
  }
  if (typeof value !== 'boolean') {
    return { error: 'Invalid value.' }
  }

  const supabase = await createClient()

  const { error } = await supabase
    .from('user_settings')
    .update({ [key]: value })
    .eq('user_id', user.id)

  if (error) {
    console.error('[updateNotificationSetting] update failed:', error.message)
    return { error: 'Could not update notification setting.' }
  }

  revalidatePath('/settings')
  return { ok: true }
}