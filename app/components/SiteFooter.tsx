import { Logo } from "./Logo";
import { CountryPicker } from "./Market";
import { SocialLinks } from "./SocialLinks";
import { useLocale, useT } from "../i18n/useT";
import { InstallAppButton } from "./InstallApp";
import { useTestMode } from "../i18n/useTestMode";
import { useDesign } from "../modules/design/useDesign";
import { pick, safeHref } from "../modules/design/design";

// Bottom of every Marzeneb page. The link columns are set by the Designer.
export function SiteFooter() {
  const t = useT();
  const locale = useLocale();
  const design = useDesign();
  const year = new Date().getFullYear();
  const testMode = useTestMode();

  // Before the Designer has saved anything (or before migration 0036), show the built-in links
  const columns = design.footer.length > 0 ? design.footer : [
    { title: { en: t("footer.marketplace") }, links: [
      { href: "/d/physical", label: { en: t("dept.physical") } },
      { href: "/d/digital", label: { en: t("dept.digital") } },
      { href: "/d/service", label: { en: t("dept.service") } },
      { href: "/seller", label: { en: t("header.sell") } },
    ] },
    { title: { en: t("footer.help") }, links: [
      { href: "/help", label: { en: t("footer.help_center") } },
      { href: "/help#safety", label: { en: t("footer.trust") } },
      { href: "/help/contact", label: { en: t("footer.contact") } },
    ] },
  ];

  return (
    <footer className="mt-16 text-brand-100">
      <a href="#" className="block bg-brand-700 py-3.5 text-center text-sm font-medium text-white hover:bg-brand-600">
        {t("footer.back_to_top")}
      </a>
      <div className="bg-brand-900">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-8 px-4 py-12 text-sm md:grid-cols-4 lg:grid-cols-5">
          <div className="col-span-2 md:col-span-4 lg:col-span-1">
            {design.logoUrl ? <img src={design.logoUrl} alt="Marzeneb" className="h-9 w-auto max-w-44 object-contain" /> : <Logo variant="white" size={32} />}
            <p className="mt-3 max-w-sm text-brand-200">{t("footer.tagline")}</p>
            {design.siteSocial.length > 0 && <SocialLinks links={design.siteSocial} showMarzeneb={false} dark />}
            <div className="mt-4">
              <InstallAppButton />
            </div>
          </div>
          {columns.map((col, i) => (
            <div key={i}>
              <p className="font-semibold text-gold-300">{pick(col.title, locale)}</p>
              <ul className="mt-3 space-y-2">
                {col.links.map((l) => {
                  const href = safeHref(l.href);
                  return href ? (
                    <li key={href}>
                      <a href={href} className="hover:text-white hover:underline">{pick(l.label, locale)}</a>
                    </li>
                  ) : null;
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
      <div className="bg-brand-950 px-4 py-5 text-center text-xs text-brand-300">
        <p className="flex flex-wrap justify-center gap-x-5 gap-y-1">
          <a href="/help#terms" className="hover:text-white">{t("footer.terms")}</a>
          <a href="/help#privacy" className="hover:text-white">{t("footer.privacy")}</a>
          <a href="/help/contact" className="hover:text-white">{t("footer.contact")}</a>
        </p>
        <div className="mt-3 flex justify-center"><CountryPicker /></div>
        <p className="mt-2">© {year} Marzeneb.{testMode && <> {t("footer.prototype")}</>}</p>
      </div>
    </footer>
  );
}
