import type { ReactNode } from "react";

/**
 * Empty states: one quiet inline-SVG illustration in the token line
 * style (accent stroke on a secondary sheet; no assets, no gradients), a
 * heading, one line of body copy and an optional action. Illustrations
 * are decorative; the text carries the meaning.
 */
export type EmptyIllustration = "feed" | "people" | "bell" | "messages" | "compass" | "leaf";

function Illustration({ kind }: { kind: EmptyIllustration }) {
  const stroke = "var(--primary)";
  const faint = "var(--border)";
  const common = {
    fill: "none",
    stroke,
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  return (
    <svg viewBox="0 0 96 72" className="h-16 w-[5.5rem]" aria-hidden="true" focusable="false">
      {/* Paper sheet shared by every variant. */}
      <rect x="14" y="8" width="68" height="56" rx="12" fill="var(--secondary)" stroke={faint} strokeWidth="1.6" />
      {kind === "feed" && (
        <>
          <circle cx="30" cy="26" r="6" {...common} />
          <path d="M42 23h28M42 30h20" {...common} />
          <path d="M24 44h48M24 52h34" stroke={faint} strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
      {kind === "people" && (
        <>
          <circle cx="38" cy="30" r="8" {...common} />
          <path d="M24 54c2-8 8-12 14-12s12 4 14 12" {...common} />
          <circle cx="62" cy="26" r="6" {...common} />
          <path d="M58 42c6 0 11 4 13 10" {...common} />
        </>
      )}
      {kind === "bell" && (
        <>
          <path d="M48 18a14 14 0 0 1 14 14c0 10 3 14 6 17H28c3-3 6-7 6-17a14 14 0 0 1 14-14Z" {...common} />
          <path d="M42 56a6 6 0 0 0 12 0" {...common} />
          <circle cx="66" cy="20" r="3.5" fill={stroke} stroke="none" />
        </>
      )}
      {kind === "messages" && (
        <>
          <path d="M24 22h36a6 6 0 0 1 6 6v14a6 6 0 0 1-6 6H38l-10 8v-8h-4a6 6 0 0 1-6-6V28a6 6 0 0 1 6-6Z" {...common} transform="translate(4 2)" />
          <path d="M32 34h24M32 42h16" stroke={faint} strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
      {kind === "compass" && (
        <>
          <circle cx="48" cy="36" r="20" {...common} />
          <path d="m58 26-4 12-12 4 4-12Z" {...common} />
          <circle cx="48" cy="36" r="2" fill={stroke} stroke="none" />
        </>
      )}
      {kind === "leaf" && (
        <>
          <path d="M66 16c-20 0-34 12-36 34 22-2 34-14 36-34Z" {...common} />
          <path d="M30 56C38 42 50 30 64 20" {...common} />
        </>
      )}
    </svg>
  );
}

export function EmptyState({
  illustration = "leaf",
  title,
  body,
  action,
}: {
  illustration?: EmptyIllustration;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-4 py-8 text-center">
      <Illustration kind={illustration} />
      <h2 className="mt-4 text-[17px] leading-6 font-semibold tracking-[-0.01em] text-foreground">{title}</h2>
      {body && (
        <p className="mt-1.5 max-w-sm text-sm leading-6 text-muted-foreground">{body}</p>
      )}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
