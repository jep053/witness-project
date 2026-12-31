'use server'

import { revalidatePath } from 'next/cache'
import { requireAuth } from '@/lib/auth/require-auth'
import { createClient } from '@/lib/supabase/server'
import { getOrCreateTag } from '@/lib/data/tags'
import { getActiveGoals } from '@/lib/data/goals'
import {
  MAX_TAGS_PER_POST,
  normalizeTagName,
  validateTagName,
} from '@/lib/validation/tags'
import type { Post } from '@/lib/types'

export type CreatePostResult = { post: Post } | { error: string }
export type PostActionResult = { ok: true } | { error: string }

// Validate on the server too — client checks are UX, not security.
function cleanTagNames(
  tagNames: string[]
): { names: string[] } | { error: string } {
  const names = [...new Set(tagNames.map(normalizeTagName))]
  if (names.length > MAX_TAGS_PER_POST) {
    return { error: `You can add at most ${MAX_TAGS_PER_POST} tags.` }
  }
  for (const name of names) {
    const problem = validateTagName(name)
    if (problem) return { error: problem }
  }
  return { names }
}

export async function createPost(
  content: string,
  tagNames: string[],
  goalIds: string[],
  isHidden: boolean,
  currentPath: string
): Promise<CreatePostResult> {
  const user = await requireAuth(currentPath)

  const trimmed = content.trim()
  if (!trimmed) return { error: 'Post content cannot be empty.' }

  const cleaned = cleanTagNames(tagNames)
  if ('error' in cleaned) return cleaned
  const { names } = cleaned

  // Linking a post to a goal is a check-in: only your own *active* goals can be
  // linked. The post_goals RLS policy enforces the same rule in the database
  // (db/policies.sql); checking here as well gives a readable error message.
  const linkedGoalIds = [...new Set(goalIds)]
  if (linkedGoalIds.length > 0) {
    const active = new Set((await getActiveGoals(user.id)).map((g) => g.id))
    if (!linkedGoalIds.every((id) => active.has(id))) {
      return { error: 'One of the goals you picked is no longer active.' }
    }
  }

  const supabase = await createClient()

  const { data: post, error: postError } = await supabase
    .from('posts')
    .insert({ user_id: user.id, content: trimmed, is_hidden: isHidden })
    .select()
    .single()

  if (postError || !post) {
    console.error('[createPost] insert failed:', postError?.message)
    return { error: 'Could not create post. Please try again.' }
  }

  if (names.length > 0) {
    const tags = await Promise.all(names.map(getOrCreateTag))
    const resolved = tags.filter((t): t is NonNullable<typeof t> => t !== null)

    const { error: linkError } =
      resolved.length === names.length
        ? await supabase
            .from('post_tags')
            .insert(resolved.map((tag) => ({ post_id: post.id, tag_id: tag.id })))
        : { error: { message: 'tag resolution failed' } }

    if (linkError) {
      console.error('[createPost] tag link failed:', linkError.message)
      // Roll back the post so the user can retry with the form intact,
      // instead of ending up with a post missing the tags they chose.
      await supabase.from('posts').delete().eq('id', post.id)
      return { error: 'Could not attach tags. Please try again.' }
    }
  }

  if (linkedGoalIds.length > 0) {
    const { error: goalLinkError } = await supabase
      .from('post_goals')
      .insert(linkedGoalIds.map((goalId) => ({ post_id: post.id, goal_id: goalId })))

    if (goalLinkError) {
      console.error('[createPost] goal link failed:', goalLinkError.message)
      // Same rollback as tags: post_tags / post_goals cascade with the post.
      await supabase.from('posts').delete().eq('id', post.id)
      return { error: 'Could not link your goals. Please try again.' }
    }
  }

  revalidatePath('/my-journey')
  revalidatePath('/others')
  // Check-ins move the Bonfire and goal tiers on the profile.
  revalidatePath('/profile', 'layout')
  return { post: post as Post }
}

// Text, tags and "Only me". Goal links are fixed once a post is created.
export async function updatePost(
  postId: string,
  content: string,
  tagNames: string[],
  isHidden: boolean,
  currentPath: string
): Promise<PostActionResult> {
  await requireAuth(currentPath)

  const trimmed = content.trim()
  if (!trimmed) return { error: 'Post content cannot be empty.' }
  if (typeof isHidden !== 'boolean') return { error: 'Invalid visibility.' }

  const cleaned = cleanTagNames(tagNames)
  if ('error' in cleaned) return cleaned

  const tags = await Promise.all(cleaned.names.map(getOrCreateTag))
  const tagIds: string[] = []
  for (const tag of tags) {
    if (!tag) return { error: 'Could not save tags. Please try again.' }
    tagIds.push(tag.id)
  }

  // One database function does the text update, the tag swap and the
  // visibility change in a single transaction, so a failure can't leave new
  // text with old tags.
  const supabase = await createClient()
  const { error } = await supabase.rpc('update_post', {
    p_post_id: postId,
    p_content: trimmed,
    p_tag_ids: tagIds,
    p_is_hidden: isHidden,
  })

  if (error) {
    console.error('[updatePost] failed:', error.code, error.message)
    return {
      error:
        error.code === 'P0002'
          ? "This post can't be edited."
          : 'Could not save your changes. Please try again.',
    }
  }

  revalidatePath('/my-journey')
  revalidatePath('/others')
  revalidatePath('/profile', 'layout')
  return { ok: true }
}

// Deleting a post also removes its tag links, goal links (so it stops counting
// as a check-in), candles and comments — all cascade from posts.
export async function deletePost(
  postId: string,
  currentPath: string
): Promise<PostActionResult> {
  const user = await requireAuth(currentPath)
  const supabase = await createClient()

  // RLS hides rows silently, so ask for the deleted row back: zero rows means
  // the post isn't yours (or doesn't exist), not success.
  const { data, error } = await supabase
    .from('posts')
    .delete()
    .eq('id', postId)
    .eq('user_id', user.id)
    .select('id')

  if (error) {
    console.error('[deletePost] failed:', error.message)
    return { error: 'Could not delete this post. Please try again.' }
  }
  if (!data || data.length === 0) {
    return { error: "This post can't be deleted." }
  }

  revalidatePath('/my-journey')
  revalidatePath('/others')
  revalidatePath('/profile', 'layout')
  return { ok: true }
}