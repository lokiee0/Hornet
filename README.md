# 🐝 Hornet — Premium Uptime Monitoring SaaS

Hornet is a modern, self-hosted, fully dockerized uptime monitoring platform for websites, APIs, servers, and services. Designed with a futuristic glassmorphic UI, it delivers low-latency checks, interactive latency analytics, shared team workspaces, programmatic API access, and public status pages.

---

## 🚀 Key Features

* **Multi-Protocol Monitor Engine**: Supports validation checks across **HTTP**, **HTTPS**, **TCP Port sockets**, and **DNS records** (`A`, `AAAA`, `MX`, `CNAME`, `TXT`, etc.).
* **SSL Expiry Monitoring**: Automatically extracts and displays HTTPS SSL certificate expiration timelines, warning you before they lapse.
* **Interactive Latency Analytics**: Real-time response-time charts showing latency trends, powered by **Recharts** and updated periodically.
* **Incident & Outage History**: Tracks downtime events, records outage duration, and lists active incidents.
* **Team Workspaces**: Group monitor configurations into team directories, invite other members, and manage access roles (`OWNER`, `MEMBER`).
* **Programmatic API Keys**: Provision programmatic keys (`hrn_...`) to easily authenticate and fetch checks or stats via standard HTTP headers.
* **Shareable Public Status Pages**: Dedicated public routes (e.g., `/status/:id`) to display status, latency charts, and incident histories.
* **Smart Alert Cooldowns & Recovery**: Nodemailer integration with premium HTML templates, sending instant downtime and recovery alerts with customizable cooldown guards.
* **Billing & Subscription Simulation**: Toggle between FREE and PREMIUM tiers to experience SaaS limits (e.g., high-frequency 10-second checks, 100 monitor limits).

---

## 🛠️ Architecture & Technology Stack

The platform is split into specialized containers run via a single Docker Compose network:

* **Frontend**: React, Vite, Recharts, and Lucide React.
* **Backend API**: Node.js, Express, and Prisma ORM.
* **Queue & Check Engine**: BullMQ backed by Redis for concurrent processing.
* **Database & Cache**: PostgreSQL 15 & Redis 7.
* **Reverse Proxy**: Nginx (handling API proxying and frontend routing).

```
┌────────────────────────────────────────────────────────┐
│                      Nginx Proxy                       │
└───────────────────────────┬────────────────────────────┘
                            │
            ┌───────────────┴───────────────┐
            ▼                               ▼
┌───────────────────────┐       ┌────────────────────────┐
│     React Frontend    │       │    Express Backend     │
│      (Port 3000)      │       │      (Port 4000)       │
└───────────────────────┘       └───────────┬────────────┘
                                            │ Prisma ORM
                                            ▼
                                ┌────────────────────────┐
                                │       PostgreSQL       │
                                └────────────────────────┘
                                            ▲
            ┌───────────────────────────────┤ Prisma ORM
            ▼                               ▼
┌───────────────────────┐       ┌────────────────────────┐
│     Redis (Queue)     │◄──────┤     BullMQ Worker      │
└───────────────────────┘       └────────────────────────┘
```

---

## 📦 Getting Started (Local Development)

### Prerequisites
* Docker installed on your system.
* Docker Compose installed.

### Setup Instructions

1. **Clone the repository**:
   ```bash
   git clone git@github.com:lokiee0/Hornet.git
   cd Hornet
   ```

2. **Setup environment variables**:
   Create a local `.env` file from the example:
   ```bash
   cp .env.example .env
   ```
   *Note: The default options inside `.env.example` work out-of-the-box for local docker-compose environments.*

3. **Spin up all containers**:
   ```bash
   docker compose up -d
   ```
   This command starts the database, cache, backend (running database migrations automatically), background worker, frontend client, and reverse proxy.

4. **Verify active services**:
   ```bash
   docker compose ps
   ```
   Ensure all containers (`uptime_postgres`, `uptime_redis`, `uptime_backend`, `uptime_worker`, `uptime_frontend`, and `uptime_nginx`) are running.

5. **Access the portal**:
   Open [http://localhost](http://localhost) in your browser. 
   * Sign up for a new account.
   * Start creating personal or team service monitors!

---

## 🌐 Production Setup & SSL Certificates

For a detailed setup guide on configuring:
* Non-root user deployment
* Let's Encrypt free SSL certificates
* Nginx proxy configurations for a live domain
* Disk backup cron jobs

Please refer to the local [server-setup-guide.md](server-setup-guide.md) file.

---

## 📝 License
This project is open-source. Feel free to modify and adapt it for your own self-hosted monitoring needs!
