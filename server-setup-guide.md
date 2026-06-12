# 🖥️ Uptime Monitor SaaS — Server Setup Guide
### Ubuntu 22 | 4GB RAM | 20GB Storage | 100% Free Stack

---

## 📋 Overview

By the end of this guide, you'll have:
- ✅ Docker + Docker Compose installed
- ✅ PostgreSQL + Redis running
- ✅ Nginx as reverse proxy
- ✅ Free SSL via Let's Encrypt
- ✅ Firewall configured
- ✅ Your app ready to deploy

**Total time: ~30–45 minutes**

---

## PHASE 1 — Fresh Server Prep

### Step 1: Login & Update

```bash
# SSH into your server
ssh root@YOUR_SERVER_IP

# Update everything
apt update && apt upgrade -y
```

### Step 2: Create a Non-Root User (Security Best Practice)

```bash
# Create user
adduser deploy

# Give sudo access
usermod -aG sudo deploy

# Switch to new user
su - deploy
```

### Step 3: Configure Firewall (UFW)

```bash
# Install UFW
sudo apt install ufw -y

# Allow SSH (IMPORTANT — do this first or you'll lock yourself out!)
sudo ufw allow OpenSSH

# Allow HTTP and HTTPS
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp

# Enable firewall
sudo ufw enable

# Verify
sudo ufw status
```

Expected output:
```
Status: active
To                         Action      From
--                         ------      ----
OpenSSH                    ALLOW       Anywhere
80/tcp                     ALLOW       Anywhere
443/tcp                    ALLOW       Anywhere
```

---

## PHASE 2 — Install Docker

### Step 4: Install Docker

```bash
# Install dependencies
sudo apt install ca-certificates curl gnupg lsb-release -y

# Add Docker's official GPG key
sudo mkdir -p /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | \
  sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg

# Add Docker repo
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
  https://download.docker.com/linux/ubuntu \
  $(lsb_release -cs) stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

# Install Docker
sudo apt update
sudo apt install docker-ce docker-ce-cli containerd.io docker-compose-plugin -y

# Add your user to docker group (no sudo needed for docker commands)
sudo usermod -aG docker $USER

# Apply group change (or logout and login again)
newgrp docker

# Verify installation
docker --version
docker compose version
```

Expected output:
```
Docker version 24.x.x
Docker Compose version v2.x.x
```

---

## PHASE 3 — Project Structure

### Step 5: Create Project Folder

```bash
# Create project directory
mkdir -p ~/uptime-monitor
cd ~/uptime-monitor

# Create folder structure
mkdir -p {frontend,backend,worker,nginx,data/postgres,data/redis}

# Your structure will look like:
# uptime-monitor/
# ├── frontend/        ← Next.js app
# ├── backend/         ← Express API
# ├── worker/          ← BullMQ checker
# ├── nginx/           ← Nginx config
# ├── data/
# │   ├── postgres/    ← DB files (persistent)
# │   └── redis/       ← Redis files (persistent)
# └── docker-compose.yml
```

### Step 6: Create Docker Compose File

```bash
cat > ~/uptime-monitor/docker-compose.yml << 'EOF'
version: '3.8'

services:

  # ── PostgreSQL Database ──────────────────────────────
  postgres:
    image: postgres:15-alpine
    container_name: uptime_postgres
    restart: always
    environment:
      POSTGRES_USER: uptime_user
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-change_this_password_123}
      POSTGRES_DB: uptime_monitor
    volumes:
      - ./data/postgres:/var/lib/postgresql/data
    networks:
      - app_network
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U uptime_user -d uptime_monitor"]
      interval: 10s
      timeout: 5s
      retries: 5

  # ── Redis (BullMQ Queue) ─────────────────────────────
  redis:
    image: redis:7-alpine
    container_name: uptime_redis
    restart: always
    command: redis-server --appendonly yes
    volumes:
      - ./data/redis:/data
    networks:
      - app_network
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 5

  # ── Backend API ──────────────────────────────────────
  backend:
    build: ./backend
    container_name: uptime_backend
    restart: always
    environment:
      NODE_ENV: production
      DATABASE_URL: ${DATABASE_URL:-postgresql://uptime_user:change_this_password_123@postgres:5432/uptime_monitor}
      REDIS_URL: ${REDIS_URL:-redis://redis:6379}
      JWT_SECRET: ${JWT_SECRET:-change_this_jwt_secret_456}
      FRONTEND_URL: ${FRONTEND_URL:-http://localhost}
      PORT: 4000
      SMTP_HOST: ${SMTP_HOST:-smtp.gmail.com}
      SMTP_PORT: ${SMTP_PORT:-587}
      SMTP_USER: ${SMTP_USER:-your_email@gmail.com}
      SMTP_PASS: ${SMTP_PASS:-your_gmail_app_password}
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    networks:
      - app_network

  # ── Worker (URL Checker) ─────────────────────────────
  worker:
    build: ./worker
    container_name: uptime_worker
    restart: always
    environment:
      DATABASE_URL: ${DATABASE_URL:-postgresql://uptime_user:change_this_password_123@postgres:5432/uptime_monitor}
      REDIS_URL: ${REDIS_URL:-redis://redis:6379}
      SMTP_HOST: ${SMTP_HOST:-smtp.gmail.com}
      SMTP_PORT: ${SMTP_PORT:-587}
      SMTP_USER: ${SMTP_USER:-your_email@gmail.com}
      SMTP_PASS: ${SMTP_PASS:-your_gmail_app_password}
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    networks:
      - app_network

  # ── Frontend ─────────────────────────────────────────
  frontend:
    build: ./frontend
    container_name: uptime_frontend
    restart: always
    environment:
      NEXT_PUBLIC_API_URL: https://yourdomain.com/api
    depends_on:
      - backend
    networks:
      - app_network

  # ── Nginx (Reverse Proxy) ────────────────────────────
  nginx:
    image: nginx:alpine
    container_name: uptime_nginx
    restart: always
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx/nginx.conf:/etc/nginx/nginx.conf:ro
      - /etc/letsencrypt:/etc/letsencrypt:ro
      - /var/www/certbot:/var/www/certbot:ro
    depends_on:
      - frontend
      - backend
    networks:
      - app_network

networks:
  app_network:
    driver: bridge
EOF
```

---

## PHASE 4 — Nginx Configuration

### Step 7: Configure Nginx

```bash
cat > ~/uptime-monitor/nginx/nginx.conf << 'EOF'
events {
  worker_connections 1024;
}

http {
  # ── Redirect HTTP → HTTPS ──────────────────────────
  server {
    listen 80;
    server_name yourdomain.com www.yourdomain.com;

    # For Let's Encrypt challenge
    location /.well-known/acme-challenge/ {
      root /var/www/certbot;
    }

    location / {
      return 301 https://$host$request_uri;
    }
  }

  # ── HTTPS Main Server ──────────────────────────────
  server {
    listen 443 ssl;
    server_name yourdomain.com www.yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/yourdomain.com/privkey.pem;

    # Security headers
    add_header X-Frame-Options "SAMEORIGIN";
    add_header X-Content-Type-Options "nosniff";
    add_header X-XSS-Protection "1; mode=block";

    # ── API Routes → Backend ─────────────────────────
    location /api/ {
      proxy_pass http://backend:4000/;
      proxy_http_version 1.1;
      proxy_set_header Upgrade $http_upgrade;
      proxy_set_header Connection 'upgrade';
      proxy_set_header Host $host;
      proxy_set_header X-Real-IP $remote_addr;
      proxy_cache_bypass $http_upgrade;
    }

    # ── Everything else → Frontend ───────────────────
    location / {
      proxy_pass http://frontend:3000;
      proxy_http_version 1.1;
      proxy_set_header Upgrade $http_upgrade;
      proxy_set_header Connection 'upgrade';
      proxy_set_header Host $host;
      proxy_cache_bypass $http_upgrade;
    }
  }
}
EOF
```

> ⚠️ **Replace `yourdomain.com`** with your actual domain everywhere above!

---

## PHASE 5 — Free SSL with Let's Encrypt

### Step 8: Point Your Domain to the Server

Before getting SSL, your domain's DNS must point to your server IP.

In your domain registrar (Namecheap, GoDaddy, Cloudflare etc.):
```
A Record:  @    →  YOUR_SERVER_IP
A Record:  www  →  YOUR_SERVER_IP
```

Wait 5–10 minutes for DNS to propagate, then verify:
```bash
# Should return your server IP
nslookup yourdomain.com
```

### Step 9: Install Certbot & Get SSL Certificate

```bash
# Install Certbot
sudo apt install certbot -y

# Create webroot directory
sudo mkdir -p /var/www/certbot

# Start Nginx temporarily on port 80 only (for the challenge)
# First, temporarily use a minimal nginx config
docker run --rm -d \
  --name temp_nginx \
  -p 80:80 \
  -v /var/www/certbot:/var/www/certbot \
  nginx:alpine

# Get certificate
sudo certbot certonly \
  --webroot \
  --webroot-path=/var/www/certbot \
  -d yourdomain.com \
  -d www.yourdomain.com \
  --email your@email.com \
  --agree-tos \
  --no-eff-email

# Stop temp nginx
docker stop temp_nginx
```

Certificate files will be at:
```
/etc/letsencrypt/live/yourdomain.com/fullchain.pem
/etc/letsencrypt/live/yourdomain.com/privkey.pem
```

### Step 10: Auto-Renew SSL (Cron Job)

```bash
# Open crontab
crontab -e

# Add this line (renews every 60 days at 3am)
0 3 */60 * * certbot renew --quiet && docker restart uptime_nginx
```

---

## PHASE 6 — Database Setup

### Step 11: Setup Secrets & Initialize Database Migrations

Copy the `.env.example` file to `.env` and fill in your custom production credentials:

```bash
cd ~/uptime-monitor
cp .env.example .env

# Edit credentials and secrets (especially JWT_SECRET and SMTP credentials)
nano .env
```

To initialize your tables and database schema, Hornet uses **Prisma**. The database migrations will run automatically inside the backend container during service startup when you execute `docker compose up -d`.

If you ever need to manually force schema alignment or run migrations in development, you can execute:

```bash
docker compose exec backend npx prisma db push
```

---

## PHASE 7 — Launch Everything

### Step 12: Start All Services

```bash
cd ~/uptime-monitor

# Start everything
docker compose up -d

# Check all containers are running
docker compose ps
```

Expected output:
```
NAME                STATUS          PORTS
uptime_postgres     Up (healthy)
uptime_redis        Up (healthy)
uptime_backend      Up
uptime_worker       Up
uptime_frontend     Up
uptime_nginx        Up              0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp
```

### Step 13: Verify Everything Works

```bash
# Check logs
docker compose logs -f backend    # Watch backend logs
docker compose logs -f worker     # Watch worker logs
docker compose logs nginx         # Check nginx

# Test your domain
curl -I https://yourdomain.com
# Should return: HTTP/2 200
```

---

## PHASE 8 — Useful Commands

### Daily Operations

```bash
# Start all services
docker compose up -d

# Stop all services
docker compose down

# Restart a single service
docker compose restart backend

# View logs (live)
docker compose logs -f

# View logs for one service
docker compose logs -f worker

# Check resource usage
docker stats
```

### Updates & Deployments

```bash
# Pull latest code (once you have git set up)
git pull

# Rebuild and restart changed services
docker compose up -d --build backend frontend worker

# Zero-downtime restart
docker compose up -d --no-deps --build frontend
```

### Database Backup

```bash
# Backup database
docker compose exec postgres pg_dump \
  -U uptime_user uptime_monitor > backup_$(date +%Y%m%d).sql

# Restore database
cat backup_20240101.sql | docker compose exec -T postgres \
  psql -U uptime_user uptime_monitor
```

### Disk Space Check

```bash
# Check disk usage
df -h

# Check Docker disk usage
docker system df

# Clean up unused Docker data (be careful!)
docker system prune -f
```

---

## ✅ Setup Checklist

- [ ] Server updated (`apt update && apt upgrade`)
- [ ] Non-root user created (`deploy`)
- [ ] Firewall configured (ports 22, 80, 443)
- [ ] Docker + Docker Compose installed
- [ ] Project folder structure created
- [ ] `docker-compose.yml` created
- [ ] Nginx config created
- [ ] Domain DNS pointing to server IP
- [ ] SSL certificate obtained (Let's Encrypt)
- [ ] Auto-renew cron job set
- [ ] Database tables created
- [ ] All containers running (`docker compose ps`)
- [ ] Site loading at `https://yourdomain.com`

---

## 🔐 Security Reminders

> Change these before going live:
> - `POSTGRES_PASSWORD` in docker-compose.yml
> - `JWT_SECRET` in docker-compose.yml
> - Use a strong Gmail app password (not your real password)

---

## 🚀 Next Steps

Once your server is running, the next steps are:

1. **Build the Backend** — Express API with auth + monitor CRUD
2. **Build the Worker** — BullMQ job that pings URLs every N minutes
3. **Build the Frontend** — Next.js dashboard with charts
4. **Add Alerts** — Nodemailer for email alerts on downtime

---

*Generated for: Ubuntu 22.04 | 4GB RAM | 20GB Storage | Docker Compose Stack*
