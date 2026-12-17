# Study Planner

Study Planner is a focused task management app for organizing study goals. An Express API stores tasks in SQLite, while browser `localStorage` keeps the theme preference and supports one-time migration of older local tasks.

[![Study Planner CI](https://github.com/abjahid525/StudyPlanner/actions/workflows/ci.yml/badge.svg)](https://github.com/abjahid525/StudyPlanner/actions/workflows/ci.yml)

## Features

- Create, edit, delete, and complete tasks
- Search tasks by title or note
- Filter all, active, and completed tasks
- Assign a due date and priority
- Organize tasks by subject
- Set estimated study duration for each task
- Sort by creation date, due date, or priority
- Filter tasks by today or upcoming due dates
- Highlight overdue active tasks
- Confirm destructive deletions
- Progress summary with completion percentage
- Track today's and overdue task counts
- Track total planned study time
- Export and import JSON backups
- Switch between light and dark themes
- Browser-local persistence with `localStorage`
- SQLite-backed task API with create, read, update, and delete operations
- One-time migration of existing browser tasks into SQLite
- Express health endpoint and automated API/database tests

## Technology

- HTML, CSS, and vanilla JavaScript
- Node.js and Express
- SQLite via the portable `sql.js` WebAssembly runtime
- Browser `localStorage` for theme preference and legacy task migration
- GitHub Actions

## Run locally

Requirements: Node.js 18 or newer.

```powershell
npm install
npm start
```

Open [http://localhost:3001](http://localhost:3001).

For development with automatic restarts:

```powershell
npm run dev
```

## Verification

Run the same smoke test used by GitHub Actions:

```powershell
npm test
```

The tests start the API on an isolated local port, verify health and frontend delivery, exercise task CRUD and import validation, and confirm data survives closing and reopening the SQLite database.

## Data and limitations

Tasks are stored in the local SQLite file at `data/study-planner.sqlite`; theme preferences remain in the current browser. JSON export/import provides a manual task backup. The app does not yet have accounts or multi-user access, so the local database is shared by this running instance.
