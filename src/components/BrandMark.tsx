interface BrandMarkProps {
  compact?: boolean;
}

export function BrandMark({ compact = false }: BrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 select-none">
      <svg
        width={compact ? 24 : 28}
        height={compact ? 24 : 28}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="1" y="1" width="26" height="26" rx="7" fill="#121826" stroke="#2563EB" strokeWidth="1.5" />
        <rect x="6.5" y="9.5" width="10.5" height="9" rx="2.2" stroke="#60A5FA" strokeWidth="1.6" />
        <path
          d="M17.5 12.2L21.5 10V18L17.5 15.8V12.2Z"
          fill="#3B82F6"
        />
      </svg>
      <span className={`${compact ? 'text-base' : 'text-lg'} font-semibold tracking-tight text-slate-100`}>
        Sentinela Meet
      </span>
    </span>
  );
}
