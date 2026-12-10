import { useEffect, useMemo, useRef, useState } from "react";
import { useRouteLoaderData } from "react-router";
import { displayHandle, linkFor, networkInfo, sortLinks, type NetworkDef, type SocialLink } from "../modules/stores/social";
import { useNetworks } from "../modules/design/useDesign";
import { ICON_PATHS } from "./social-icon-paths";
import { LogoMark } from "./Logo";
import { qrSvg } from "../lib/qr";
import { useT } from "../i18n/useT";

// One small round icon per account, all in one line. The username shows when
// you point at an icon (or focus it with the keyboard); a tap opens the profile
// in a new tab. Logos come from simple-icons (see scripts/social-icons.mjs);
// without them, a coloured badge is shown.

const SIZES = { md: { box: "h-7 w-7 sm:h-8 sm:w-8", svg: "h-3.5 w-3.5 sm:h-4 sm:w-4", emoji: "text-xs sm:text-sm" }, sm: { box: "h-7 w-7", svg: "h-3.5 w-3.5", emoji: "text-xs" } };

/** The Designer's uploaded picture, in its circle colour. */
function Uploaded({ def, className, imgClass }: { def: NetworkDef; className: string; imgClass: string }) {
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full ${className}`} style={{ backgroundColor: def.bg ?? "transparent" }}>
      <img src={def.iconUrl!} alt="" className={`${imgClass} object-contain`} loading="lazy" decoding="async" />
    </span>
  );
}

function Icon({ network, size }: { network: SocialLink["network"]; size: keyof typeof SIZES }) {
  const defs = useNetworks();
  const n = networkInfo(network, defs);
  const s = SIZES[size];
  // full-bleed picture when there is no circle colour, else a logo inside the circle
  if (n.def?.iconUrl) return <Uploaded def={n.def} className={s.box} imgClass={n.def.bg ? s.svg : "h-full w-full"} />;
  const logo = ICON_PATHS[network];
  if (logo) {
    return (
      <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full ${s.box}`} style={{ backgroundColor: `#${logo.hex}` }}>
        <svg viewBox="0 0 24 24" className={`${s.svg} fill-white`}><path d={logo.path} /></svg>
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full ${n.color} ${s.box} ${s.emoji}`}
      style={n.def?.bg ? { backgroundColor: n.def.bg } : undefined}>{n.icon}</span>
  );
}

/** A social network's logo in a coloured circle (used by the Share pop-up). */
export function SocialIcon({ network, className, logoClass }: { network: SocialLink["network"]; className: string; logoClass: string }) {
  const defs = useNetworks();
  const n = networkInfo(network, defs);
  if (n.def?.iconUrl) return <Uploaded def={n.def} className={className} imgClass={n.def.bg ? logoClass : "h-full w-full"} />;
  const logo = ICON_PATHS[network];
  return logo ? (
    <span aria-hidden="true" className={className} style={{ backgroundColor: `#${logo.hex}` }}>
      <svg viewBox="0 0 24 24" className={`${logoClass} fill-white`}><path d={logo.path} /></svg>
    </span>
  ) : (
    <span aria-hidden="true" className={`${className} ${n.color} text-xl`}>{n.icon}</span>
  );
}

/** Small label above an icon on hover/focus (pure CSS, works with the keyboard too). */
function Tip({ text }: { text: string }) {
  return (
    <span role="tooltip" dir="ltr"
      className="pointer-events-none absolute bottom-full start-0 z-20 mb-1.5 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs font-semibold text-white opacity-0 shadow transition group-hover:opacity-100 group-focus-visible:opacity-100">
      {text}
    </span>
  );
}

type Props = { links: SocialLink[]; storeName?: string; storeSlug?: string; showMarzeneb?: boolean; size?: keyof typeof SIZES; dark?: boolean };

export function SocialLinks({ links, storeName = "", storeSlug, showMarzeneb = true, size = "md", dark = false }: Props) {
  const t = useT();
  const defs = useNetworks();
  const shown = sortLinks(links, defs).filter((l) => linkFor(l.network, l.handle, networkInfo(l.network, defs).def));
  const withMarzeneb = showMarzeneb && !!storeSlug;
  if (shown.length === 0 && !withMarzeneb) return null;
  return (
    <ul aria-label={t("social.find_us")} className="flex flex-nowrap items-center gap-1 py-2 sm:gap-1.5">
      {shown.map((l) => {
        const n = networkInfo(l.network, defs);
        const handle = displayHandle(l.network, l.handle, n.def);
        return (
          <li key={l.network} className="relative shrink-0">
            <a href={linkFor(l.network, l.handle, n.def)} target="_blank" rel="noopener noreferrer nofollow"
              aria-label={`${n.name} ${handle} — ${t("social.new_tab")}`}
              className={`group relative block rounded-full transition hover:scale-110 focus-visible:scale-110 ${dark ? "ring-1 ring-white/40" : ""}`}>
              <Icon network={l.network} size={size} />
              <Tip text={`${n.name} · ${handle}`} />
            </a>
          </li>
        );
      })}
      {withMarzeneb && <MarzenebMenu storeName={storeName} storeSlug={storeSlug!} size={size} />}
    </ul>
  );
}

/** Icons only, smaller (listing seller box, Watch videos). */
export function SocialIcons({ links, dark = false }: { links: SocialLink[]; dark?: boolean }) {
  return <SocialLinks links={links} showMarzeneb={false} size="sm" dark={dark} />;
}

function useStoreUrl(slug: string) {
  const root = useRouteLoaderData("root") as { siteUrl?: string | null } | undefined;
  const [origin, setOrigin] = useState(root?.siteUrl ?? "");
  useEffect(() => setOrigin(window.location.origin), []);
  return `${origin}/@${slug}`;
}

// The Marzeneb icon: a small menu with the short link, Copy, Share and QR code
function MarzenebMenu({ storeName, storeSlug, size }: { storeName: string; storeSlug: string; size: keyof typeof SIZES }) {
  const t = useT();
  const url = useStoreUrl(storeSlug);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState(false);
  const ref = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch { /* blocked: the link is shown to copy by hand */ }
  };
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: storeName, url }); } catch { /* closed */ }
    } else copy();
  };
  const item = "block w-full rounded-lg px-3 py-2 text-start text-sm font-semibold text-ink hover:bg-brand-50";

  return (
    <li ref={ref} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu"
        aria-label={`Marzeneb /@${storeSlug}`}
        className="group relative block rounded-full transition hover:scale-110 focus-visible:scale-110">
        <span aria-hidden="true" className={`flex items-center justify-center rounded-full bg-gold-400 ${SIZES[size].box}`}>
          <LogoMark size={size === "md" ? 18 : 15} />
        </span>
        {!open && <Tip text={`Marzeneb · /@${storeSlug}`} />}
      </button>
      {open && (
        <div role="menu" className="absolute end-0 top-full z-30 mt-1 w-60 rounded-xl bg-white p-1.5 shadow-xl ring-1 ring-slate-200 sm:start-0 sm:end-auto">
          <p className="truncate px-3 py-1.5 text-xs text-slate-500" dir="ltr">{url.replace(/^https?:\/\//, "")}</p>
          <button type="button" role="menuitem" onClick={copy} className={item}>🔗 {copied ? `✓ ${t("social.copied")}` : t("social.copy")}</button>
          <button type="button" role="menuitem" onClick={share} className={item}>↗ {t("social.share")}</button>
          <button type="button" role="menuitem" onClick={() => { setQr(true); setOpen(false); }} className={item}>▦ {t("social.qr")}</button>
        </div>
      )}
      {qr && <QrDialog url={url} storeName={storeName} storeSlug={storeSlug} onClose={() => setQr(false)} />}
    </li>
  );
}

function QrDialog({ url, storeName, storeSlug, onClose }: { url: string; storeName: string; storeSlug: string; onClose: () => void }) {
  const t = useT();
  const svg = useMemo(() => qrSvg(url, 240), [url]);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Download as a big PNG (sharp enough to print)
  const download = () => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = 1200;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, 1200, 1200);
      const a = document.createElement("a");
      a.href = c.toDataURL("image/png");
      a.download = `marzeneb-${storeSlug}-qr.png`;
      a.click();
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t("social.qr_title", { name: storeName })}>
      <button type="button" tabIndex={-1} aria-label={t("video.close")} onClick={onClose} className="absolute inset-0 h-full w-full cursor-default bg-black/60" />
      <div className="relative w-full max-w-xs rounded-3xl bg-white p-6 text-center shadow-2xl">
        <button ref={closeRef} type="button" onClick={onClose} aria-label={t("video.close")} className="absolute end-3 top-3 rounded-full p-1.5 text-xl leading-none text-slate-500 hover:bg-slate-100">✕</button>
        <p className="pe-6 text-base font-bold text-ink">{t("social.qr_title", { name: storeName })}</p>
        <div className="mx-auto mt-4 w-60" role="img" aria-label={url} dangerouslySetInnerHTML={{ __html: svg }} />
        <p className="mt-2 break-all text-xs text-slate-500" dir="ltr">{url}</p>
        <button type="button" onClick={download} className="mt-4 w-full rounded-full bg-brand-700 py-2.5 text-sm font-semibold text-white hover:bg-brand-600">
          ⬇ {t("social.qr_download")}
        </button>
      </div>
    </div>
  );
}
