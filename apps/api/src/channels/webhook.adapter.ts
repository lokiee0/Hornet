import { createHmac } from 'node:crypto';
import { fetch } from 'undici';
import type { ChannelAdapter, WebhookPayload } from '../services/alert-manager.service.js';

// ─── Webhook channel config (stored in alert_channels.config) ─────────────────

interface WebhookChannelConfig {
  url: string;
  /** Optional HMAC-SHA256 signing secret. If provided, adds X-Hornet-Signature header. */
  secret?: string;
}

// ─── Adapter ──────────────────────────────────────────────────────────────────

export const webhookAdapter: ChannelAdapter = {
  async send(payload: WebhookPayload, config: unknown): Promise<void> {
    const { url, secret } = config as WebhookChannelConfig;

    if (!url) {
      throw new Error('Webhook channel config is missing the "url" field');
    }

    const body = JSON.stringify(payload);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'Hornet-Monitor/1.0',
    };

    // Optionally sign the payload with HMAC-SHA256
    if (secret) {
      const signature = createHmac('sha256', secret).update(body).digest('hex');
      headers['X-Hornet-Signature'] = `sha256=${signature}`;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(
        `Webhook returned HTTP ${response.status}: ${text.slice(0, 200)}`,
      );
    }
  },
};
