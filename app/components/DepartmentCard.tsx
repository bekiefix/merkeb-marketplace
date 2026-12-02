import type { ReactNode } from "react";
import { useT } from "../i18n/useT";

// A card for one of Marzeneb's three departments.
type DepartmentCardProps = {
  title: string;
  description: string;
  icon: ReactNode;
  examples: string[];
  href?: string;
};

export function DepartmentCard({ title, description, icon, examples, href = "#" }: DepartmentCardProps) {
  const t = useT();
  return (
    <a
      href={href}
      className="group flex flex-col rounded-2xl border border-brand-100 bg-white p-6 transition hover:-translate-y-1 hover:border-gold-300 hover:shadow-lg"
    >
      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-700 group-hover:bg-gold-100 group-hover:text-gold-800">
        {icon}
      </span>
      <h3 className="mt-5 text-xl font-semibold text-ink group-hover:text-brand-700">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">{description}</p>
      <ul className="mt-5 flex flex-wrap gap-2">
        {examples.map((example) => (
          <li
            key={example}
            className="rounded-full bg-cream px-3 py-1 text-xs font-medium text-brand-800"
          >
            {example}
          </li>
        ))}
      </ul>
      <span className="mt-6 text-sm font-semibold text-brand-700">
        {t("common.explore")} <span aria-hidden="true" className="inline-block rtl:rotate-180">→</span>
      </span>
    </a>
  );
}
