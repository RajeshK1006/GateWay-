import { cn } from "cn";

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className={cn("size-6 shrink-0", className)}
    >
      <rect
        width="32"
        height="32"
        rx="7"
        className="fill-card stroke-border"
        strokeWidth="1"
      />
      <path
        d="M11.5 8.5h-3v15h3"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20.5 8.5h3v15h-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="13" y="14.75" width="6" height="2.5" rx="1.25" className="fill-primary" />
    </svg>
  );
}
