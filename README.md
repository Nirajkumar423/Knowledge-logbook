# Reading Log Platform

A full-stack **reading log** application for tracking books and other media: titles, authors, types, ratings, summaries, categories, read dates, and tags. The UI is branded as a reading log; the repository name reflects a broader “library management” style use case.

---

## Features

- **Dashboard** with statistics (totals, type breakdown, top categories, average rating).
- **Entries** list with filtering and management.
- **Add / edit** entries with optional tags.
- **Authentication**: email + password login; signup with **email OTP** verification before account creation.
- **Dual storage mode**: cloud **Supabase (PostgreSQL)** or **local SQLite**—selected automatically from environment variables.

---

## Technology Stack

| Layer | Technology |
|--------|------------|
| **Runtime** | [Node.js](https://nodejs.org/) **≥ 22.13.0** (required for built-in `node:sqlite` in local mode) |
| **Server** | [Express](https://expressjs.com/) 5.x |
| **Language** | JavaScript (CommonJS, `require` / `module.exports`) |
| **Cloud database** | [Supabase](https://supabase.com/) — PostgreSQL via [@supabase/supabase-js](https://github.com/supabase/supabase-js) |
| **Local database** | SQLite (`node:sqlite` / `DatabaseSync`) — `reading_log.db` for entries; `auth.db` for local auth |
| **Auth (Supabase mode)** | Supabase Auth (`auth.users`), service role for admin operations; custom OTP table + optional RPC for email checks |
| **Auth (local mode)** | [jsonwebtoken](https://github.com/auth0/node-jsonwebtoken), [bcryptjs](https://github.com/dcodeIO/bcrypt.js), OTP stored in SQLite |
| **Email (OTP)** | [Nodemailer](https://nodemailer.com/) (SMTP) |
| **HTTP** | [cors](https://github.com/expressjs/cors), JSON body parsing |
| **Config** | [dotenv](https://github.com/motdotla/dotenv) (`.env`) |
| **Frontend** | Static **HTML**, **CSS**, **vanilla JavaScript** (no React/Vue); [Inter](https://fonts.google.com/specimen/Inter) (Google Fonts); [Font Awesome](https://fontawesome.com/) 6 (CDN) |

---

## Architecture

1. **`server.js`** — Bootstraps Express, chooses **Supabase** vs **SQLite** for the **data** layer (`entries`, `tags`, `entry_tags`), registers API routes, serves `public/` as static files.
2. **`lib/auth.js`** — If `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set, uses **Supabase Auth** and `public.email_otps`; otherwise uses **local SQLite** (`data/auth.db`) and **JWT** for protected routes.
3. **`controller/*.js`** — REST handlers for entries and stats; all use `requireAuth` where appropriate.
4. **`public/app.js`** — SPA-style behavior: loads HTML fragments from `public/page/`, calls `/api/*` with `Authorization: Bearer <token>`.

**Important:** The service role key bypasses Row Level Security (RLS). Use it only on the server; never expose it in client-side code.

---

## API Overview

All entry/stats routes require a **Bearer** token (Supabase access token or local JWT).

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/auth/signup/send-otp` | Send 6-digit signup OTP to email |
| `POST` | `/api/auth/signup/complete` | Verify OTP, create user, return session token |
| `POST` | `/api/auth/login` | Email + password → token |
| `GET` | `/api/auth/me` | Current user (requires auth) |
| `GET` | `/api/entries` | List entries with tags |
| `POST` | `/api/entries` | Create entry (`title`, `type` required; optional `tags` array) |
| `PUT` | `/api/entries/:id` | Update entry |
| `GET` | `/api/stats` | Aggregated stats for dashboard |

---

## Environment Variables

Copy `.env.example` to `.env` and adjust.

| Variable | Purpose |
|----------|---------|
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side Supabase key (data + Auth when both URL and key are set) |
| `PORT` | Server port (default **3000**) |
| `JWT_SECRET` | Local-auth JWT signing secret (**≥ 16** characters in production) |
| `JWT_EXPIRES_IN` | JWT lifetime (e.g. `7d`) — local mode |
| `OTP_EXPIRES_MINUTES` | OTP validity window |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Nodemailer / signup OTP email |
| `DEV_LOG_OTP` | Set to `1` to log OTP to console when SMTP is not configured (development only) |

If **either** Supabase variable is missing, the app uses **local SQLite** for data and auth (Node 22.13+ required).

---

## Prerequisites

- **Node.js ≥ 22.13.0** (see `package.json` → `engines`)
- For **Supabase**: a project with schema applied from `supabase/schema.sql`
- For **email OTP**: SMTP credentials (or `DEV_LOG_OTP=1` for local dev)

---

## Setup

```bash
npm install
cp .env.example .env   # On Windows: copy .env.example .env
# Edit .env — Supabase and/or SMTP as needed
```

### Supabase (recommended for production)

1. Create a Supabase project.
2. In the SQL Editor, run **`supabase/schema.sql`** (tables, RLS, `readlog_auth_email_exists` helper for signup).
3. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env`.

### Local-only (no Supabase)

- Omit or leave blank the two Supabase variables.
- Ensure Node **22.13+** is installed.
- Data files are created under **`data/`**:
  - `reading_log.db` — entries and tags
  - `auth.db` — users and OTPs (local auth)

### Run

```bash
npm start
```

Open **http://localhost:3000** (or your `PORT`).

---

## Project File Structure

```
libraryManagementSystem/
├── server.js                 # Express entrypoint, DB selection, static files
├── package.json
├── package-lock.json
├── .env.example              # Template for environment variables
├── README.md                 # This file
│
├── lib/
│   └── auth.js               # Auth routes, JWT/Supabase, OTP, mail transport
│
├── controller/
│   ├── getEntries.js         # GET /api/entries
│   ├── postEntries.js        # POST /api/entries
│   ├── putEntry.js           # PUT /api/entries/:id
│   └── getStats.js           # GET /api/stats
│
├── supabase/
│   └── schema.sql            # Postgres DDL + RLS + email_otps + RPC (run in Supabase)
│
├── public/                   # Frontend (served as static assets)
│   ├── index.html            # Shell: fonts, styles, mount points, app.js
│   ├── app.js                # Routing, API calls, fragment loading
│   ├── styles.css            # Global / component styles
│   └── page/                 # HTML partials loaded into the shell
│       ├── auth-overlay.html
│       ├── header.html
│       ├── sidebar.html
│       ├── dashboard.html
│       ├── entries.html
│       ├── add-entry.html
│       └── toast.html
│
└── data/                     # Created at runtime (gitignored if configured)
    ├── reading_log.db        # Local SQLite: entries (when not using Supabase)
    └── auth.db               # Local SQLite: users + OTPs (local auth mode)
```

---

## Database Schema (conceptual)

- **`entries`** — Reading items: `title`, `author`, `type`, `rating`, `summary`, `category`, `date_added`, `date_read`.
- **`tags`** — Unique tag names.
- **`entry_tags`** — Many-to-many link between entries and tags.
- **`email_otps`** — Short-lived signup codes (Supabase `public` table or local SQLite equivalent).

Supabase definitions and RLS live in **`supabase/schema.sql`**.

---

## Scripts

| Command | Description |
|---------|-------------|
| `npm start` | Start the server (`node server.js` with experimental warning suppressed) |

---

## License

ISC (see `package.json`).
