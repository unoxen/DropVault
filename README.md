# DropVault

DropVault is a limited-drop store for in-game offers with pooled and numbered stock, short-lived reservations, webhook-confirmed payments, and gift links, backed by PostgreSQL.

## Quick start

```bash
./scripts/bootstrap.sh
docker compose up --build
```

- Web / API: http://localhost:8080
- Payments mock: http://localhost:4000

### Seeded test accounts

| Username  | Display name   | Role     | Password     |
| --------- | -------------- | -------- | ------------ |
| `admin`   | Vault Operator | `admin`  | `admin1234`  |
| `player1` | Aria Vance     | `player` | `player1234` |
| `player2` | Kai Mercer     | `player` | `player1234` |
| `player3` | Nova Lin       | `player` | `player1234` |
| `player4` | Rook Sterling  | `player` | `player1234` |
| `player5` | Zara Kestrel   | `player` | `player1234` |

Re-seed (wipes and regenerates relative-time drops; refused when `APP_ENV=production`):

```bash
docker compose exec api node apps/api/dist/seed.js --reset
# or on host:
pnpm seed -- --reset
```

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
