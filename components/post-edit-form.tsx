"use client";

import { useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { Eye, EyeOff, X } from "lucide-react";
import { updatePost } from "@/app/actions/posts";
import {
  MAX_TAGS_PER_POST,
  normalizeTagName,
  validateTagName,
} from "@/lib/validation/tags";
import type { Tag } from "@/lib/types";
import type { PostWithMeta } from "@/lib/data/posts";

/**
 * Edits a post's text, tags and "Only me" in place. Goal links are not
 * editable here by design.
 */
export function PostEditForm({
  post,
  allTags,
  onCancel,
  onSaved,
}: {
  post: PostWithMeta;
  allTags: Tag[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const pathname = usePathname();
  const [content, setContent] = useState(post.content);
  // Start from the post's own tags, not from allTags, so a tag that isn't in
  // the suggestion list can't be dropped by accident.
  const [selected, setSelected] = useState<Tag[]>(post.tags);
  const [pendingNames, setPendingNames] = useState<string[]>([]);
  const [newTagDraft, setNewTagDraft] = useState("");
  const [isHidden, setIsHidden] = useState(post.is_hidden);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const unselected = allTags.filter(
    (t) => !selected.some((s) => s.id === t.id)
  );
  const tagCount = selected.length + pendingNames.length;

  const tagsChanged =
    pendingNames.length > 0 ||
    selected.length !== post.tags.length ||
    selected.some((s) => !post.tags.some((t) => t.id === s.id));
  const dirty =
    content.trim() !== post.content.trim() ||
    tagsChanged ||
    isHidden !== post.is_hidden;

  const selectExistingTag = (tag: Tag) => {
    if (tagCount >= MAX_TAGS_PER_POST) {
      setError(`You can add at most ${MAX_TAGS_PER_POST} tags.`);
      return;
    }
    setError(null);
    setSelected((prev) => (prev.some((t) => t.id === tag.id) ? prev : [...prev, tag]));
  };

  const addPendingTag = () => {
    const name = normalizeTagName(newTagDraft);
    if (!name) return;

    const problem = validateTagName(name);
    if (problem) {
      setError(problem);
      return;
    }

    const existing =
      selected.find((t) => normalizeTagName(t.name) === name) ??
      allTags.find((t) => normalizeTagName(t.name) === name);
    if (existing) {
      if (!selected.some((t) => t.id === existing.id)) selectExistingTag(existing);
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

  const save = () => {
    setError(null);
    const tagNames = [...selected.map((t) => t.name), ...pendingNames];
    startTransition(async () => {
      const result = await updatePost(post.id, content, tagNames, isHidden, pathname);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      onSaved();
    });
  };

  return (
    <div className="mb-3.5 space-y-3.5">
      <textarea
        autoFocus
        value={content}
        onChange={(e) => setContent(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape" && !isPending) onCancel();
        }}
        aria-label="Post text"
        rows={4}
        disabled={isPending}
        className="w-full resize-none rounded-lg border border-border bg-transparent p-3 text-sm leading-relaxed outline-none focus:border-foreground/30"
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
                setSelected((prev) => prev.filter((t) => t.id !== tag.id))
              }
              disabled={isPending}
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
              disabled={isPending}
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
              onClick={() => selectExistingTag(tag)}
              disabled={isPending}
              className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
            >
              {tag.name}
            </button>
          ))}

          <input
            value={newTagDraft}
            onChange={(e) => setNewTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                addPendingTag();
              }
            }}
            disabled={isPending}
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

      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => setIsHidden((v) => !v)}
          disabled={isPending}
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
            onClick={onCancel}
            disabled={isPending}
            className="rounded-lg px-4 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={!content.trim() || !dirty || isPending}
            className="rounded-lg bg-foreground px-4 py-2 text-xs text-primary-foreground transition-colors hover:bg-foreground/85 disabled:opacity-40"
          >
            {isPending ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}