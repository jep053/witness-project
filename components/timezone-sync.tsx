"use client";

import { useEffect } from "react";
import { syncTimezone } from "@/app/actions/timezone";

/**
 * Renders nothing. Once per browser and account, tells the server which time
 * zone this person is in, so "this week" starts at their Monday midnight.
 * The key includes the user id so a second account on the same browser still
 * gets synced; travelling to another zone syncs again.
 */
export function TimezoneSync({ userId }: { userId: string }) {
  useEffect(() => {
    let timeZone: string | undefined;
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return;
    }
    if (!timeZone) return;

    const key = `witness:timezone:${userId}`;
    try {
      if (localStorage.getItem(key) === timeZone) return;
    } catch {
      // Storage can be blocked; fall through and sync (it is idempotent).
    }

    syncTimezone(timeZone).then(() => {
      try {
        localStorage.setItem(key, timeZone);
      } catch {
        // ignore
      }
    });
  }, [userId]);

  return null;
}