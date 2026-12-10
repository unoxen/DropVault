# DropVault

DropVault is a limited-drop store for in-game offers with pooled and numbered stock, short-lived reservations, webhook-confirmed payments, and gift links, backed by PostgreSQL.

## Quick start

```bash
./scripts/bootstrap.sh
docker compose up --build
```

- Web / API: http://localhost:8080
- Payments mock: http://localhost:4000
- Test logins: added with the seed in step 2.

## Dev & debugging

Start Postgres in Docker, then run the apps on the host with live reload:

```bash
docker compose up -d postgres
pnpm dev
```

- API: http://localhost:3000 (Node inspector on `:9229`)
- Payments mock: http://localhost:4000 (Node inspector on `:9230`)
- Web (Vite dev server with `/api` proxy): http://localhost:5173

VS Code launch configurations in [`.vscode/launch.json`](.vscode/launch.json) cover launching the API (`tsx`), launching `payments-mock` (`tsx`), attaching to `:9229`, and debugging proof tests (`--inspect-brk`).
