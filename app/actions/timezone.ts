'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { isValidTimeZone } from '@/lib/time/week'

/**
 * Stores the browser's time zone on the signed-in user's settings row.
 * Called by <TimezoneSync />. Guests have nothing to store, so this never
 * redirects, and a bad value is ignored rather than reported.
 */
export async function syncTimezone(timeZone: string): Promise<void> {
  if (!isValidTimeZone(timeZone)) return

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return

  // neq: a row is only touched when the zone actually changed.
  const { data, error } = await supabase
    .from('user_settings')
    .update({ timezone: timeZone })
    .eq('user_id', user.id)
    .neq('timezone', timeZone)
    .select('user_id')

  if (error) {
    console.error('[syncTimezone] update failed:', error.message)
    return
  }

  // Tiers and the bonfire depend on the zone, so refresh them once it changes.
  if ((data?.length ?? 0) > 0) revalidatePath('/', 'layout')
}