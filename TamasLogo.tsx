interface TamasLogoProps {
  size?: number;
  className?: string;
}

export function TamasLogo({ size = 36, className = "" }: TamasLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="tamasBrandGrad" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="52%" stopColor="#7C3AED" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>
        <linearGradient id="tamasInnerGrad" x1="18" y1="18" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.98" />
          <stop offset="100%" stopColor="#F8FAFC" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#tamasBrandGrad)" />
      <rect
        x="4.75"
        y="4.75"
        width="54.5"
        height="54.5"
        rx="15.25"
        stroke="white"
        strokeOpacity="0.24"
        strokeWidth="1.5"
      />
      {/* Geometric 'T' monogram + conversational spark */}
      <path
        d="M19 22.5C19 20.567 20.567 19 22.5 19H41.5C43.433 19 45 20.567 45 22.5C45 24.433 43.433 26 41.5 26H35.5V43.5C35.5 45.433 33.933 47 32 47C30.067 47 28.5 45.433 28.5 43.5V26H22.5C20.567 26 19 24.433 19 22.5Z"
        fill="url(#tamasInnerGrad)"
      />
      <circle cx="44" cy="42" r="4" fill="#FFEDD5" />
    </svg>
  );
}
