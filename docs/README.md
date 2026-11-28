# Merkeb Marketplace

Merkeb is a multi-vendor marketplace for **physical products, digital products, and services**.
Initial market: **Ethiopia (nationwide)**, primary currency **ETB**. International visitors can browse.

> ⚠️ **PROTOTYPE ONLY** — All payments are simulated (mock provider). No real money, no real card data,
> no real identity documents. All data is synthetic test data.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React + TypeScript |
| Framework | React Router (framework mode) + Vite |
| Styling | Tailwind CSS |
| Database | Supabase PostgreSQL (from Phase 3) |
| Authentication | Supabase Auth (from Phase 3) |
| File storage | Supabase Storage (prototype) → Cloudflare R2 (future) |
| Hosting | Cloudflare Workers |
| Source control | GitHub (private) |
| Testing | Vitest + Playwright (from Phase 11) |

---

## Requirements

- Windows 10/11 with PowerShell
- Node.js 26 LTS
- Git
- Visual Studio Code

---

## Run locally

```powershell
cd C:\dev\merkeb-marketplace
npm install        # only needed the first time or after dependencies change
npm run dev        # start the development server
```

Open **http://localhost:5173** in your browser. Press **Ctrl + C** in PowerShell to stop.

### Other commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start local development server |
| `npm run build` | Build the production version |
| `npm run typecheck` | Check TypeScript for errors |
| `npm run cf-typegen` | Regenerate Cloudflare environment types |

---

## Project structure

```
merkeb-marketplace/
├── app/                 # Website code (routes, components, styles)
│   ├── routes/          # One file per page
│   └── root.tsx         # App shell (HTML layout)
├── workers/             # Cloudflare Worker entry point (server)
├── public/              # Static files (icons, images)
├── docs/                # Project documentation
│   ├── ARCHITECTURE.md
│   ├── FEATURE-CHECKLIST.md
│   ├── DEVELOPMENT-RULES.md
│   └── PROGRESS-LOG.md
├── package.json
└── wrangler.jsonc       # Cloudflare configuration
```

---

## Secrets

Secrets are **never** committed to Git. They go in `.dev.vars` (local) or Cloudflare/Supabase dashboards (deployed).
`.env`, `.env.*`, `.dev.vars` are listed in `.gitignore`. A safe template will be kept in `.env.example`.

---

## Save your work (weekly Git routine)

```powershell
git add .
git commit -m "Describe what changed"
git push
```

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Feature checklist](docs/FEATURE-CHECKLIST.md)
- [Development rules](docs/DEVELOPMENT-RULES.md)
- [Progress log](docs/PROGRESS-LOG.md)
