# Deploy

## Frontend — Cloudflare Pages (project: `skooldee`, direct-upload)

⚠️ **NEVER run `wrangler pages deploy .`** — that uploads the whole repo root,
which publicly exposed `/server/src/*` (the API source). Always deploy the
**built** `dist/` directory, which contains only public frontend files.

```bash
# one-time: install build deps (Babel for the JSX precompile)
cd scripts && npm install && cd ..

# from repo root
node scripts/build-pages.mjs        # assembles ./dist (allow-list only) + precompiles JSX
npx wrangler pages deploy dist --project-name skooldee --branch=master
```

The build also **precompiles all `text/babel` JSX** (app.html + demo.html) into
`assets/app.build.js?v=<hash>` and strips babel-standalone from the deployed
pages — production loads no Babel and compiles nothing in the browser. Local
dev is unchanged: the source pages still use Babel standalone, so editing a
`.jsx` file needs no build step when previewing the repo root.

`scripts/build-pages.mjs` copies only: every root `*.html`, `assets/`,
`functions/`, `screenshots/`, `_headers`, `_redirects`, `favicon.svg`,
`robots.txt`, `sitemap.xml`. Anything else (incl. `server/`, `scripts/`, fonts,
`*.pdf`, `*.zip`, `*.py`) is **excluded by default**. Add new public assets to the
allow-list in that script.

`_redirects` also hard-blocks `/server/*` and `/scripts/*` → `404.html` (404) as
defence-in-depth.

> This is a **direct-upload** Pages project (Git provider: No), so there is **no
> "Root directory / Build settings" in the dashboard** to change — exclusion is
> controlled entirely by which directory you pass to `wrangler pages deploy`.

### Purging the CDN cache (after a security-sensitive change)

A new deployment does **not** purge already-cached responses on the custom
domain (`skooldee.com`). To clear stale cache immediately:

Cloudflare dashboard → **skooldee.com** zone → **Caching** → **Configuration** →
**Purge Everything** (or *Custom Purge* → by URL for specific paths).
Otherwise cached entries expire on their own within ~4 hours (`max-age=14400`).

## Backend — Railway (project: `skooldee-api`)

```bash
cd server
railway up --detach
```

Run from `server/`, **never the repo root** — there is no root `package.json`, so
`railway up` at root builds the wrong thing. Config is in `server/railway.toml`
(startCommand `node src/index.js`, healthcheck `/api/health`). Build+deploy takes
~1–2 min. The schema auto-migrates on boot (`index.js` calls `initSchema()`), so
column additions in `db.js` need no manual migrate step.

> ⚠️ **Order trap:** after `cd server && railway up`, the shell is still inside
> `server/`. If you then deploy the frontend from there, `wrangler` uploads
> `server/` to Cloudflare and kills the www→apex redirect. Always `cd` back to the
> repo root before the frontend deploy.

## Verifying a deploy landed

- **Backend:** `railway status` should read `● Online` with no "Building/Deploying"
  suffix, then `curl -s https://skooldee-api-production.up.railway.app/api/health`
  → `{"ok":true,...}`. For a behavioural check, hit a route only the new code has.
- **Frontend:** `curl -sL https://skooldee.com/<page>` and grep for the new markup.
  A new deployment does **not** purge already-cached responses on the custom domain
  — see "Purging the CDN cache" above if you need the change live immediately.

Both layers are **manual** — `git push` deploys nothing on its own.
