import type { BrightnessTier, Goal } from "@/lib/types";

const goalFocus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";
const goalSecondary = `inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 text-sm hover:bg-muted/50 ${goalFocus}`;

function cadenceLabel(goal: Goal): string | null {
  const config = goal.cadence_config;
  if (!config) return null;
  if (config.type === "daily") return "Daily";
  return `${config.target} ${config.target === 1 ? "time" : "times"} a week`;
}

export function GoalCard({
  goal,
  tier,
  dashed,
  onStart,
  onEdit,
}: {
  goal: Goal;
  /** Omitted on other people's profiles — title, action and frequency are shared, progress isn't. */
  tier?: BrightnessTier;
  /** Planned goals are drawn with a dashed border. */
  dashed?: boolean;
  /** When provided, shows a "Start goal" button (own planned goals only). */
  onStart?: () => void;
  /** When provided, shows an "Edit" button (own goals, planned or active). */
  onEdit?: () => void;
}) {
  const cadence = cadenceLabel(goal);
  // Tier 1 is "unlit" (the bonfire bar's "off"), so a card shows tier - 1 flames.
  const flames = tier !== undefined ? tier - 1 : 0;

  return (
    <div
      className={`rounded-xl border px-4 py-3.5 transition-shadow hover:shadow-[0_2px_10px_rgba(28,25,23,0.06)] ${
        dashed
          ? "border-dashed border-border bg-transparent"
          : "border-border bg-card"
      }`}
    >
      <p className="mb-1.5 text-sm font-medium text-foreground [overflow-wrap:anywhere]">
        {goal.title}
      </p>

      {/* goals.description = the goal's minimum action */}
      {goal.description && (
        <p className="mb-2 whitespace-pre-wrap text-sm leading-relaxed text-[#635a52] [overflow-wrap:anywhere]">
          {goal.description}
        </p>
      )}

      {cadence && <p className="mb-2 text-sm text-[#635a52]">{cadence}</p>}

      {flames > 0 && (
        <div
          className="flex gap-0.5"
          role="img"
          aria-label={`Brightness tier ${tier} of 4`}
        >
          {Array.from({ length: flames }).map((_, i) => (
            <span key={i} className="text-sm" aria-hidden="true">
              🔥
            </span>
          ))}
        </div>
      )}

      {(onStart || onEdit) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {onStart && (
            <button type="button" onClick={onStart} className={goalSecondary}>
              Start goal
            </button>
          )}
          {onEdit && (
            <button type="button" onClick={onEdit} className={goalSecondary}>
              Edit
            </button>
          )}
        </div>
      )}
    </div>
  );
}