# Merkeb — Development Rules

## Golden rules
1. One major task at a time.
2. Inspect the current project before changing files.
3. Understand the purpose of every change before accepting it.
4. Run the app after each feature (`npm run dev`).
5. Test before moving to the next phase.
6. Save working code to GitHub (`git add .` → `git commit -m "..."` → `git push`).
7. Never expose passwords, private keys, service-role keys, or payment credentials.
8. Never invent payment API endpoints.
9. Never activate live payments during the prototype.
10. Do not start a new major feature while critical bugs are unresolved.

## Safety rules for the prototype
- Mock payments only. No real money moves.
- Never store card numbers or security codes.
- Never upload real identity documents.
- Use synthetic (fake) test data only.

## Code rules
- TypeScript everywhere; avoid `any`.
- Small, reusable components — no giant files.
- Business logic in `app/modules/*`, not in UI components.
- Money: integer minor units + currency code. No floating point.
- Validate all input on the server. Never trust prices or stock sent from the browser.
- Admin-configurable rules are stored as settings, not hard-coded.
- Add only the libraries we actually need. Check official docs and compatibility first.
- Optimize for slow mobile internet: small images, few dependencies.

## Secrets
- Local secrets go in `.dev.vars` (ignored by Git).
- Never paste secret keys into chat, screenshots, or commits.
- If a secret is ever committed by mistake: rotate (replace) the key immediately.

## Git
- Commit after every working change, with a clear message.
- Check `git status` before committing — `node_modules`, `.env`, `.dev.vars` must never appear.

## Before any significant change, answer:
1. What will change?
2. Why is it necessary?
3. Which files are affected?
4. How will I test it?
5. What could go wrong?
