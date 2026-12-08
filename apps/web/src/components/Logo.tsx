export function Logo({ withText = true }: { withText?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg viewBox="0 0 64 64" className="h-8 w-8" aria-hidden>
        <rect width="64" height="64" rx="16" fill="#0F766E" />
        <path d="M41 22.5a12 12 0 1 0 2.6 13.2H32.5" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {withText && <span className="text-lg font-semibold tracking-tight text-ink">Grantly</span>}
    </span>
  );
}
