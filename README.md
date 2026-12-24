# Collaborative Docs & Knowledge Hub

Real-time collaborative documentation with a RAG-powered AI assistant.

> Status: Sprint 2 complete — monorepo, database schema, auth, workspaces, RBAC, invitations, documents CRUD API, Hocuspocus + Yjs WebSocket collaboration server, and Next.js + Tiptap collaborative editor.

## Stack

- **Backend:** Node.js + Express + TypeScript + Hocuspocus v4 (`ws`)
- **Database:** PostgreSQL + `pgvector` (Drizzle ORM)
- **Cache/Queue:** Redis (BullMQ in a later sprint)
- **Frontend:** Next.js (App Router) + Tiptap v3 + Yjs + `y-indexeddb`
- **AI:** Gemini embeddings + LLM (later sprint)

## Repo layout

```
apps/
  server/          Express REST + Hocuspocus WebSocket server (/collab)
  web/             Next.js App Router collaborative editor (port 3000)
packages/
  db/              Drizzle schema, SQL migrations, migration runner
  shared/          Zod schemas, roles, document schemas, collaborator colors
docker-compose.yml Postgres (pgvector) + Redis for local development
```

## Local development

### 1. Prerequisites

- Node.js 22+
- Docker Desktop

### 2. Environment

```bash
cp .env.example .env
cp apps/web/.env.example apps/web/.env.local
```

The default `.env` works with `docker-compose.yml` for local development. For production, replace `JWT_ACCESS_SECRET` with a long random value.

### 3. Start Postgres + Redis

```bash
npm run infra:up
```

Check both containers are healthy:

```bash
docker compose ps
```

### 4. Install dependencies

```bash
npm install
```

### 5. Run migrations

```bash
npm run db:migrate
```

### 6. Run the API + collaboration server

```bash
npm run dev
```

API: `http://localhost:4000` — health check: `GET /health` — WebSocket collab: `ws://localhost:4000/collab`.

### 7. Run the Next.js frontend

In a second terminal:

```bash
npm run dev:web
```

Web app: `http://localhost:3000`.

### 8. Tests & checks

```bash
npm run typecheck
npm test
npm run build:web
```

> Tests run against the local Postgres from `docker-compose.yml` and truncate its tables.

## API (Sprints 1–2)

| Method | Endpoint | Access |
|---|---|---|
| POST | `/api/auth/register` | Public |
| POST | `/api/auth/login` | Public |
| POST | `/api/auth/refresh` | Public (refresh token) |
| POST | `/api/auth/logout` | Public (refresh token) |
| GET | `/api/auth/me` | Authenticated |
| POST | `/api/workspaces` | Authenticated |
| GET | `/api/workspaces` | Authenticated (own memberships) |
| GET | `/api/workspaces/:workspaceId` | Any member |
| PATCH | `/api/workspaces/:workspaceId` | OWNER |
| DELETE | `/api/workspaces/:workspaceId` | OWNER |
| GET | `/api/workspaces/:workspaceId/members` | Any member |
| POST | `/api/workspaces/:workspaceId/members` | OWNER — adds existing user or creates invitation |
| PATCH | `/api/workspaces/:workspaceId/members/:userId` | OWNER — change role (updates live WS connections) |
| DELETE | `/api/workspaces/:workspaceId/members/:userId` | OWNER — remove member (closes live WS connections) |
| POST | `/api/invitations/:token/accept` | Authenticated |
| GET | `/api/workspaces/:workspaceId/documents` | Any member (`?includeArchived=true`) |
| POST | `/api/workspaces/:workspaceId/documents` | OWNER, EDITOR |
| GET | `/api/workspaces/:workspaceId/documents/:documentId` | Any member |
| PATCH | `/api/workspaces/:workspaceId/documents/:documentId` | OWNER, EDITOR (rename / archive / unarchive) |
| DELETE | `/api/workspaces/:workspaceId/documents/:documentId` | OWNER, EDITOR |
| WS | `/collab` | Authenticated workspace member (`VIEWER` enforced read-only server-side) |

Authentication uses a short-lived access JWT (`Authorization: Bearer <token>`) and a rotating, opaque refresh token stored hashed in Postgres.
