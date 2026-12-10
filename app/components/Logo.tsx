// Marzeneb logo: the "M + cart" mark with the "Marzeneb Marketplace" wordmark.
// Files live in public/brand (transparent PNGs). "white" is for dark backgrounds:
// the teal parts become white, the gold stays gold.

type Variant = "color" | "white";

const MARK_RATIO = 256 / 225; // width / height of the mark
const LOGO_RATIO = 467 / 144; // width / height of the full logo

type LogoMarkProps = { size?: number; variant?: Variant; className?: string };

/** Just the M + cart (icons, small places). */
export function LogoMark({ size = 36, variant = "color", className }: LogoMarkProps) {
  return (
    <img
      src={variant === "white" ? "/brand/marzeneb-mark-white.png" : "/brand/marzeneb-mark.png"}
      alt=""
      aria-hidden="true"
      width={Math.round(size * MARK_RATIO)}
      height={size}
      className={`inline-block object-contain ${className ?? ""}`}
      style={{ height: size, width: "auto" }}
      decoding="async"
    />
  );
}

type LogoProps = {
  variant?: Variant;
  /** Roughly the height of the old mark; the full logo is drawn a little taller. */
  size?: number;
  className?: string;
};

/** Full logo: mark + "Marzeneb Marketplace · Buy • Sell • Trade • Grow". */
export function Logo({ variant = "color", size = 36, className }: LogoProps) {
  const height = Math.round(size * 1.3);
  return (
    <img
      src={variant === "white" ? "/brand/marzeneb-logo-white.png" : "/brand/marzeneb-logo.png"}
      alt="Marzeneb Marketplace"
      width={Math.round(height * LOGO_RATIO)}
      height={height}
      className={`inline-block max-w-full object-contain ${className ?? ""}`}
      style={{ height, width: "auto" }}
      decoding="async"
    />
  );
}
