# Deploying on Render + Cloudflare Workers + MongoDB Atlas

The concrete host wiring for [deployment.md](deployment.md). Everything in that document still applies: the release procedure,
health checks, least-privilege database users and the verification script.

| Part               | Where                                                                    | Defined in                                                         |
| ------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Code, CI, releases | GitHub, one monorepo                                                     | `.github/workflows/ci.yml`, `release.yml`                          |
| API                | Render web service, Node runtime, region **Singapore**                   | `render.yaml` (Blueprint)                                          |
| Database step      | Render `preDeployCommand`, before new code takes traffic                 | `render.yaml`                                                      |
| Web app            | Cloudflare Workers static assets (`apps/web/dist`)                       | `apps/web/wrangler.jsonc`, `release.yml` → `wrangler deploy --env` |
| Database           | MongoDB Atlas, AWS **Singapore** (ap-southeast-1)                        | —                                                                  |
| Animal photos      | Cloudflare R2, public custom domain (`PHOTO_STORAGE=r2`)                 | API env `R2_*`, web `WEB_MEDIA_HOSTS`                              |
| Video              | Cloudflare Stream, or `VIDEO_PROVIDER=none` (video off) until subscribed | API env `CLOUDFLARE_*`, `VIDEO_WEBHOOK_SECRET`                     |
| Worker             | Not deployed (skeleton, no queue yet)                                    | —                                                                  |

Each environment (staging, production) has its own Render service, web Worker, Atlas database and secrets.

## 1. GitHub

1. Create a **private** repository, then push this folder as one repository. Do not split web and API: they share
   `packages/*` and the lockfile. `.gitignore` already excludes `.env*` (except `.env.example`). Before the first push, check
   that `git status` lists no `.env` file.
2. Create the Environments **staging** and **production** (Settings → Environments). On production, add required reviewers.
3. Set these on **each** Environment:

| Kind     | Name                     | Value                                                                                          |
| -------- | ------------------------ | ---------------------------------------------------------------------------------------------- |
| variable | `DEPLOY_ENABLED`         | `true`                                                                                         |
| variable | `API_BASE_URL`           | Public API origin, e.g. `https://api.example.com`. It is built into the web app.               |
| variable | `WEB_BASE_URL`           | Web origin, e.g. `https://app.example.com`                                                     |
| variable | `WEB_MEDIA_HOSTS`        | e.g. `https://*.cloudflarestream.com,https://photos.example.com` (include the R2 photo domain) |
| variable | `CLOUDFLARE_ACCOUNT_ID`  | Cloudflare account id                                                                          |
| secret   | `RENDER_DEPLOY_HOOK_URL` | The service's deploy hook (Render → service → Settings → Deploy Hook)                          |
| secret   | `CLOUDFLARE_API_TOKEN`   | API token with **Account → Workers Scripts → Edit** only                                       |

`DB_RELEASE_FROM_CI` stays unset. The database step runs on Render (see §4). If you set it to `true` (only for a runner whose
egress IP Atlas allows), also set the variable `EXPECTED_DB_NAME` to that environment's database name, like `FARMPLUS_DB_NAME` on
Render: the workflow passes it to `--confirm-db`, so a migration secret that points at another database is refused.

## 2. MongoDB Atlas

1. Create a project. Create the clusters on **AWS / Singapore (ap-southeast-1)**, in the same region as Render:
   - production: M10 or larger, which has continuous backup;
   - staging: a separate cluster or database (M0 is enough).
2. In each environment's database, create two users, scoped to that database only (see deployment.md, "Database access"):
   - `farmplus_app`: `readWrite`. Its URI is `MONGODB_URI`.
   - `farmplus_migrate`: `readWrite`. Its URI is `MONGODB_URI_MIGRATIONS`.
3. Under **Network Access**, add only Render's outbound IPs (Render → service → Connect → Outbound). Never add `0.0.0.0/0`.
4. Never copy production data into staging, and never seed mockup data into these databases.

## 3. Cloudflare R2 (animal photos)

Photos uploaded from a device go through the API, which checks the size (3 MB) and the real image type. The API then
writes them to R2, where they are served from the bucket's public domain under a random 192-bit key. Photos stored in
MongoDB before the switch keep working from `/api/v1/animal-photos/<key>`.

1. R2 → **Create bucket**: `farmplus-photos-staging` and `farmplus-photos`, with location hint **Asia-Pacific**.
2. For each bucket, go to Settings → **Custom Domains** and add `photos.staging.example.com` / `photos.example.com`.
   The domain must be on a zone in the same Cloudflare account. Leave the `r2.dev` public URL **disabled**.
3. R2 → **Manage API tokens → Create API token**, one per environment:
   - permission **Object Read & Write**;
   - **only that environment's bucket**.

   Put the Access Key ID and Secret Access Key into the Render service as `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`.

4. Add the photo domain to `WEB_MEDIA_HOSTS` in the GitHub Environment (§1), so the web CSP allows the images.

Notes:

- The bucket is public by key: anyone holding a photo URL can open it. This is the same model as before; URLs are only
  shown to farm members.
- After a photo is deleted, the edge cache may keep serving it for up to a day (`Cache-Control: max-age=86400`).

## 4. Render (API)

1. Render → **New → Blueprint**, then select the repository. Render reads `render.yaml` and creates `farmplus-api-staging` and
   `farmplus-api`. To start without staging, delete that service from the file first.
2. Render asks for every `sync: false` value. Templates are in `deploy/env/{staging,production}.env.example`.
   - Generate `JWT_ACCESS_SECRET` with `openssl rand -base64 48`.
   - Generate `MFA_ENCRYPTION_KEY` with `openssl rand -base64 32`.
   - Use different values for each environment. Keep `MFA_ENCRYPTION_KEY` in a password manager: losing it locks admins
     out of MFA.
   - Set `FARMPLUS_DB_NAME` to the database name in the URI. The migration step refuses to run against any other database.
3. Add a custom domain (e.g. `api.example.com`) to each service. Render manages the TLS certificate.
4. Copy each service's **Deploy Hook** into the matching GitHub Environment secret.
5. Create the first admin from the service's **Shell**. `read -s` keeps the password out of shell history:

   ```bash
   cd services/api
   read -rs BOOTSTRAP_ADMIN_PASSWORD && export BOOTSTRAP_ADMIN_PASSWORD
   npx tsx src/scripts/create-super-admin.ts --email <admin email> --name "<name>"
   unset BOOTSTRAP_ADMIN_PASSWORD
   ```

How a deploy runs:

1. Render builds the requested commit.
2. `preDeployCommand` creates missing indexes and runs pending migrations as `farmplus_migrate`. If it fails, the old
   version keeps serving.
3. Render starts the new instance, waits for `/ready`, switches traffic and sends SIGTERM to the old instance (graceful
   drain).

`autoDeploy` is off, so a push to `main` deploys nothing. Releases go through the workflow.

## 5. Cloudflare Workers (web)

The web app is a **Workers static-assets** project. Its only Worker script handles `/api/*`. It is not a Pages project: Cloudflare is
folding Pages into Workers, and accounts in that migration can no longer create Pages projects.

- **Config:** `apps/web/wrangler.jsonc` defines `farmplus-web-staging` and `farmplus-web`.
- **Headers:** `dist/_headers` (CSP, HSTS, caching) applies as it did on Pages.
- **SPA fallback:** it comes from `not_found_handling`. The release removes `dist/_redirects`.
- **`/api/*` on the web host:** `assets.run_worker_first: ["/api/*"]` sends only these paths to
  `apps/web/worker/api-not-found.mjs`, which answers `404` JSON in the API's error shape (`no-store`). The API has its
  own host, so such a request is a client bug (for example a relative media URL). Without the script, the SPA fallback
  would answer it with `index.html` and `200`. Every other path is served from the assets and never runs the script.
- **Shared post previews (`/community/posts/*`):** also run the script (`worker/index.mjs` → `worker/og.mjs`). It
  serves `index.html` with Open Graph / Twitter tags for the post, read from the API's public read
  (`GET /api/v1/posts/:id/public`) at `API_ORIGIN`. The release passes `--var API_ORIGIN:<vars.API_BASE_URL>`, so no
  new variable is needed. A post that is not public, or an API that does not answer within 2.5 s, gets the generic
  FARM+ tags. `_headers` is **not** applied to responses a Worker builds, so the build also writes
  `dist/_worker-headers.json` (the same `/*` security headers, kept off the site by `dist/.assetsignore`) and the script
  sets them itself. Check after a release:
  `curl -sI -A facebookexternalhit/1.1 <web>/community/posts/<public id>` shows `content-security-policy`, and
  `curl -s … | grep og:` shows the post's tags.

1. Nothing has to be created by hand. The first `wrangler deploy --env <env>` creates the Worker. To create it ahead of
   time (so that you know its URL for `CORS_ORIGINS`), deploy any one-file folder:

   ```bash
   cd apps/web && npx wrangler deploy --env staging --assets <folder with an index.html>
   ```

   The URL is `https://farmplus-web-staging.<account-subdomain>.workers.dev`.

2. Optional: add custom domains (Worker → Settings → Domains & Routes), e.g. `app.example.com`.
3. Put the web URL in the API's `CORS_ORIGINS` and in the GitHub `WEB_BASE_URL`, exactly as the browser shows it.

## 6. Releasing

Actions → **Release** → environment + tag. The workflow:

1. checks the release gate: CI succeeded for the commit; production takes only a `vMAJOR.MINOR.PATCH` tag that already had a
   successful staging release (deployment.md, "Release procedure");
2. builds and tests once;
3. triggers Render with `ref=<commit>` and waits until `GET /health` reports that commit;
4. deploys the web build to its Worker (`wrangler deploy --env <environment>`);
5. runs `scripts/ops/verify-deployment.mjs`.

Release to staging first, then the same tag to production (deployment.md, "Release procedure"). Before a production release
that contains a migration, take an Atlas on-demand snapshot.

**Rollback.**

- API: Render → service → Deploys → **Rollback** to a previous deploy. Migrations are forward-only and backward compatible
  (expand → migrate → contract), so the previous code runs on the migrated database.
- Web: Workers & Pages → the web Worker → Deployments → **Rollback**, or `npx wrangler rollback --env <env>` in `apps/web`.

See [rollback-incident.md](rollback-incident.md).

## Not verified yet

The configuration was written without Render, Cloudflare or GitHub accounts. On the first staging release, confirm:

- **Pinned deploys.** The deploy hook honours `ref` and builds that commit. If it does not, the "wait until live" step
  times out instead of passing silently.
- **`TRUST_PROXY=1`.** It gives the real client IP behind Render's proxy. Check that the rate limit keys on different
  clients, not on one proxy IP.
- **Socket.IO.** Chat connects over `wss://` through Render and the web CSP.
- **R2 photos.** Upload a photo to an animal on staging. Check that:
  - the photo shows on the web and in the mobile app;
  - the photo's URL is on the photo domain;
  - deleting the photo removes the object from the bucket.
- **Clean run.** `verify-deployment.mjs` passes in full.
