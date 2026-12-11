// LEGAL PAGES — the privacy policy, terms and account-deletion pages that
// Google Play requires, and the deletion request sent to support.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DELETION_CONFIRM_WORD, LEGAL_OWNER, deletionSections, deletionTicket, isDeletionConfirmed, privacySections, termsSections,
} from "../app/modules/legal/legal";
import { GATEWAYS } from "../app/modules/payments/gateways";

const allText = (sections: ReturnType<typeof privacySections>) =>
  sections.flatMap((s) => [s.heading, ...s.paragraphs, ...(s.bullets ?? [])]).join("\n");

describe("legal pages are reachable", () => {
  const routes = readFileSync("app/routes.ts", "utf8");
  it.each(["privacy", "terms", "account-deletion"])("/%s is a public route", (path) => {
    expect(routes).toContain(`route("${path}", "routes/${path}.tsx")`);
  });

  it("the footer links to the real pages (not missing #anchors)", () => {
    const footer = readFileSync("app/components/SiteFooter.tsx", "utf8");
    expect(footer).toContain('href="/privacy"');
    expect(footer).toContain('href="/terms"');
    expect(footer).toContain('href="/account-deletion"');
    expect(footer).not.toContain("/help#terms");
    expect(footer).not.toContain("/help#privacy");
  });

  it("My account links to account deletion (Google Play asks for an in-app way)", () => {
    expect(readFileSync("app/routes/account.tsx", "utf8")).toContain('href="/account-deletion"');
  });
});

describe("legal text", () => {
  it("names every payment provider the code can use", () => {
    const text = allText(privacySections()).toLowerCase();
    for (const g of GATEWAYS) expect(text).toContain(g);
  });

  it("says card numbers are never stored", () => {
    expect(allText(privacySections())).toMatch(/never receives or stores your card number/);
  });

  it("points to the support form while no contact email is filled in", () => {
    if (LEGAL_OWNER.email) return;
    expect(allText(privacySections())).toContain("/help/contact");
    expect(allText(deletionSections())).toContain("/help/contact");
  });

  it("every section has a heading and some text", () => {
    for (const s of [...privacySections(), ...termsSections(), ...deletionSections()]) {
      expect(s.heading.trim()).not.toBe("");
      expect(s.paragraphs.length + (s.bullets?.length ?? 0)).toBeGreaterThan(0);
    }
  });
});

describe("account deletion request", () => {
  it("needs the confirmation word, in any letter case", () => {
    expect(isDeletionConfirmed(DELETION_CONFIRM_WORD)).toBe(true);
    expect(isDeletionConfirmed(" delete ")).toBe(true);
    expect(isDeletionConfirmed("")).toBe(false);
    expect(isDeletionConfirmed("yes")).toBe(false);
    expect(isDeletionConfirmed(null)).toBe(false);
  });

  it("fits the support ticket limits (subject 5–150, message 10–4,000), even with a long reason", () => {
    for (const reason of ["", "too many emails", "x".repeat(10_000)]) {
      const ticket = deletionTicket(reason);
      expect(ticket.category).toBe("account");
      expect(ticket.subject.length).toBeGreaterThanOrEqual(5);
      expect(ticket.subject.length).toBeLessThanOrEqual(150);
      expect(ticket.body.length).toBeGreaterThanOrEqual(10);
      expect(ticket.body.length).toBeLessThanOrEqual(4000);
    }
  });

  it("includes the reason only when one is given", () => {
    expect(deletionTicket("  ").body).not.toContain("Reason:");
    expect(deletionTicket("moving abroad").body).toContain("Reason: moving abroad");
  });
});
