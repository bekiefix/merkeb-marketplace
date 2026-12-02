// Marzeneb logo: a shopping bag with a gold eight-pointed star.
// Drawn inline as SVG so it costs no extra download.

type LogoMarkProps = {
  size?: number;
  variant?: "color" | "white";
  className?: string;
};

export function LogoMark({ size = 36, variant = "color", className }: LogoMarkProps) {
  // color = teal bag (on light backgrounds) · white = white bag (on teal backgrounds)
  const bag = variant === "white" ? "#ffffff" : "#0f4c4a";
  const dot = variant === "white" ? "#0f4c4a" : "#ffffff";
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className={className}>
      <path
        d="M12 16 H36 Q38 16 38.3 18 L41 41 Q41.3 44 38 44 H10 Q6.7 44 7 41 L9.7 18 Q10 16 12 16 Z"
        fill={bag}
      />
      <path d="M18 21 V13 Q18 6.5 24 6.5 Q30 6.5 30 13 V21" fill="none" stroke="#d4a017" strokeWidth="3" strokeLinecap="round" />
      <circle cx="18" cy="21" r="1.9" fill="#d4a017" />
      <circle cx="30" cy="21" r="1.9" fill="#d4a017" />
      <g transform="translate(24 33)">
        <rect x="-5.8" y="-5.8" width="11.6" height="11.6" fill="#d4a017" />
        <rect x="-5.8" y="-5.8" width="11.6" height="11.6" fill="#d4a017" transform="rotate(45)" />
        <circle r="2.3" fill={dot} />
      </g>
    </svg>
  );
}

type LogoProps = {
  variant?: "color" | "white";
  size?: number;
};

// Full logo: mark + "marzeneb" wordmark.
export function Logo({ variant = "color", size = 36 }: LogoProps) {
  const textColor = variant === "white" ? "text-white" : "text-brand-700";
  return (
    <span className="inline-flex items-center gap-2">
      <LogoMark size={size} variant={variant} />
      <span className={`text-2xl font-bold tracking-tight ${textColor}`}>marzeneb</span>
    </span>
  );
}
