/** A person's photo, or their initials on a coloured circle. */
export function Avatar({ name, url, size = 40, square = false, className = "" }: { name: string; url: string | null | undefined; size?: number; square?: boolean; className?: string }) {
  const shape = square ? "rounded-xl" : "rounded-full";
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "M";
  return url ? (
    <img src={url} alt="" width={size} height={size} loading="lazy" className={`${shape} shrink-0 bg-white object-cover ring-1 ring-brand-100 ${className}`} style={{ width: size, height: size }} />
  ) : (
    <span aria-hidden="true" className={`${shape} flex shrink-0 items-center justify-center bg-gold-400 font-bold text-ink ${className}`} style={{ width: size, height: size, fontSize: Math.max(10, size / 2.6) }}>
      {initials}
    </span>
  );
}
