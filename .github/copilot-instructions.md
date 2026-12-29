# Copilot instructions — Sugar Daddy

Editorial men's health and wellness publication: homepage, section catalog, articles and issues, and the Inner Circle newsletter sign-up (the main conversion). Spec: `README.md`; folder ownership and integrations: `DEVELOPMENT.md`; editorial rules: `editorial-standards/`.

Follow the [repository agent contract](../AGENT-CONTRACT.md) for review, verification and privacy rules.

## Stack
- Vanilla JavaScript + Vite — no UI framework. Deployed to Cloudflare (`cloudflare.config.ts`, `@cloudflare/vite-plugin`).
- Design tokens in `tokens/tokens.css` are the source of truth. Use tokens, not literal colors or sizes.
- Content from Sanity (`@sanity/client`); the Studio lives in `studio/` with its own lockfile.
- Lint/format: Biome. Tests: Playwright, plus `node --test` for scripts.

## Commands (Node 24)
- `npm run dev`, `npm run build`
- `npm run check` — Biome + secret scan + editorial + newsletter + Playwright. Run before finishing.
- `npm run format`, `npm run smoke:routes`, `npm run perf:check`
- First time: `npx playwright install chromium webkit`

## Conventions
- Never commit secrets; `npm run check:secrets` enforces it. Config comes from env (`.env.example`).
- Sign-up stays disabled unless an endpoint or explicit demo mode is configured. Don't fake success.
- Voice is direct, a little wry, never preachy. The audience is men of about 30–60.
- Keep the sign-up modal framework-free and accessible (focus trap, validation, error/success states).
