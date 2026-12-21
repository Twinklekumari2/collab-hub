# Collaborative Docs & Knowledge Hub

Real-time collaborative documentation with a RAG-powered AI assistant.

> Status: Sprint 1 in progress — monorepo, database schema, auth, workspaces, RBAC and invitations API.

## Stack

- **Backend:** Node.js + Express + TypeScript
- **Database:** PostgreSQL + `pgvector` (Drizzle ORM)
- **Cache/Queue:** Redis (BullMQ in a later sprint)
- **Frontend:** Next.js + Tiptap + Yjs (coming in next sprint)
- **AI:** Gemini embeddings + LLM (later sprint)

## Repo layout

```
apps/
  server/          Express REST + SSE + WebSocket server (WS added in Sprint 2)
packages/
  db/              Drizzle schema, SQL migrations, migration runner
  shared/          Zod schemas and shared constants
docker-compose.yml Postgres (pgvector) + Redis for local development
```

## Local development

### 1. Prerequisites

- Node.js 22+
- Docker Desktop

### 2. Environment

```bash
cp .env.example .env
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

### 6. Run the API

```bash
npm run dev
```

API: `http://localhost:4000` — health check: `GET /health`.

### 7. Tests

```bash
npm test
```

> Tests run against the local Postgres from `docker-compose.yml` and truncate its tables.

## API (Sprint 1)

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
| PATCH | `/api/workspaces/:workspaceId/members/:userId` | OWNER — change role |
| DELETE | `/api/workspaces/:workspaceId/members/:userId` | OWNER — remove member |
| POST | `/api/invitations/:token/accept` | Authenticated |

Authentication uses a short-lived access JWT (`Authorization: Bearer <token>`) and a rotating, opaque refresh token stored hashed in Postgres.
