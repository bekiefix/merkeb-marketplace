// Title row used above each homepage section.
type SectionHeaderProps = {
  eyebrow: string;
  title: string;
  linkLabel?: string;
  linkHref?: string;
};

export function SectionHeader({ eyebrow, title, linkLabel, linkHref = "#" }: SectionHeaderProps) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div>
        <p className="text-sm font-semibold uppercase tracking-wider text-gold-700">{eyebrow}</p>
        <h2 className="mt-2 text-2xl font-bold text-ink sm:text-3xl">{title}</h2>
      </div>
      {linkLabel && (
        <a href={linkHref} className="shrink-0 text-sm font-semibold text-brand-700 hover:text-brand-600">
          {linkLabel} <span aria-hidden="true" className="inline-block rtl:rotate-180">→</span>
        </a>
      )}
    </div>
  );
}
