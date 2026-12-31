"use client";

import { useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { Avatar } from "@/components/avatar";
import { CandleButton } from "@/components/candle-button";
import { CommentButton } from "@/components/comment-button";
import { VisibilityLabel } from "@/components/visibility-label";
import { toggleCandle, postComment } from "@/app/actions/candle";
import { deletePost } from "@/app/actions/posts";
import { PostEditForm } from "@/components/post-edit-form";
import type { PostWithMeta } from "@/lib/data/posts";
import type { Tag, User } from "@/lib/types";
import type { CommentWithAuthor } from "@/lib/data/interactions";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export function PostCard({
  post,
  comments,
  author,
  isFollowing,
  editable = false,
  allTags = [],
}: {
  post: PostWithMeta;
  comments: CommentWithAuthor[];
  /** Only passed on feeds showing other people's posts. */
  author?: Pick<User, "id" | "username">;
  isFollowing?: boolean;
  /** Your own post on My Journey: shows Edit and Delete. */
  editable?: boolean;
  /** Tag suggestions for the edit form. */
  allTags?: Tag[];
}) {
  const pathname = usePathname();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);
  // Seeded from the server-computed initial state, then updated optimistically
  // by the actions below — not re-derived from `post` on every render, so a
  // toggle isn't clobbered by a stale prop before the page next reloads.
  const [localComments, setLocalComments] = useState(comments);
  const [lit, setLit] = useState(post.viewer_has_lit);
  const [, startCandleTransition] = useTransition();
  const [isCommentPending, startCommentTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, startDeleteTransition] = useTransition();

  const handleDelete = () => {
    setDeleteError(null);
    startDeleteTransition(async () => {
      const result = await deletePost(post.id, pathname);
      if ("error" in result) {
        setDeleteError(result.error);
        return;
      }
      // The action revalidates the page, which drops this card.
    });
  };

  const handleCandleClick = () => {
    const next = !lit;
    setLit(next); // optimistic
    startCandleTransition(async () => {
      const result = await toggleCandle(post.id, pathname);
      if ("error" in result) {
        setLit(!next); // revert
        console.error("[CandleButton]", result.error);
        return;
      }
      setLit(result.lit);
    });
  };

  const submitComment = () => {
    const trimmed = commentDraft.trim();
    if (!trimmed) return;

    setCommentError(null);
    startCommentTransition(async () => {
      const result = await postComment(post.id, trimmed, pathname);
      if ("error" in result) {
        setCommentError(result.error);
        return;
      }
      setLocalComments((prev) => [...prev, result.comment]);
      setCommentDraft("");
    });
  };

  // While editing, tags are shown (and changed) inside the form instead.
  const visibleTags = editing ? [] : post.tags.slice(0, 2);
  const hiddenTagCount = editing ? 0 : post.tags.length - visibleTags.length;

  return (
    <article className="group overflow-hidden rounded-xl border border-border bg-card transition-shadow duration-200 hover:shadow-[0_2px_16px_rgba(28,25,23,0.06)]">
      {author && (
        <header className="flex items-center gap-2.5 border-b border-border/50 px-5 pb-3 pt-4">
          <Avatar name={author.username} size={26} />
          <span className="text-sm font-semibold">{author.username}</span>
          {isFollowing && (
            <span className="text-[11px] text-muted-foreground">following</span>
          )}
        </header>
      )}

      <div className="px-5 pb-4 pt-4">
        <div className="mb-2.5 flex items-start justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <span className="text-muted-foreground">
              {formatDate(post.created_at)}
            </span>
            {visibleTags.length > 0 && (
              <span className="text-muted-foreground">·</span>
            )}
            {visibleTags.map((tag) => (
              <span key={tag.id} className="font-semibold text-foreground">
                {tag.name}
              </span>
            ))}
            {hiddenTagCount > 0 && (
              <span className="text-muted-foreground">+{hiddenTagCount}</span>
            )}
          </div>
          <div className="flex flex-shrink-0 items-center gap-3 pt-0.5">
            {editable && !editing && !confirmingDelete && (
              <>
                <button
                  onClick={() => setEditing(true)}
                  className="text-[12px] text-muted-foreground transition-colors hover:text-foreground"
                >
                  Edit
                </button>
                <button
                  onClick={() => setConfirmingDelete(true)}
                  className="text-[12px] text-muted-foreground transition-colors hover:text-foreground"
                >
                  Delete
                </button>
              </>
            )}
            <VisibilityLabel isHidden={post.is_hidden} />
          </div>
        </div>

        {editing ? (
          <PostEditForm
            post={post}
            allTags={allTags}
            onCancel={() => setEditing(false)}
            onSaved={() => setEditing(false)}
          />
        ) : (
          <p className="mb-3.5 text-sm leading-relaxed text-foreground">
            {post.content}
          </p>
        )}

        {post.goals.length > 0 && (
          <ul
            aria-label="Goals this record counted toward"
            className="mb-3.5 flex flex-wrap gap-1.5"
          >
            {post.goals.map((goal) => (
              <li
                key={goal.id}
                className="max-w-[16rem] truncate rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-foreground"
                title={goal.title}
              >
                {goal.title}
              </li>
            ))}
          </ul>
        )}

        {confirmingDelete && (
          <div
            role="group"
            aria-label="Confirm delete"
            className="mb-3.5 space-y-2.5 rounded-lg border border-border bg-muted/40 p-3.5"
          >
            <p className="text-xs leading-relaxed text-foreground">
              Delete this record? Its candles and comments go with it.
              {post.goals.length > 0 &&
                " It will also stop counting toward the goals above."}
            </p>
            {deleteError && (
              <p role="alert" className="text-xs text-destructive">
                {deleteError}
              </p>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => {
                  setConfirmingDelete(false);
                  setDeleteError(null);
                }}
                disabled={isDeleting}
                className="rounded-lg border border-border px-3 py-1.5 text-xs text-foreground transition-colors hover:border-foreground/30 disabled:opacity-40"
              >
                Keep record
              </button>
              <button
                onClick={handleDelete}
                disabled={isDeleting}
                className="rounded-lg bg-destructive px-3 py-1.5 text-xs text-white transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {isDeleting ? "Deleting..." : "Delete record"}
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <CandleButton lit={lit} onClick={handleCandleClick} />
          <CommentButton
            count={localComments.length}
            open={commentsOpen}
            onClick={() => setCommentsOpen((v) => !v)}
          />
        </div>
      </div>

      {commentsOpen && (
        <div className="space-y-3 border-t border-border bg-muted/30 px-5 py-4">
          {localComments.length > 0 && (
            <ul className="space-y-2.5">
              {localComments.map((comment) => (
                <li key={comment.id} className="flex items-start gap-2.5">
                  <Avatar name={comment.author.username} size={22} />
                  <div>
                    <span className="mr-1.5 text-xs font-semibold text-foreground">
                      {comment.author.username}
                    </span>
                    <span className="text-xs text-foreground/75">
                      {comment.content}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {commentError && (
            <p role="alert" className="text-xs text-destructive">
              {commentError}
            </p>
          )}

          <div className="flex gap-2 pt-1">
            <input
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") submitComment();
              }}
              placeholder="Write a comment..."
              aria-label="Write a comment"
              disabled={isCommentPending}
              className="flex-1 rounded-lg border border-border bg-card px-3 py-2 text-xs outline-none transition-colors placeholder:text-muted-foreground focus:border-foreground/30"
            />
            <button
              onClick={submitComment}
              disabled={!commentDraft.trim() || isCommentPending}
              className="whitespace-nowrap rounded-lg bg-foreground px-3 py-2 text-xs text-primary-foreground transition-colors hover:bg-foreground/85 disabled:opacity-40"
            >
              {isCommentPending ? "Posting..." : "Post"}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}