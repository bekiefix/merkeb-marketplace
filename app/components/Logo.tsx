// Merkeb logo: a ship (merkeb) whose gold sails form the letter "M".
// Drawn inline as SVG so it costs no extra download.

type LogoMarkProps = {
  size?: number;
  variant?: "color" | "white";
  className?: string;
};

export function LogoMark({ size = 36, variant = "color", className }: LogoMarkProps) {
  const hull = variant === "white" ? "#ffffff" : "#0f4c4a";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 27 L18 8 L24 19 L30 8 L36 27 Z" fill="#d4a017" />
      <path d="M5 31 L43 31 L37 40 L11 40 Z" fill={hull} />
    </svg>
  );
}

type LogoProps = {
  variant?: "color" | "white";
  size?: number;
};

// Full logo: mark + "merkeb" wordmark.
export function Logo({ variant = "color", size = 36 }: LogoProps) {
  const textColor = variant === "white" ? "text-white" : "text-brand-700";
  return (
    <span className="inline-flex items-center gap-2">
      <LogoMark size={size} variant={variant} />
      <span className={`text-2xl font-bold tracking-tight ${textColor}`}>merkeb</span>
    </span>
  );
}
