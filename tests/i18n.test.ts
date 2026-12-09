// LANGUAGE RULES — every language has every phrase, and the pages work right-to-left.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "../app/i18n/messages/en";
import { am } from "../app/i18n/messages/am";
import { om } from "../app/i18n/messages/om";
import { ar } from "../app/i18n/messages/ar";
import { fr } from "../app/i18n/messages/fr";
import { isMessageKey, translate } from "../app/i18n/translate";
import { LOCALES } from "../app/i18n/locales";
import { getLocale } from "../app/modules/i18n/locale.server";
import { notificationTitle } from "../app/i18n/notification-title";
import { DISPUTE_REASONS, DISPUTE_STATUS, RESOLUTION } from "../app/modules/disputes/dispute-labels";
import { FAQ, TICKET_CATEGORIES, TICKET_STATUS } from "../app/modules/support/help-content";
import { disputeErrorText } from "../app/modules/disputes/disputes.server";
import { messageErrorText } from "../app/modules/messaging/messages.server";
import { readCheckoutForm, reviewErrorMessage } from "../app/modules/shop/orders.server";
import { readTicketForm, supportErrorText } from "../app/modules/support/support.server";

const OTHERS = { am, om, ar, fr } as Record<string, Record<string, string>>;
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("language files", () => {
  it.each(Object.keys(OTHERS))("%s has every English phrase, none empty", (lang) => {
    const dict = OTHERS[lang];
    const missing = Object.keys(en).filter((k) => !dict[k]?.trim());
    expect(missing, `missing in ${lang}`).toEqual([]);
  });

  it.each(Object.keys(OTHERS))("%s has no extra (unused) phrases", (lang) => {
    const extra = Object.keys(OTHERS[lang]).filter((k) => !(k in en));
    expect(extra).toEqual([]);
  });

  it.each(Object.keys(OTHERS))("%s keeps the same {placeholders} as English", (lang) => {
    const wrong = Object.entries(en)
      .filter(([k, text]) => OTHERS[lang][k] && placeholders(OTHERS[lang][k]).join() !== placeholders(text).join())
      .map(([k]) => k);
    expect(wrong).toEqual([]);
  });

  it("English phrases are not blank", () => {
    expect(Object.entries(en).filter(([, v]) => !v.trim())).toEqual([]);
  });

  it("fills in placeholders and falls back to English", () => {
    expect(translate("fr", "order.subtotal", { amount: "ETB 5.00" })).toBe("Sous-total ETB 5.00");
    expect(translate("en", "order.subtotal")).toBe("Subtotal {amount}");
  });
});

describe("choosing the language", () => {
  const req = (headers: Record<string, string>) => new Request("https://marzeneb.test/", { headers });
  it("uses the cookie first", () => {
    expect(getLocale(req({ Cookie: "a=1; marzeneb_lang=ar", "Accept-Language": "fr" }))).toBe("ar");
  });
  it("then the browser languages, best first", () => {
    expect(getLocale(req({ "Accept-Language": "de-DE,am;q=0.8,fr;q=0.9" }))).toBe("fr");
  });
  it("ignores unknown or forged values", () => {
    expect(getLocale(req({ Cookie: "marzeneb_lang=xx" }))).toBe("en");
    expect(getLocale(req({ Cookie: "marzeneb_lang=en<script>" }))).toBe("en");
    expect(getLocale(req({}))).toBe("en");
  });
  it("knows all 5 languages", () => {
    expect([...LOCALES]).toEqual(["en", "am", "om", "ar", "fr"]);
  });
});

describe("phrases built from database values exist", () => {
  const need = (keys: string[]) => expect(keys.filter((k) => !isMessageKey(k))).toEqual([]);

  it("order, seller-order, payment and timeline statuses", () => {
    need(["pending_payment", "paid", "cancelled"].map((s) => `ostatus.${s}`));
    const so = ["awaiting_payment", "paid", "processing", "shipped", "delivered", "completed", "cancelled"];
    need(so.map((s) => `sostatus.${s}`));
    need(so.map((s) => `timeline.${s}`));
    need(["initiated", "succeeded", "failed", "cancelled", "refund_requested", "refunded"].map((s) => `pstatus.${s}`));
    need(["buyer", "seller", "system", "admin"].map((s) => `who.${s}`));
    need(["paid", "failed", "cancelled", "unchanged", "error"].map((s) => `order.banner_${s}`));
  });

  it("disputes", () => {
    need(DISPUTE_REASONS.map((r) => `dreason.${r.value}`));
    need(Object.keys(DISPUTE_STATUS).map((s) => `dstatus.${s}`));
    need(Object.keys(RESOLUTION).map((s) => `dres.${s}`));
    need(["buyer", "seller", "staff", "system"].map((s) => `disp.who_${s}`));
  });

  it("help center", () => {
    need(TICKET_CATEGORIES.map((c) => `tcat.${c.value}`));
    need(Object.keys(TICKET_STATUS).map((s) => `tstatus.${s}`));
    for (const s of FAQ) {
      need([`faq.sec.${s.id}`]);
      for (let i = 1; i <= s.count; i++) need([`faq.${s.id}.${i}.q`, `faq.${s.id}.${i}.a`]);
      expect(isMessageKey(`faq.${s.id}.${s.count + 1}.q`), `faq.${s.id} has more answers than FAQ says`).toBe(false);
    }
  });

  it("every notification kind the database sends has a title", () => {
    const dir = join(process.cwd(), "supabase", "migrations");
    if (!existsSync(dir)) return; // migrations folder not present
    const sql = readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    const sent = new Set<string>();
    for (const m of sql.matchAll(/private\.notify\([^,]+,\s*'([a-z_]+)'/g)) sent.add(m[1]);
    // kinds chosen with "case when … then 'a' else 'b' end" inside notify(…)
    for (const m of sql.matchAll(/then '([a-z]+_[a-z_]+)' else '([a-z]+_[a-z_]+)' end,\s*\n?\s*case/g)) {
      sent.add(m[1]);
      sent.add(m[2]);
    }
    expect(sent.size).toBeGreaterThan(25);
    const missing = [...sent].filter((k) => {
      const title = notificationTitle(k, "🛒 New order MK-1 ⭐ New 5-star review your dispute friend");
      return !title || !isMessageKey(title.key);
    });
    expect(missing).toEqual([]);
  });
});

describe("server messages are phrase keys (so pages can translate them)", () => {
  const isKey = (v: string | undefined) => v === undefined || isMessageKey(v);

  it("messages, reviews, tickets and checkout", () => {
    for (const code of ["ACCOUNT_SUSPENDED", "BLOCKED", "TOO_MANY_MESSAGES", "INVALID_MESSAGE", "INVALID_ATTACHMENT", "TOO_MANY_REPORTS", "OWN_STORE", "???"]) {
      expect(isKey(messageErrorText(code)), code).toBe(true);
    }
    for (const code of ["NOT_COMPLETED", "INVALID_RATING", "COMMENT_TOO_LONG", "???"]) {
      expect(isKey(reviewErrorMessage(code)), code).toBe(true);
    }
    const ticket = readTicketForm(new FormData());
    expect(Object.values(ticket.errors).every(isKey)).toBe(true);
    const f = new FormData();
    f.set("note", "x".repeat(301));
    const checkout = readCheckoutForm(f, true);
    expect(Object.keys(checkout.errors).length).toBeGreaterThan(3);
    expect(Object.values(checkout.errors).every(isKey), JSON.stringify(checkout.errors)).toBe(true);
  });

  it("dispute and ticket errors come out translated", () => {
    const fr = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate("fr", k, v);
    expect(disputeErrorText("REFUND_TOO_LARGE:150000", fr)).toBe("Le maximum remboursable est de 1,500.00 ETB.");
    expect(supportErrorText("TICKET_CLOSED", fr)).toContain("30 jours");
    expect(disputeErrorText("SOMETHING_NEW")).toBe(en["common.try_again"]);
  });
});

describe("pages work right-to-left (Arabic)", () => {
  // Pages buyers see in every language. Use ms-/me-/ps-/pe-/start-/end-/text-start/text-end instead.
  const FILES = [
    "routes/home.tsx", "routes/search.tsx", "routes/department.tsx", "routes/category.tsx", "routes/store.tsx",
    "routes/listing.tsx", "routes/cart.tsx", "routes/wishlist.tsx", "routes/checkout.tsx", "routes/orders.tsx",
    "routes/order.tsx", "routes/pay.mock.tsx", "routes/messages.tsx", "routes/messages.thread.tsx",
    "routes/notifications.tsx", "routes/disputes.tsx", "routes/disputes.new.tsx", "routes/disputes.thread.tsx",
    "routes/help.tsx", "routes/help.contact.tsx", "routes/help.tickets.tsx", "routes/help.ticket.tsx",
    "routes/login.tsx", "routes/signup.tsx",
    "components/SiteHeader.tsx", "components/SiteFooter.tsx", "components/CategoryNav.tsx", "components/AuthShell.tsx",
    "components/ProductCard.tsx", "components/ServiceCard.tsx", "components/SearchFilters.tsx", "components/BuyBox.tsx",
    "components/ListingGallery.tsx", "components/ReviewList.tsx", "components/OrderTimeline.tsx",
    "components/TicketThread.tsx", "components/InstallApp.tsx", "components/SponsoredStrip.tsx", "components/StarInput.tsx",
    "components/Slideshow.tsx", "components/ProductRow.tsx", "components/CategoryFilters.tsx", "components/DashboardShell.tsx", "components/DashboardWidgets.tsx", "routes/home.tsx", "routes/category.tsx",
  ];
  const LEFT_RIGHT = /(?<![\w-])(-?(?:ml|mr|pl|pr|left|right)-[\w[]|text-(?:left|right)\b|rounded-(?:bl|br|tl|tr|l|r)(?:-|\b)|border-(?:l|r)(?:-\d|\b(?!-)))/;

  it.each(FILES)("%s uses start/end, not left/right", (file) => {
    const path = join(process.cwd(), "app", file);
    const lines = readFileSync(path, "utf8").split("\n");
    const bad = lines.map((line, i) => [i + 1, line.match(LEFT_RIGHT)?.[0]] as const).filter(([, m]) => m);
    expect(bad.map(([n, m]) => `line ${n}: ${m}`)).toEqual([]);
  });
});
