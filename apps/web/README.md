# Decisionate Web

Next.js frontend for Decisionate.

See [Maintaining shared workflows](../../docs/maintaining-workflows.md) before changing dashboard calculations, decision editing or shared application state.

## Local Setup

Copy the example environment file and adjust values if needed:

```bash
cp .env.example .env.local
```

Run the development server:

```bash
npm run dev
```

Open http://localhost:3000.

For provider-neutral deployment and migration, use the portable container and
configuration runbook in `docs/provider-migration.md`. The web container is
`apps/web/Dockerfile`; the API container is `apps/api/Dockerfile`.

## Environment

`NEXT_PUBLIC_API_URL` points the web app at the API. It defaults in code to `http://localhost:8000`, but deployed environments should set it explicitly.

`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` configures the Clerk browser client. Set it to the publishable key for the deployed Clerk instance. When using `apps/web/Dockerfile`, pass this value as a build argument because public Next.js environment variables are embedded during `next build`.

`NEXT_PUBLIC_ENABLE_API_BEARER_AUTH` enables the legacy global-Clerk fallback for bearer tokens when set to `true`. The normal browser flow registers Clerk's `getToken()` provider automatically, so authenticated requests include a bearer token without relying on this flag. Keep the flag `false` for local header-based development unless the API has Clerk JWT verification configured.

The web image accepts these build arguments:

```bash
docker build \
  --build-arg NEXT_PUBLIC_API_URL=https://api.example.com \
  --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_... \
  --build-arg NEXT_PUBLIC_ENABLE_API_BEARER_AUTH=true \
  -t decisionate-web apps/web
```

For shared dashboard links to work in deployment, the API must also allow the deployed web origin in `CORS_ALLOWED_ORIGINS`.

## Browser regression tests

Run `npx playwright-core install chromium`, then `npm run test:browser`.
The decision browser fixture mounts the real decision page in Chromium with
test workspace and API responses. It does not require Clerk credentials or a
real database.
