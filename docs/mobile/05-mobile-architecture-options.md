# 05 — Mobile architecture options

## What the repository tells us

These facts from the audit decide the choice:

1. **Everything is TypeScript and React.** 34,000 lines of TS/TSX, React 19, strict TypeScript.
2. **The backend is Supabase with rules in the database.** The website already uses `@supabase/supabase-js`; the same queries and RPC calls work unchanged in a JavaScript mobile app. 186 RPCs, RLS everywhere.
3. **About 30 modules are plain TypeScript** with no browser or Cloudflare code: `money.ts`, `format.ts`, `auth/validation.ts`, `catalog/listing-form.ts`, `store-form.ts`, `category-filters.ts`, `delivery/delivery.ts`, `payments/settings.ts`, `shop/fulfillment.ts`, `coupon-form.ts`, `disputes/dispute-labels.ts`, `videos/videos.ts`, `stores/social.ts`, `support/help-content.ts`, `design/design.ts` and others.
4. **Translations are TypeScript objects**: 5 languages × about 1,140 keys (5,700 lines), including Arabic right-to-left. They can be imported as they are.
5. **The brand is defined as tokens** (`app/app.css`: teal and gold scales, cream, ink) and in `docs/BRAND.md`.
6. **The owner works on Windows** (`README.md`: Windows 10/11, PowerShell, `C:\dev\merkeb-marketplace`). iOS apps are normally built on a Mac.
7. **There is no Edge Function or API layer**; server-only work (payments, AI assistant) lives in the Cloudflare Worker.
8. **An Android TWA (`com.marzeneb.app`) already exists**, made with PWABuilder.
9. Website video players are YouTube/TikTok/Facebook/Snapchat embeds; maps use Leaflet + OpenStreetMap.

## Option A — React Native with Expo (recommended)

Expo SDK 58 (released 15 October 2026, React Native 0.88), TypeScript, Expo Router, EAS Build.

| For | Against |
|---|---|
| Same language as the website: TypeScript and React | Performance is good for a marketplace, but very heavy custom animations are easier in Flutter |
| `@supabase/supabase-js` works the same; queries and RPC calls can be copied from `app/modules/*.server.ts` | Some web components (Leaflet, Tailwind classes) must be rewritten as native components |
| The 30 plain TS modules and all 5 translation files can be shared, so business wording and validation stay identical | Two UI codebases (web React DOM + native) still exist |
| Expo Router uses file-based routes like React Router: familiar structure | |
| **EAS Build makes iOS builds in the cloud, so the owner does not need a Mac** | EAS has free-tier limits; paid plan for many builds |
| Over-the-air updates (EAS Update) for quick fixes | Store rules limit what OTA updates may change |
| `expo-secure-store`, `expo-notifications`, `expo-location`, `expo-image-manipulator`, `expo-web-browser`, deep linking all built in | |
| Arabic RTL supported (`I18nManager`) | RTL switch needs an app restart |
| Supabase documents Expo officially | |

## Option B — Flutter

Dart, `supabase_flutter`.

| For | Against |
|---|---|
| Very smooth UI and one rendering engine on every phone | **Everything must be rewritten in Dart**: no reuse of the 30 TS modules or the 5,700 lines of translations (they would need converting to ARB files and kept in sync by hand) |
| Good official Supabase client | Two languages to maintain (TypeScript web, Dart app); every rule change happens twice |
| Strong tooling | iOS builds need a Mac or a paid CI (Codemagic etc.); the owner is on Windows |
| | Nothing in the repository uses Dart today |

## Option C — Keep the PWA / PWABuilder TWA only

| For | Against |
|---|---|
| Already exists, no new code | Not available on the iOS App Store as an app |
| | No reliable push notifications on iOS, no background location for couriers, limited camera and file handling |
| | Feels like a website; the brief asks for a professional native app |

## Option D — Capacitor wrapper around the website

| For | Against |
|---|---|
| Reuses the website UI | The website is server-rendered on Cloudflare; the app would be a WebView of the live site with the same limits as option C |
| | Apple often rejects apps that are mostly a website |

## Comparison

| Criterion (weight) | Expo | Flutter | PWA/TWA | Capacitor |
|---|---|---|---|---|
| Reuse of existing code and translations (high) | ✅ high | ❌ none | ✅ full | ✅ full |
| Same language as the website (high) | ✅ | ❌ | ✅ | ✅ |
| iOS builds from Windows (high) | ✅ EAS | ⚠️ needs Mac/CI | – | ⚠️ needs Mac |
| Native features: push, GPS, camera, secure storage (high) | ✅ | ✅ | ❌ | ⚠️ |
| App Store acceptance (high) | ✅ | ✅ | ❌ | ⚠️ |
| Performance (medium) | ✅ good | ✅ best | ⚠️ | ⚠️ |
| One person can maintain it (high) | ✅ | ⚠️ two languages | ✅ | ✅ |

## Recommended architecture (Expo)

```
           Marzeneb mobile app (Expo, TypeScript)
   screens (Expo Router) · components · design tokens · i18n
                     │
     shared TS (copied or shared package): money, format, validation,
     forms, delivery maths, translations, labels
                     │
     ┌───────────────┼──────────────────────────┐
     ▼               ▼                          ▼
 Supabase Auth   Supabase tables + RPCs     Cloudflare Worker (existing)
 (secure store,  (same RLS as the website)  /pay/* in an in-app browser
  PKCE, deep                                  /api/assistant
  links)         Supabase Storage            new small endpoints later:
                 (resize on device first)    push sender, account deletion
```

Key rules:
1. The app talks to the **same Supabase project** with the publishable key and the user's session.
2. Reads: named columns. Writes: the existing RPCs.
3. Payments, AI assistant and anything with a secret go through the Worker.
4. Shared code: start by **copying** the plain TS modules into the app's `src/shared/` with a note of their source, later, if keeping copies in step becomes a burden, publish them as a small private package. (Moving them now would change the website, which this phase forbids.)
5. The app lives in its **own private repository** (your Prompt 15), with its own `package.json` and CI, so the website's build and CI are untouched. Shared TypeScript modules and translations are copied in with a note of the website commit they came from, plus a check that flags when the website's copy changes.

## Recommendation in simple words

**Use React Native with Expo.**

Your website is written in TypeScript and React, and nearly all of your marketplace rules live inside Supabase. Expo lets the app speak the same language and use the same Supabase library, so the app can call exactly the same database functions the website calls, and reuse your translations in all five languages and many of your helper files without retyping them. Flutter would mean rewriting all of that in a different language (Dart) and keeping two copies in step forever. Expo can also build the iPhone version in the cloud, which matters because you work on Windows and iPhone apps normally need a Mac. Flutter is a good tool, but nothing in your repository points to it, and everything points to TypeScript.

## Sources

- [Expo SDK 58 changelog](https://expo.dev/changelog/sdk-58) (release date and React Native version)
- [Expo guide: Using Supabase](https://docs.expo.dev/guides/using-supabase/)
- [supabase-flutter v3 changelog](https://supabase.com/changelog/supabase-flutter-v3)
