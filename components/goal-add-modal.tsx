"use client";

// → components/goal-add-modal.tsx (overwrite)

import { useEffect, useId, useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import {
  activateGoal,
  createGoal,
  deleteGoal,
  updateGoal,
} from "@/app/actions/goals";
import {
  GOAL_DESCRIPTION_MAX,
  GOAL_TITLE_MAX,
  WEEKLY_TARGET_DEFAULT,
  WEEKLY_TARGET_MAX,
  WEEKLY_TARGET_MIN,
} from "@/lib/validation/goals";
import type { CadenceConfig, Goal } from "@/lib/types";

type Mode = "active" | "planned";
type CadenceKind = "daily" | "weekly_count";

const WEEKLY_OPTIONS = Array.from(
  { length: WEEKLY_TARGET_MAX - WEEKLY_TARGET_MIN + 1 },
  (_, i) => WEEKLY_TARGET_MIN + i
);

const LABEL_CLASS =
  "text-xs font-semibold uppercase tracking-wider text-muted-foreground";

const pill = (selected: boolean) =>
  `rounded-full border px-4 py-1.5 text-xs font-medium transition-all duration-150 disabled:opacity-40 ${
    selected
      ? "border-foreground bg-foreground text-primary-foreground"
      : "border-border text-foreground hover:border-foreground/30"
  }`;

function initialCadence(goal?: Goal): { kind: CadenceKind; target: number } {
  const c = goal?.cadence_config;
  if (c?.type === "weekly_count") return { kind: "weekly_count", target: c.target };
  return { kind: "daily", target: WEEKLY_TARGET_DEFAULT };
}

function FrequencyPicker({
  kind,
  onKind,
  target,
  onTarget,
  disabled,
  labelId,
}: {
  kind: CadenceKind;
  onKind: (k: CadenceKind) => void;
  target: number;
  onTarget: (n: number) => void;
  disabled: boolean;
  labelId: string;
}) {
  return (
    <div role="group" aria-labelledby={labelId} className="space-y-2.5">
      <span id={labelId} className={LABEL_CLASS}>
        Frequency
      </span>

      <div className="flex gap-2">
        {(
          [
            ["daily", "Daily"],
            ["weekly_count", "Weekly"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => onKind(value)}
            aria-pressed={kind === value}
            disabled={disabled}
            className={pill(kind === value)}
          >
            {label}
          </button>
        ))}
      </div>

      {kind === "weekly_count" && (
        <div className="space-y-2">
          <div
            className="flex items-center gap-1.5"
            role="group"
            aria-label="Times per week"
          >
            {WEEKLY_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => onTarget(n)}
                aria-pressed={target === n}
                disabled={disabled}
                className={`h-9 w-9 rounded-lg border text-sm tabular-nums transition-colors disabled:opacity-40 ${
                  target === n
                    ? "border-foreground bg-foreground text-primary-foreground"
                    : "border-border text-foreground hover:border-foreground/30"
                }`}
              >
                {n}
              </button>
            ))}
            <span className="ml-1 text-xs text-muted-foreground">
              times a week
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Every record you link to this goal counts, even several in one day.
            For every day, choose Daily.
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * One modal, three flows:
 *  - add   (no props)     step 1 title + minimum action → step 2 how to begin
 *  - start (plannedGoal)  opens on step 2 ("Start now" only); "Edit" goes back
 *                         to step 1 so the title / minimum action can change
 *                         before the goal begins
 *  - edit  (editGoal)     one screen: title, minimum action and, for an active
 *                         goal, frequency; plus Delete with a confirm step
 *
 * goals.description holds the goal's "minimum action": the smallest version
 * that still counts (when / where / how much). Frequency lives in cadence.
 */
export function GoalAddModal({
  plannedGoal,
  editGoal,
  onClose,
  onCreated,
}: {
  plannedGoal?: Goal;
  editGoal?: Goal;
  onClose: () => void;
  /** Lets the profile jump to the tab the goal landed in. */
  onCreated: (mode: Mode) => void;
}) {
  const pathname = usePathname();
  const dialogTitleId = useId();
  const titleFieldId = useId();
  const descId = useId();
  const descHintId = useId();
  const modeName = useId();
  const freqLabelId = useId();

  const flow: "add" | "start" | "edit" = editGoal
    ? "edit"
    : plannedGoal
      ? "start"
      : "add";
  const goal = editGoal ?? plannedGoal;
  const editingActive = flow === "edit" && editGoal?.status === "active";
  const initCadence = initialCadence(goal);

  const [step, setStep] = useState<1 | 2>(flow === "start" ? 2 : 1);
  const [title, setTitle] = useState(goal?.title ?? "");
  const [description, setDescription] = useState(goal?.description ?? "");
  const [mode, setMode] = useState<Mode>("active");
  const [cadenceKind, setCadenceKind] = useState<CadenceKind>(initCadence.kind);
  const [weeklyTarget, setWeeklyTarget] = useState(initCadence.target);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const titleOver = title.length > GOAL_TITLE_MAX;
  const descOver = description.length > GOAL_DESCRIPTION_MAX;
  const canNext = title.trim() !== "" && !titleOver && !descOver;

  // Closing mid-save would leave the user thinking nothing happened while the
  // change still goes through, so every close path waits for the save.
  const requestClose = () => {
    if (!isPending) onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isPending) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, isPending]);

  const goNext = () => {
    if (!canNext) return;
    setError(null);
    setStep(2);
  };

  const goBack = () => {
    if (isPending) return;
    setError(null);
    setStep(1);
  };

  const currentCadence = (): CadenceConfig =>
    cadenceKind === "daily"
      ? { type: "daily" }
      : { type: "weekly_count", target: weeklyTarget };

  const run = (
    action: () => Promise<{ ok: true } | { error: string }>,
    landedIn: Mode
  ) => {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if ("error" in result) {
        setError(result.error);
        return; // stay open so nothing the user typed is lost
      }
      onCreated(landedIn);
      onClose();
    });
  };

  const submit = () => {
    if (!canNext || isPending) return;

    if (flow === "add") {
      const cadence = mode === "planned" ? null : currentCadence();
      run(() => createGoal({ title, description, mode, cadence }, pathname), mode);
    } else if (flow === "start" && plannedGoal) {
      run(
        () =>
          activateGoal(
            plannedGoal.id,
            currentCadence(),
            { title, description },
            pathname
          ),
        "active"
      );
    } else if (flow === "edit" && editGoal) {
      run(
        () =>
          updateGoal(
            editGoal.id,
            {
              title,
              description,
              cadence: editingActive ? currentCadence() : null,
            },
            pathname
          ),
        editGoal.status === "active" ? "active" : "planned"
      );
    }
  };

  const confirmDelete = () => {
    if (!editGoal || isPending) return;
    run(
      () => deleteGoal(editGoal.id, pathname),
      editGoal.status === "active" ? "active" : "planned"
    );
  };

  const headerTitle =
    flow === "edit" ? "Edit goal" : flow === "start" ? "Start goal" : "Add goal";

  // Title + minimum action (step 1 of add/start, and the whole edit screen).
  const textFields = (
    <>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor={titleFieldId} className={LABEL_CLASS}>
            Title
          </label>
          <span
            className={`text-[11px] tabular-nums ${
              titleOver ? "text-destructive" : "text-muted-foreground"
            }`}
          >
            {title.length}/{GOAL_TITLE_MAX}
          </span>
        </div>
        <input
          id={titleFieldId}
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (flow === "edit") return; // Enter shouldn't save by accident
            // Enter while an IME is composing confirms the syllable; it isn't
            // "go to the next step" yet. keyCode 229 covers Safari, which
            // reports isComposing = false on the Enter that ends composition.
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") goNext();
          }}
          placeholder="What are you working toward?"
          autoFocus
          className={`w-full rounded-lg border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors ${
            titleOver
              ? "border-destructive focus:border-destructive"
              : "border-border focus:border-foreground/40"
          }`}
        />
        {titleOver && (
          <p className="text-[11px] text-destructive">
            Title can be at most {GOAL_TITLE_MAX} characters.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor={descId} className={LABEL_CLASS}>
            Minimum action{" "}
            <span className="font-normal normal-case tracking-normal">
              (optional)
            </span>
          </label>
          <span
            className={`text-[11px] tabular-nums ${
              descOver ? "text-destructive" : "text-muted-foreground"
            }`}
          >
            {description.length}/{GOAL_DESCRIPTION_MAX}
          </span>
        </div>
        <textarea
          id={descId}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="e.g. After getting ready in the morning, read for 30 minutes before leaving for work"
          aria-describedby={descHintId}
          rows={3}
          className={`w-full resize-none rounded-lg border bg-background px-3.5 py-2.5 text-sm leading-relaxed outline-none transition-colors ${
            descOver
              ? "border-destructive focus:border-destructive"
              : "border-border focus:border-foreground/40"
          }`}
        />
        {descOver ? (
          <p id={descHintId} className="text-[11px] text-destructive">
            Minimum action can be at most {GOAL_DESCRIPTION_MAX} characters.
          </p>
        ) : (
          <p
            id={descHintId}
            className="text-[11px] leading-relaxed text-muted-foreground"
          >
            The smallest version that still counts. Be specific about when,
            where, and how much.
          </p>
        )}
      </div>
    </>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(28,25,23,0.38)", backdropFilter: "blur(4px)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={dialogTitleId}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        className="mx-4 flex w-full flex-col rounded-2xl border border-border bg-card shadow-xl"
        style={{ maxWidth: 480, maxHeight: "90vh" }}
      >
        {/* Header */}
        <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-6 py-4">
          <h2
            id={dialogTitleId}
            className="font-serif text-base font-semibold italic"
          >
            {headerTitle}
          </h2>
          <div className="flex items-center gap-2">
            {flow === "add" && (
              <span className="text-xs text-muted-foreground">{step} of 2</span>
            )}
            <button
              onClick={requestClose}
              disabled={isPending}
              className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {flow === "edit" ? (
            <>
              {textFields}
              {editingActive && (
                <div className="space-y-2">
                  <FrequencyPicker
                    kind={cadenceKind}
                    onKind={setCadenceKind}
                    target={weeklyTarget}
                    onTarget={setWeeklyTarget}
                    disabled={isPending}
                    labelId={freqLabelId}
                  />
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    A new frequency applies to this week&apos;s progress too.
                  </p>
                </div>
              )}
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </>
          ) : step === 1 ? (
            textFields
          ) : (
            <>
              {/* Summary of step 1 */}
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{title.trim()}</p>
                  {description.trim() && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {description.trim()}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={goBack}
                  disabled={isPending}
                  className="flex-shrink-0 text-xs underline underline-offset-2 disabled:opacity-40"
                >
                  Edit
                </button>
              </div>

              {/* How to begin */}
              <div
                role={flow === "start" ? undefined : "radiogroup"}
                aria-label={
                  flow === "start" ? undefined : "How do you want to begin?"
                }
                className="space-y-2.5"
              >
                <div
                  className={`space-y-3.5 rounded-xl border px-4 py-3.5 transition-colors ${
                    mode === "active"
                      ? "border-foreground bg-muted/50 shadow-[inset_0_0_0_1px_var(--foreground)]"
                      : "border-border"
                  }`}
                >
                  {flow === "add" && (
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="radio"
                        name={modeName}
                        checked={mode === "active"}
                        onChange={() => setMode("active")}
                        disabled={isPending}
                        className="mt-1 accent-foreground"
                      />
                      <span className="flex flex-col gap-0.5">
                        <span className="text-sm font-medium">Start now</span>
                        <span className="text-xs text-muted-foreground">
                          Begin recording this week.
                        </span>
                      </span>
                    </label>
                  )}

                  {mode === "active" && (
                    <div className={flow === "add" ? "pl-6" : ""}>
                      <FrequencyPicker
                        kind={cadenceKind}
                        onKind={setCadenceKind}
                        target={weeklyTarget}
                        onTarget={setWeeklyTarget}
                        disabled={isPending}
                        labelId={freqLabelId}
                      />
                    </div>
                  )}
                </div>

                {flow === "add" && (
                  <div
                    className={`rounded-xl border px-4 py-3.5 transition-colors ${
                      mode === "planned"
                        ? "border-foreground bg-muted/50 shadow-[inset_0_0_0_1px_var(--foreground)]"
                        : "border-border"
                    }`}
                  >
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="radio"
                        name={modeName}
                        checked={mode === "planned"}
                        onChange={() => setMode("planned")}
                        disabled={isPending}
                        className="mt-1 accent-foreground"
                      />
                      <span className="flex flex-col gap-0.5">
                        <span className="text-sm font-medium">
                          Add to Planned
                        </span>
                        <span className="text-xs text-muted-foreground">
                          Save it for later. You&apos;ll pick a frequency when
                          you start.
                        </span>
                      </span>
                    </label>
                  </div>
                )}
              </div>

              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {flow === "edit" && confirmingDelete ? (
          <div className="flex-shrink-0 space-y-3 border-t border-border px-6 py-4">
            <p className="text-sm leading-relaxed">
              Delete this goal? Records you already posted stay; they just lose
              their link to it.
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button
                onClick={() => setConfirmingDelete(false)}
                disabled={isPending}
                className="rounded-lg border border-border px-4 py-2 text-sm transition-colors hover:bg-muted disabled:opacity-40"
              >
                Keep goal
              </button>
              <button
                onClick={confirmDelete}
                disabled={isPending}
                className="rounded-lg bg-destructive px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-destructive/90 disabled:opacity-40"
              >
                {isPending ? "Deleting..." : "Delete goal"}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-shrink-0 items-center gap-2.5 border-t border-border px-6 py-4">
            {flow === "edit" && (
              <button
                onClick={() => {
                  setError(null);
                  setConfirmingDelete(true);
                }}
                disabled={isPending}
                className="mr-auto text-sm text-destructive underline-offset-2 hover:underline disabled:opacity-40"
              >
                Delete goal
              </button>
            )}
            <div className="ml-auto flex items-center gap-2.5">
              {flow !== "edit" && step === 1 ? (
                <>
                  <button
                    onClick={requestClose}
                    className="rounded-lg border border-border px-4 py-2 text-sm transition-colors hover:bg-muted"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={goNext}
                    disabled={!canNext}
                    className={`rounded-lg px-5 py-2 text-sm font-medium transition-colors ${
                      canNext
                        ? "bg-foreground text-primary-foreground hover:bg-foreground/90"
                        : "cursor-not-allowed bg-muted text-muted-foreground"
                    }`}
                  >
                    Next
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={
                      flow === "add" && step === 2 ? goBack : requestClose
                    }
                    disabled={isPending}
                    className="rounded-lg border border-border px-4 py-2 text-sm transition-colors hover:bg-muted disabled:opacity-40"
                  >
                    {flow === "add" && step === 2 ? "Back" : "Cancel"}
                  </button>
                  <button
                    onClick={submit}
                    disabled={isPending || !canNext}
                    className={`rounded-lg px-5 py-2 text-sm font-medium transition-colors ${
                      isPending || !canNext
                        ? "cursor-not-allowed bg-muted text-muted-foreground"
                        : "bg-foreground text-primary-foreground hover:bg-foreground/90"
                    }`}
                  >
                    {flow === "edit"
                      ? isPending
                        ? "Saving..."
                        : "Save"
                      : isPending
                        ? flow === "start"
                          ? "Starting..."
                          : "Adding..."
                        : mode === "active"
                          ? "Start goal"
                          : "Add to Planned"}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}