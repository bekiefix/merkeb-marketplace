import { useT } from "../i18n/useT";

// Small "verified seller" tick shown next to approved stores.
export function VerifiedBadge() {
  const t = useT();
  return (
    <span title={t("card.verified")} className="inline-flex text-brand-600">
      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
        <circle cx="10" cy="10" r="9" fill="currentColor" />
        <path
          d="m6.5 10.2 2.3 2.3 4.7-5"
          stroke="#fff"
          strokeWidth="1.8"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="sr-only">{t("card.verified")}</span>
    </span>
  );
}
