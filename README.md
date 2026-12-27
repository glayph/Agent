# Miki

Miki is a local-first autonomous AI agent with a web dashboard.

## Requirements

- Node.js 22.19 or newer
- npm 10 or newer

## Fastest path

From the project root:

```bash
npm run quickstart
```

On a first run, this installs dependencies, builds all workspaces, and starts the dashboard. Open <http://localhost:3000>.

## Step-by-step

Install dependencies and create all build artifacts:

```bash
npm run setup
```

Start the dashboard and gateway:

```bash
npm run dev
```

Check the installation and running gateway:

```bash
npm run doctor
```

Create a production-style build without starting the server:

```bash
npm run build:all
```

The build order is handled automatically: config, memory, core, gateway, frontend, and CLI.

## First-time dashboard setup

When the dashboard opens for the first time, create a password with at least 8 characters. The default session policy does not automatically revoke active dashboard/API session tokens. To use automatic expiry instead, open **Config → Session timeout**, disable **Never expire dashboard sessions**, and save an explicit timeout.

For remote setup in a trusted development environment, the launcher enables remote setup by default. For a deployment, set `MIKI_ALLOW_REMOTE_SETUP=0` and configure the password locally first.

## Configuration

Optional environment variables can be placed in `.env` or `config/.env`:

```dotenv
PORT=3000
GATEWAY_HOST=0.0.0.0
MIKI_ALLOW_REMOTE_SETUP=1
```

Do not commit provider keys or passwords. Use the dashboard configuration or your local environment/secret vault.

## Troubleshooting

If a command fails, run:

```bash
npm run doctor
```

If build artifacts are stale, rebuild cleanly:

```bash
npm run clean
npm run setup
```

The dashboard health endpoints are:

- `GET /gateway/live`
- `GET /gateway/health`
- `GET /api/health`
