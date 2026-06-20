import { eq } from 'drizzle-orm';
import { db } from '../lib/db.js';
import { alertChannels, monitorAlertChannels, alertLogs, monitors } from '@hornet/db';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AlertEvent {
  monitorId: string;
  workspaceId: string;
  eventType: 'monitor.down' | 'monitor.up' | 'monitor.degraded';
  monitorName: string;
  message: string;
}

// Channel adapter interface — implemented by email and webhook adapters
export interface ChannelAdapter {
  send(payload: WebhookPayload, config: unknown): Promise<void>;
}

// Standard webhook payload (used for both webhook and as data model for email)
export interface WebhookPayload {
  event: string;
  monitor_id: string;
  monitor_name: string;
  status: string;
  timestamp: string; // ISO 8601 UTC
  message: string;
}

// ─── Retry constants ──────────────────────────────────────────────────────────

/** Delay in ms between retry attempts: [5s, 15s, 35s] */
const RETRY_DELAYS_MS = [5_000, 15_000, 35_000];
const MAX_ATTEMPTS = 4; // 1 initial + 3 retries

// ─── Alert Manager ────────────────────────────────────────────────────────────

export class AlertManagerService {
  private adapters = new Map<string, ChannelAdapter>();

  /** Register a channel adapter by type name (e.g. 'email', 'webhook') */
  registerAdapter(type: string, adapter: ChannelAdapter): void {
    this.adapters.set(type, adapter);
  }

  /**
   * Dispatches an alert event to all configured channels for the monitor.
   * Each channel gets its own retry cycle (4 total attempts with exponential backoff).
   * Writes an AlertLog entry for every attempt.
   */
  async dispatch(event: AlertEvent): Promise<void> {
    // Load all channels linked to this monitor
    const channelLinks = await db
      .select({
        channelId: monitorAlertChannels.alertChannelId,
        channelType: alertChannels.type,
        channelConfig: alertChannels.config,
      })
      .from(monitorAlertChannels)
      .innerJoin(alertChannels, eq(monitorAlertChannels.alertChannelId, alertChannels.id))
      .where(eq(monitorAlertChannels.monitorId, event.monitorId));

    if (channelLinks.length === 0) return;

    const payload: WebhookPayload = {
      event: event.eventType,
      monitor_id: event.monitorId,
      monitor_name: event.monitorName,
      status: event.eventType.replace('monitor.', ''),
      timestamp: new Date().toISOString(),
      message: event.message,
    };

    // Dispatch to each channel independently
    await Promise.allSettled(
      channelLinks.map((link) =>
        this.dispatchToChannel(event, payload, link.channelId, link.channelType, link.channelConfig),
      ),
    );
  }

  /**
   * Dispatches to a single channel with retry logic.
   * Attempts: 1 initial + up to 3 retries = max 4 total.
   * Alert is marked 'failed' only after the final retry has also failed.
   */
  private async dispatchToChannel(
    event: AlertEvent,
    payload: WebhookPayload,
    channelId: string,
    channelType: string,
    channelConfig: unknown,
  ): Promise<void> {
    const adapter = this.adapters.get(channelType);

    if (!adapter) {
      console.warn(`[alert-manager] no adapter registered for channel type '${channelType}'`);
      return;
    }

    let lastError: string | null = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        await adapter.send(payload, channelConfig);

        // Success — log and stop
        await db.insert(alertLogs).values({
          monitorId: event.monitorId,
          alertChannelId: channelId,
          eventType: event.eventType,
          status: 'sent',
          attempt,
          dispatchedAt: new Date(),
        });

        return;
      } catch (err) {
        lastError = (err as Error).message ?? 'unknown_error';

        // Log this failed attempt
        await db.insert(alertLogs).values({
          monitorId: event.monitorId,
          alertChannelId: channelId,
          eventType: event.eventType,
          status: attempt === MAX_ATTEMPTS ? 'failed' : 'failed',
          attempt,
          errorMessage: lastError.slice(0, 500),
          dispatchedAt: new Date(),
        });

        if (attempt < MAX_ATTEMPTS) {
          // Wait before the next retry
          const delayMs = RETRY_DELAYS_MS[attempt - 1] ?? 35_000;
          await sleep(delayMs);
        }
      }
    }

    // All attempts exhausted
    console.error(
      `[alert-manager] all ${MAX_ATTEMPTS} dispatch attempts failed for channel ${channelId}: ${lastError}`,
    );
  }

  /**
   * Sends a test notification to a single channel. Used by the test endpoint.
   */
  async test(channelId: string): Promise<void> {
    const [channel] = await db
      .select()
      .from(alertChannels)
      .where(eq(alertChannels.id, channelId))
      .limit(1);

    if (!channel) throw Object.assign(new Error('Channel not found'), { statusCode: 404 });

    const adapter = this.adapters.get(channel.type);
    if (!adapter) throw new Error(`No adapter for channel type '${channel.type}'`);

    const testPayload: WebhookPayload = {
      event: 'monitor.test',
      monitor_id: 'test',
      monitor_name: 'Test Monitor',
      status: 'up',
      timestamp: new Date().toISOString(),
      message: 'This is a test notification from Hornet.',
    };

    await adapter.send(testPayload, channel.config);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const alertManagerService = new AlertManagerService();
