import nodemailer from 'nodemailer';
import { env } from '@hornet/shared';
import type { ChannelAdapter, WebhookPayload } from '../services/alert-manager.service.js';

// ─── Email channel config (stored in alert_channels.config) ──────────────────

interface EmailChannelConfig {
  to: string;
}

// ─── Status → subject/body helpers ───────────────────────────────────────────

function buildSubject(payload: WebhookPayload): string {
  const statusIcon = payload.event === 'monitor.up' ? '✅' : payload.event === 'monitor.degraded' ? '⚠️' : '🔴';
  const statusText = payload.event === 'monitor.up' ? 'Recovered' : payload.event === 'monitor.degraded' ? 'Degraded' : 'Down';
  return `${statusIcon} [Hornet] ${payload.monitor_name} is ${statusText}`;
}

function buildHtml(payload: WebhookPayload): string {
  const color = payload.event === 'monitor.up' ? '#22c55e' : payload.event === 'monitor.degraded' ? '#f59e0b' : '#ef4444';
  const statusText = payload.status.toUpperCase();

  return `
<!DOCTYPE html>
<html>
<body style="font-family: sans-serif; background: #f9fafb; padding: 24px;">
  <div style="max-width: 480px; margin: 0 auto; background: white; border-radius: 8px; padding: 24px; border: 1px solid #e5e7eb;">
    <h2 style="margin: 0 0 16px; color: #111827;">🐝 Hornet Alert</h2>
    <div style="background: ${color}; color: white; border-radius: 6px; padding: 12px 16px; margin-bottom: 16px; font-size: 18px; font-weight: bold;">
      ${statusText}
    </div>
    <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
      <tr>
        <td style="padding: 8px 0; color: #6b7280; width: 120px;">Monitor</td>
        <td style="padding: 8px 0; font-weight: 500;">${payload.monitor_name}</td>
      </tr>
      <tr>
        <td style="padding: 8px 0; color: #6b7280;">Event</td>
        <td style="padding: 8px 0;">${payload.event}</td>
      </tr>
      <tr>
        <td style="padding: 8px 0; color: #6b7280;">Message</td>
        <td style="padding: 8px 0;">${payload.message}</td>
      </tr>
      <tr>
        <td style="padding: 8px 0; color: #6b7280;">Time</td>
        <td style="padding: 8px 0;">${new Date(payload.timestamp).toUTCString()}</td>
      </tr>
    </table>
    <p style="margin: 16px 0 0; font-size: 12px; color: #9ca3af;">Sent by Hornet Monitoring</p>
  </div>
</body>
</html>
  `.trim();
}

// ─── Transporter (singleton, lazy-initialised) ────────────────────────────────

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter {
  if (transporter) return transporter;

  if (!env.SMTP_HOST) {
    throw new Error('SMTP_HOST is not configured. Set it in your .env file to enable email alerts.');
  }

  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT ?? 587,
    secure: (env.SMTP_PORT ?? 587) === 465,
    auth:
      env.SMTP_USER && env.SMTP_PASS
        ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
        : undefined,
  });

  return transporter;
}

// ─── Adapter ──────────────────────────────────────────────────────────────────

export const emailAdapter: ChannelAdapter = {
  async send(payload: WebhookPayload, config: unknown): Promise<void> {
    const { to } = config as EmailChannelConfig;

    if (!to) {
      throw new Error('Email channel config is missing the "to" field');
    }

    const transport = getTransporter();

    await transport.sendMail({
      from: env.SMTP_FROM ?? 'noreply@hornet.app',
      to,
      subject: buildSubject(payload),
      html: buildHtml(payload),
    });
  },
};
