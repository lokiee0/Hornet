import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import type { WebSocket } from 'ws';
import { onStateChange } from '../workers/check.worker.js';

// ─── Types ────────────────────────────────────────────────────────────────────

interface WsClient {
  socket: WebSocket;
  workspaceId: string;
}

// ─── Client registry ──────────────────────────────────────────────────────────

const clients = new Set<WsClient>();

/**
 * Broadcasts a JSON message to all connected clients subscribed to the given workspace.
 */
function broadcast(workspaceId: string, data: unknown): void {
  const message = JSON.stringify(data);
  for (const client of clients) {
    if (client.workspaceId === workspaceId && client.socket.readyState === 1 /* OPEN */) {
      try {
        client.socket.send(message);
      } catch {
        clients.delete(client);
      }
    }
  }
}

// ─── Register state-change broadcaster ───────────────────────────────────────

let broadcasterRegistered = false;

function registerBroadcaster(): void {
  if (broadcasterRegistered) return;
  broadcasterRegistered = true;

  onStateChange((event) => {
    broadcast(event.workspaceId, {
      type: 'monitor.state_changed',
      monitorId: event.monitorId,
      previousState: event.previousState,
      newState: event.newState,
      checkResultId: event.checkResultId,
      timestamp: new Date().toISOString(),
    });
  });
}

// ─── WebSocket route plugin ───────────────────────────────────────────────────

export const realtimeRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  registerBroadcaster();

  /**
   * WS /api/v1/ws?workspaceId=<wid>
   * Clients connect with a valid JWT in the Authorization header or
   * as a query param `token=<jwt>`.
   * After connecting, they receive all state-change events for their workspace.
   */
  app.get(
    '/ws',
    { websocket: true },
    async (socket, request) => {
      // Authenticate
      let workspaceId: string | null = null;

      try {
        await (request as any).jwtVerify();
        workspaceId = (request.query as { workspaceId?: string }).workspaceId ?? null;
      } catch {
        socket.close(4001, 'Unauthorized');
        return;
      }

      if (!workspaceId) {
        socket.close(4002, 'workspaceId query parameter is required');
        return;
      }

      const client: WsClient = { socket, workspaceId };
      clients.add(client);

      socket.send(
        JSON.stringify({ type: 'connected', workspaceId, timestamp: new Date().toISOString() }),
      );

      socket.on('close', () => {
        clients.delete(client);
      });

      socket.on('error', () => {
        clients.delete(client);
      });
    },
  );
};

// ─── Export broadcast for other services ─────────────────────────────────────

export { broadcast };
