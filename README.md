# Study Planner

A full-stack study task planner built with a responsive vanilla-JS frontend, an Express API, and SQLite persistence.

**Status:** Core portfolio milestone complete. Public hosting is not configured yet.

## Features

- Create, edit, complete, search, filter, sort, and delete study tasks
- Subjects, due dates, priorities, and estimated study durations
- Progress, daily, overdue, and planned study-time summaries
- Private accounts with scrypt-hashed passwords and expiring HttpOnly sessions
- Per-account task isolation
- One-time migration of older browser and anonymous database tasks
- JSON task backup and restore
- Light/dark themes
- Docker Compose deployment with persistent SQLite volume

## Requirements

- Node.js 18 or newer
- Docker Desktop for the containerized setup

## Run locally

```powershell
npm install
npm start
```

Open [http://localhost:3001](http://localhost:3001), create an account, and add tasks. Passwords must be at least 12 characters.

For automatic restarts during development:

```powershell
npm run dev
```

Tasks are stored in `data/study-planner.sqlite`. Older local tasks are imported into the signed-in account on first login. If the existing database contains anonymous tasks, the first account created claims those records; later accounts cannot access them.

## API reference

All task routes require the session cookie set by registration or login. Responses containing account or task data are marked `Cache-Control: no-store`.

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Public health check |
| `POST` | `/api/auth/register` | Create an account and sign in |
| `POST` | `/api/auth/login` | Sign in |
| `GET` | `/api/auth/me` | Get the current account |
| `POST` | `/api/auth/logout` | Revoke the current session |
| `GET` | `/api/tasks` | List the signed-in account's tasks |
| `POST` | `/api/tasks` | Create a task |
| `PUT` | `/api/tasks/:id` | Update a task |
| `DELETE` | `/api/tasks/:id` | Delete a task |
| `POST` | `/api/tasks/import` | Replace the signed-in account's task list from a validated backup |
| `POST` | `/api/tasks/migrate` | Merge validated legacy tasks without replacing existing tasks |

Example registration and task creation:

```bash
curl -i -c cookies.txt \
  -H "Content-Type: application/json" \
  -d '{"email":"student@example.com","password":"a-long-demo-password"}' \
  http://localhost:3001/api/auth/register

curl -i -b cookies.txt \
  -H "Content-Type: application/json" \
  -d '{"title":"Review algorithms","priority":"high","subject":"dsa","duration":60}' \
  http://localhost:3001/api/tasks
```

Task fields: `title` (1-100 characters), `description` (up to 180 characters), `dueDate` (`YYYY-MM-DD` or empty), `priority` (`low`, `medium`, `high`), `subject` (1-40 characters), `duration` (30, 60, 90, 120, or 180 minutes), and `completed` (boolean).

## Docker deployment

The Compose setup stores the SQLite database in a named volume so data survives container restarts:

```powershell
docker compose up --build
```

Open [http://localhost:3001](http://localhost:3001). The Compose default allows cookies over local HTTP. For a public deployment behind HTTPS, set `COOKIE_SECURE=true` and terminate TLS at the hosting platform or reverse proxy. Keep the persistent `/data` volume attached to the service.

This repository includes a containerized deployment setup, but it is not currently deployed to a public hosting provider.

## Verification

```powershell
npm test
npm audit
```

Tests cover account registration/login/logout, task API validation, account isolation, legacy database migration, and SQLite persistence. GitHub Actions runs the checks on Node.js 18 and 22.

## Security and project status

Passwords are stored as scrypt hashes. Session tokens are random, stored as hashes in SQLite, and sent in `HttpOnly`, `SameSite=Strict` cookies. Authentication endpoints are rate-limited. For public HTTPS hosting, set `COOKIE_SECURE=true`; do not expose the app over plain HTTP with that setting disabled.

The application and persistent Docker deployment configuration are ready. It has not yet been deployed to a public hosting provider, and it does not yet include email verification or password recovery.
