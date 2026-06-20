# Hornet Monitoring Platform

A self-hosted monitoring and observability platform. Checks HTTP/HTTPS endpoints and TCP ports, detects failures, opens incidents, and dispatches email and webhook alerts.

## Quick Start

### Prerequisites

- [Node.js 20 LTS](https://nodejs.org/)
- [pnpm](https://pnpm.io/) (`npm install -g pnpm`)
- [Docker](https://www.docker.com/) with Docker Compose v2

### Setup

1. **Clone the repository**

   ```bash
   git clone <repo-url>
   cd hornet
   ```

2. **Configure environment variables**

   ```bash
   cp .env.example .env
   ```

   Open `.env` and fill in the required values — at minimum, set a strong `SECRET_KEY`.

3. **Install dependencies**

   ```bash
   pnpm install
   ```

4. **Start infrastructure services** (PostgreSQL and Redis)

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.dev.yml up postgres redis
   ```

5. **Start development servers**

   ```bash
   pnpm dev
   ```

   - API server: http://localhost:3001
   - Web dashboard: http://localhost:3000

### Running Tests

```bash
pnpm test
```

Tests run with Vitest in `--run` mode (no watch). Property-based tests use fast-check with a minimum of 100 runs.

## Production Deployment

Build and start the full stack including Caddy as the reverse proxy:

```bash
docker compose up -d
```

Caddy handles TLS termination via Let's Encrypt and proxies:
- `/api/*` → API server on port 3001
- Everything else → Next.js web app on port 3000

## Stack

- **API**: Fastify 4, TypeScript, Drizzle ORM, BullMQ
- **Web**: Next.js 14, shadcn/ui, TanStack Query, Recharts
- **Database**: PostgreSQL 16
- **Cache / Queue**: Redis 7
- **Reverse Proxy**: Caddy 2
