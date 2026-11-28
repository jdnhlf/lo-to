import type { Reaction } from "../../shared/protocol";

const PATHS: Record<Reaction, string[]> = {
  cheer: [
    "M10.5 3.5l1.9 5.1 5.1 1.9-5.1 1.9-1.9 5.1-1.9-5.1L3.5 10.5l5.1-1.9z",
    "M19 3.5v3",
    "M17.5 5h3",
    "M19.5 15.5v2",
    "M18.5 16.5h2",
  ],
  groan: [
    "M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3z",
    "M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17",
  ],
  clap: [
    "M9 13V7.5a1.5 1.5 0 0 1 3 0V12",
    "M12 12V6.5a1.5 1.5 0 0 1 3 0V12",
    "M15 12V7.5a1.5 1.5 0 0 1 3 0V15",
    "M9 12.5a1.5 1.5 0 0 0-3 0v1.5a6.5 6.5 0 0 0 6.5 6.5h2a3.5 3.5 0 0 0 3.5-3.5V15",
    "M4.5 5.5 3 4",
    "M4 8.5 2.5 8",
  ],
  heart: [
    "M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z",
  ],
};

type ReactionIconProps = {
  reaction: Reaction;
  className?: string;
};

export function ReactionIcon({ reaction, className }: ReactionIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {PATHS[reaction].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
