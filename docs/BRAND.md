# Merkeb — Brand Guide (Direction A: Teal and Gold)

## Idea
"Merkeb" means ship. The logo is a ship whose gold sails form the letter **M**:
a vessel carrying goods safely from sellers to buyers.

## Logo files
| File | Use |
|---|---|
| `app/components/Logo.tsx` | Logo inside the website (`<Logo />`, `<Logo variant="white" />`, `<LogoMark />`) |
| `public/merkeb-icon.svg` | Browser tab icon / app icon |
| `public/brand/merkeb-logo.svg` | Full logo on light backgrounds (social media, documents) |
| `public/brand/merkeb-logo-white.svg` | Full logo on dark backgrounds |

Wordmark: lowercase **merkeb**, Inter Bold.
Do not stretch, rotate, recolor, or add effects to the logo.

## Colors
| Name | Hex | Tailwind | Use |
|---|---|---|---|
| Deep teal | `#0F4C4A` | `brand-700` | Primary: header buttons, hero, links |
| Gold | `#D4A017` | `gold-400` | Accent: highlights, search button, CTAs (dark text on it) |
| Cream | `#F7F4EC` | `cream` | Page background |
| Ink | `#1F2933` | `ink` | Main text |

Full scales: `brand-50` … `brand-950`, `gold-50` … `gold-900` (see `app/app.css`).

### Accessibility rules
- White text on `brand-600` or darker ✅
- Ink (dark) text on `gold-400` ✅ — **never white text on gold**
- Gold **text** on white/cream must be `gold-700` or darker
- Always provide visible focus styles on interactive elements

## Typography
- **Inter** for Latin scripts (English, Afaan Oromoo, French)
- **Noto Sans Ethiopic** fallback for Amharic (loaded in Phase 10)
- Arabic font + right-to-left layout added in Phase 10
- Headings: bold, tight tracking. Body: regular, relaxed line height.

## Shapes
- Buttons and search: fully rounded (`rounded-full`)
- Cards: `rounded-2xl`, thin `brand-100` border, lift on hover

## Voice
Clear, warm, trustworthy. Short sentences. No hype.
