import Fastify from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import websocket from '@fastify/websocket';
import { env } from '@hornet/shared';
import { authRoutes } from './routes/auth.js';
import { monitorRoutes } from './routes/monitors.js';
import { incidentRoutes } from './routes/incidents.js';
import { alertChannelRoutes } from './routes/alertChannels.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { rbacPlugin } from './plugins/rbac.js';
import { realtimeRoutes } from './ws/realtime.js';
import { schedulerService } from './scheduler/scheduler.service.js';
import { startCheckWorker } from './workers/check.worker.js';
import { incidentManagerService } from './services/incident-manager.service.js';
import { alertManagerService } from './services/alert-manager.service.js';
import { emailAdapter } from './channels/email.adapter.js';
import { webhookAdapter } from './channels/webhook.adapter.js';

const app = Fastify({ logger: true });

// ─── Plugins ──────────────────────────────────────────────────────────────────
await app.register(cors, { origin: env.APP_URL, credentials: true });
await app.register(cookie, { secret: env.SECRET_KEY });
await app.register(jwt, { secret: env.SECRET_KEY });
await app.register(websocket);

// RBAC decorator — must be registered before route plugins
await app.register(rbacPlugin);

// ─── Routes ───────────────────────────────────────────────────────────────────
await app.register(authRoutes, { prefix: '/api/v1/auth' });
await app.register(monitorRoutes, { prefix: '/api/v1/workspaces' });
await app.register(incidentRoutes, { prefix: '/api/v1/workspaces' });
await app.register(alertChannelRoutes, { prefix: '/api/v1/workspaces' });
await app.register(dashboardRoutes, { prefix: '/api/v1/workspaces' });

// ─── WebSocket real-time updates ──────────────────────────────────────────────
await app.register(realtimeRoutes, { prefix: '/api/v1' });

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', async () => ({ status: 'ok' }));

// ─── Start background services ────────────────────────────────────────────────
// Register alert channel adapters
alertManagerService.registerAdapter('email', emailAdapter);
alertManagerService.registerAdapter('webhook', webhookAdapter);

// Register incident manager handlers (wires into check worker state-change events)
incidentManagerService.registerHandlers();

// Start BullMQ check worker pool (concurrency 20)
startCheckWorker();

// Start the scheduler tick loop
schedulerService.start();

// ─── Start ────────────────────────────────────────────────────────────────────
try {
  await app.listen({ port: 3001, host: '0.0.0.0' });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
