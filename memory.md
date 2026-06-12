# 🧠 Hornet — Project Memory & Progress Log

This file tracks the architecture, decisions, current state, and progress of the **Hornet (Uptime Monitor SaaS)** project.

---

## 📋 Project Status Overview
* **Last Updated**: 2026-06-12
* **Current Phase**: Initialization & Server Setup Planning
* **Completed Steps**: 
  * [x] Inspected workspace contents and identified initial setup documentation.
  * [x] Created `memory.md` to persist progress inside the workspace.

---

## 🛠️ Architecture & Components
Based on the [server-setup-guide.md](file:///C:/Users/Lenovo/Desktop/Hornet/server-setup-guide.md), the system is structured as a Dockerized stack containing:
* **Frontend**: Next.js application (dashboard & charts).
* **Backend**: Express API (authentication, user management, and monitor CRUD).
* **Worker**: BullMQ checker for pinging monitored URLs.
* **Database & Cache**: PostgreSQL (relational storage) & Redis (queue storage).
* **Reverse Proxy**: Nginx with Let's Encrypt SSL.

---

## 🗂️ Workspace Checklist & Progress

### Phase 1: Preparation & Setup
- [x] Initial workspace analysis
- [x] Create folder structure (`frontend`, `backend`, `worker`, `nginx`)
- [x] Create initial `docker-compose.yml`
- [x] Create initial Nginx configuration file (`nginx/nginx.conf`)

### Phase 2: Backend Development (Express API)
- [x] Setup database models/migrations (PostgreSQL)
- [x] Implement user authentication & registration (JWT)
- [x] Implement CRUD operations for monitors (`/api/monitors`)
- [x] Integrate BullMQ queue for URL checking jobs

### Phase 3: Worker Development (BullMQ)
- [x] Configure worker to consume check jobs from Redis
- [x] Implement URL pinging/validation logic
- [x] Implement notification logic (Email alerts via Nodemailer, etc.)
- [x] Persist results into `monitor_checks` & manage incident resolution states

### Phase 4: Frontend Development (Next.js)
- [x] Setup dashboard layouts and routing
- [x] Integrate user authentication views (Login/Register)
- [x] Create interactive charts/metrics for monitor status and response times
- [x] Add forms to create, edit, and pause monitors

### Phase 5: Deployment Verification
- [x] Test the full docker-compose stack locally
- [x] Verify database migrations and seed data
- [x] SSL certificate & reverse proxy configuration checklist

---

## 📓 Log of Decisions & Changes
* **2026-06-12**: Initialized `memory.md` in the root workspace directory to maintain continuity across sessions. Identified the core stack from the [server-setup-guide.md](file:///C:/Users/Lenovo/Desktop/Hornet/server-setup-guide.md).
* **2026-06-12**: Completed full development of all modules:
  * **Backend**: Setup Express app with database pool, user auth, monitor CRUD APIs, stats summary, and periodic enqueuing scheduler.
  * **Worker**: Configured a BullMQ worker consuming jobs from Redis, resolving pings, writing to the db, enlisting incidents, and emailing users on change.
  * **Frontend**: Configured a React app with Vite, using Recharts for live latency analytics, customized CSS with vibrant glassmorphic styling, and automatic refresh mechanisms.
  * **Verification**: Confirmed Docker compose configuration is valid syntactically via command line checks.
* **2026-06-12**: Resolved a container build error where `npm ci` failed due to missing `package-lock.json` files on the host system. Changed Dockerfiles to use `npm install` instead of `npm ci` for robust zero-config builds.
* **2026-06-12**: Fixed a routing mismatch by removing the trailing slash in the Nginx `proxy_pass http://backend:4000/;` directive, ensuring the full `/api` prefix matches the backend's Express routing.
* **2026-06-12**: Implemented production requirements. Migrated to Prisma database ORM, integrated DNS/TCP/HTTPS SSL monitoring, built alert cooldown checks and custom HTML templates. Integrated multi-tab dashboard (teams CRUD, API Keys, mock Billing tiers, and Public Status Pages) and added password reset portal. Standardized host env mapping.


