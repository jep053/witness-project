"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Plus,
  X,
} from "lucide-react";
import { createPost } from "@/app/actions/posts";
import {
  MAX_TAGS_PER_POST,
  normalizeTagName,
  validateTagName,
} from "@/lib/validation/tags";
import type { Goal, Tag } from "@/lib/types";

export function NewRecord({
  tags,
  goals,
  profileHref,
}: {
  tags: Tag[];
  // Active goals only — the page passes getActiveGoals, and createPost
  // re-checks ownership and status on the server.
  goals: Goal[];
  profileHref: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [content, setContent] = useState("");
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  // Names typed via "+ new tag". They live only in this component until the
  // post is submitted — nothing is written to the tags table before that, so
  // cancelling can't leave a ghost tag behind.
  const [pendingNames, setPendingNames] = useState<string[]>([]);
  const [newTagDraft, setNewTagDraft] = useState("");
  // Goals this post checks in on. The picker is a disclosure: it stays open
  // while you tick several goals and only closes when you close it.
  const [selectedGoalIds, setSelectedGoalIds] = useState<string[]>([]);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const goalsTriggerRef = useRef<HTMLButtonElement>(null);
  const [isHidden, setIsHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && expanded) router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router, expanded]);
  const pathname = usePathname();

  const selected = tags.filter((t) => selectedTagIds.includes(t.id));
  const unselected = tags.filter((t) => !selectedTagIds.includes(t.id));
  const tagCount = selected.length + pendingNames.length;
  const linkedGoals = goals.filter((g) => selectedGoalIds.includes(g.id));

  const reset = () => {
    setExpanded(false);
    setContent("");
    setSelectedTagIds([]);
    setPendingNames([]);
    setNewTagDraft("");
    setSelectedGoalIds([]);
    setGoalsOpen(false);
    setIsHidden(false);
    setError(null);
  };

  const toggleGoal = (id: string) =>
    setSelectedGoalIds((prev) =>
      prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]
    );

  const selectExistingTag = (id: string) => {
    if (tagCount >= MAX_TAGS_PER_POST) {
      setError(`You can add at most ${MAX_TAGS_PER_POST} tags.`);
      return;
    }
    setError(null);
    setSelectedTagIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const addPendingTag = () => {
    const name = normalizeTagName(newTagDraft);
    if (!name) return;

    const problem = validateTagName(name);
    if (problem) {
      setError(problem);
      return;
    }

    // Typed the name of a tag that already exists → select that one instead
    // of queuing a duplicate.
    const existing = tags.find((t) => normalizeTagName(t.name) === name);
    if (existing) {
      if (!selectedTagIds.includes(existing.id)) selectExistingTag(existing.id);
      setNewTagDraft("");
      return;
    }

    if (pendingNames.includes(name)) {
      setNewTagDraft("");
      return;
    }

    if (tagCount >= MAX_TAGS_PER_POST) {
      setError(`You can add at most ${MAX_TAGS_PER_POST} tags.`);
      return;
    }

    setError(null);
    setPendingNames((prev) => [...prev, name]);
    setNewTagDraft("");
  };

  const submit = () => {
    setError(null);
    const tagNames = [...selected.map((t) => t.name), ...pendingNames];

    startTransition(async () => {
      const result = await createPost(
        content,
        tagNames,
        linkedGoals.map((g) => g.id),
        isHidden,
        pathname
      );
      if ("error" in result) {
        setError(result.error);
        return;
      }
      reset();
    });
  };

  if (!expanded) {
    return (
      <button
        onClick={() => setExpanded(true)}
        className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border py-5 text-sm text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
      >
        <Plus size={15} />
        New Record — write today&apos;s post
      </button>
    );
  }

  return (
    <div className="rounded-xl border-2 border-dashed border-border bg-card">
      <div className="space-y-4 p-5">
        <section
          aria-labelledby="record-goals-label"
          className="space-y-2.5 border-b border-border pb-4"
          onKeyDown={(e) => {
            if (e.key === "Escape" && goalsOpen) {
              e.stopPropagation();
              setGoalsOpen(false);
              goalsTriggerRef.current?.focus();
            }
          }}
        >
          <div>
            <p
              id="record-goals-label"
              className="text-[11px] font-semibold uppercase tracking-wider text-foreground"
            >
              Goals
            </p>
            {goals.length > 0 && (
              <p className="text-[11px] text-muted-foreground">
                Optional · Check in on active goals (multiple allowed)
              </p>
            )}
          </div>

          {goals.length === 0 ? (
            <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
              Goals you start will show up here.
              <Link
                href={profileHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 underline decoration-border underline-offset-[3px] transition-colors hover:text-foreground"
              >
                Set one in your Profile
                <ArrowUpRight size={11} />
              </Link>
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {linkedGoals.map((goal) => (
                  <button
                    key={goal.id}
                    onClick={() => toggleGoal(goal.id)}
                    aria-label={`Remove goal ${goal.title}`}
                    className="flex max-w-full items-center gap-1.5 rounded-full bg-foreground py-1.5 pl-3 pr-2.5 text-left text-[13px] font-medium leading-[18px] text-primary-foreground"
                  >
                    <span className="min-w-0 break-words">{goal.title}</span>
                    <X size={12} className="shrink-0" />
                  </button>
                ))}
                <button
                  ref={goalsTriggerRef}
                  onClick={() => setGoalsOpen((v) => !v)}
                  aria-expanded={goalsOpen}
                  aria-controls="record-goals-list"
                  className="flex items-center gap-1.5 rounded-full border border-dashed border-border py-1.5 pl-3 pr-2.5 text-[13px] leading-[18px] text-foreground transition-colors hover:border-foreground/30"
                >
                  <Plus size={13} />
                  Link a goal
                  {goalsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              </div>

              {goalsOpen && (
                <div
                  id="record-goals-list"
                  role="group"
                  aria-label="Active goals"
                  className="max-h-[152px] divide-y divide-border overflow-y-auto rounded-lg border border-border"
                >
                  {goals.map((goal) => {
                    const on = selectedGoalIds.includes(goal.id);
                    return (
                      <button
                        key={goal.id}
                        role="checkbox"
                        aria-checked={on}
                        onClick={() => toggleGoal(goal.id)}
                        className={`flex w-full items-start gap-2.5 px-3 py-2.5 text-left text-[13px] leading-[18px] transition-colors hover:bg-muted/60 ${
                          on ? "bg-muted font-medium" : ""
                        }`}
                      >
                        <span
                          className={`mt-px flex size-[18px] shrink-0 items-center justify-center rounded-full ${
                            on
                              ? "bg-foreground text-primary-foreground"
                              : "border-[1.5px] border-muted-foreground/60"
                          }`}
                        >
                          {on && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span className="min-w-0 break-words">{goal.title}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>

        <textarea
          autoFocus
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="How was today?"
          aria-label="Post text"
          rows={4}
          disabled={isPending}
          className="w-full resize-none border-0 bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
        />

        <div>
          <p className="mb-2 text-[11px] uppercase tracking-wider text-muted-foreground">
            Tags
          </p>
          <div className="flex flex-wrap gap-1.5">
            {selected.map((tag) => (
              <button
                key={tag.id}
                onClick={() =>
                  setSelectedTagIds((prev) => prev.filter((id) => id !== tag.id))
                }
                aria-label={`Remove tag ${tag.name}`}
                className="flex items-center gap-1 rounded-full border border-foreground bg-muted px-2.5 py-1 text-xs text-foreground"
              >
                {tag.name}
                <X size={10} />
              </button>
            ))}

            {pendingNames.map((name) => (
              <button
                key={`pending-${name}`}
                onClick={() =>
                  setPendingNames((prev) => prev.filter((n) => n !== name))
                }
                aria-label={`Remove new tag ${name}`}
                className="flex items-center gap-1 rounded-full border border-foreground bg-muted px-2.5 py-1 text-xs text-foreground"
              >
                {name}
                <X size={10} />
              </button>
            ))}

            {unselected.map((tag) => (
              <button
                key={tag.id}
                onClick={() => selectExistingTag(tag.id)}
                className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
              >
                {tag.name}
              </button>
            ))}

            <input
              value={newTagDraft}
              onChange={(e) => setNewTagDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter while a Korean/Japanese/Chinese IME is composing
                // confirms the composition — it isn't "add this tag" yet.
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  addPendingTag();
                }
              }}
              placeholder="+ new tag"
              aria-label="Create a new tag"
              className="w-24 rounded-full border border-dashed border-border bg-transparent px-2.5 py-1 text-xs outline-none placeholder:text-muted-foreground focus:border-foreground/30"
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between border-t border-border pt-3">
          <button
            onClick={() => setIsHidden((v) => !v)}
            aria-pressed={isHidden}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${
              isHidden
                ? "border-foreground/40 bg-foreground/5 text-foreground"
                : "border-border text-muted-foreground hover:border-foreground/25"
            }`}
          >
            {isHidden ? <EyeOff size={12} /> : <Eye size={12} />}
            Only me
          </button>

          <div className="flex gap-2">
            <button
              onClick={reset}
              disabled={isPending}
              className="rounded-lg px-4 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              onClick={submit}
              disabled={!content.trim() || isPending}
              className="rounded-lg bg-foreground px-4 py-2 text-xs text-primary-foreground transition-colors hover:bg-foreground/85 disabled:opacity-40"
            >
              {isPending ? "Posting..." : "Post"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}