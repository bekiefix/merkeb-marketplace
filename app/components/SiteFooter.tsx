import { Logo } from "./Logo";
import { useT } from "../i18n/useT";
import { InstallAppButton } from "./InstallApp";
import { useTestMode } from "../i18n/useTestMode";

// Bottom of every Marzeneb page.
export function SiteFooter() {
  const t = useT();
  const year = new Date().getFullYear();
  const testMode = useTestMode();

  return (
    <footer className="mt-20 bg-brand-900 text-brand-100">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 text-sm sm:grid-cols-4">
        <div className="sm:col-span-2">
          <Logo variant="white" size={32} />
          <p className="mt-3 max-w-sm text-brand-200">{t("footer.tagline")}</p>
          <div className="mt-4">
            <InstallAppButton />
          </div>
        </div>
        <div>
          <p className="font-semibold text-gold-300">{t("footer.marketplace")}</p>
          <ul className="mt-3 space-y-2">
            <li><a href="/d/physical" className="hover:text-white">{t("dept.physical")}</a></li>
            <li><a href="/d/digital" className="hover:text-white">{t("dept.digital")}</a></li>
            <li><a href="/d/service" className="hover:text-white">{t("dept.service")}</a></li>
            <li><a href="/seller" className="hover:text-white">{t("header.sell")}</a></li>
          </ul>
        </div>
        <div>
          <p className="font-semibold text-gold-300">{t("footer.help")}</p>
          <ul className="mt-3 space-y-2">
            <li><a href="/help" className="hover:text-white">{t("footer.help_center")}</a></li>
            <li><a href="/help#safety" className="hover:text-white">{t("footer.trust")}</a></li>
            <li><a href="/help/contact" className="hover:text-white">{t("footer.contact")}</a></li>
            <li><a href="#" className="hover:text-white">{t("footer.terms")}</a></li>
            <li><a href="#" className="hover:text-white">{t("footer.privacy")}</a></li>
          </ul>
        </div>
      </div>
      <p className="border-t border-brand-800 py-5 text-center text-xs text-brand-300">
        © {year} Marzeneb.{testMode && <> {t("footer.prototype")}</>}
      </p>
    </footer>
  );
}
