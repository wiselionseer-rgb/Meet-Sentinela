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
        <path
          d="M14 6.5L20 9.2V14.2C20 17.9 17.4 20.9 14 22C10.6 20.9 8 17.9 8 14.2V9.2L14 6.5Z"
          stroke="#60A5FA"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <circle cx="14" cy="13.8" r="2.2" fill="#3B82F6" />
      </svg>
      <span className={`${compact ? 'text-base' : 'text-lg'} font-semibold tracking-tight text-slate-100`}>
        Sentinela Meet
      </span>
    </span>
  );
}
