import { eq, and, isNull } from 'drizzle-orm';
import { db } from '../lib/db.js';
import { incidents, incidentEvents, monitors } from '@hornet/db';
import { alertManagerService } from './alert-manager.service.js';
import { onStateChange, type StateChangeEvent } from '../workers/check.worker.js';

// ─── IncidentManagerService ───────────────────────────────────────────────────

export class IncidentManagerService {
  /**
   * Registers listeners on the check worker's state-change event bus.
   * Must be called once during application startup.
   */
  registerHandlers(): void {
    onStateChange(async (event) => {
      await this.handleStateChange(event);
    });
  }

  /**
   * Handles a monitor state-change event:
   * - 'down'     → open a new Incident (unless one is already open)
   * - 'up'       → resolve the open Incident
   * - 'degraded' → do NOT create an Incident (per Req 1.12)
   */
  async handleStateChange(event: StateChangeEvent): Promise<void> {
    const { monitorId, workspaceId, newState, previousState, checkResultId } = event;

    if (newState === 'down') {
      await this.openIncident(monitorId, workspaceId, checkResultId);
      await this.dispatchAlert(event, 'monitor.down');
    } else if (newState === 'up' && previousState === 'down') {
      await this.resolveIncident(monitorId, checkResultId);
      await this.dispatchAlert(event, 'monitor.up');
    } else if (newState === 'degraded') {
      // Degraded does NOT create an incident — only dispatch a warning alert
      await this.dispatchAlert(event, 'monitor.degraded');
    }
  }

  /**
   * Opens a new incident for the monitor.
   * Does nothing if an open incident already exists (idempotent).
   */
  private async openIncident(
    monitorId: string,
    workspaceId: string,
    triggerCheckId: string,
  ): Promise<void> {
    // Check for existing open incident
    const [existing] = await db
      .select({ id: incidents.id })
      .from(incidents)
      .where(and(eq(incidents.monitorId, monitorId), eq(incidents.status, 'open')))
      .limit(1);

    if (existing) return; // already open — skip

    await db.insert(incidents).values({
      workspaceId,
      monitorId,
      status: 'open',
      triggerCheckId,
      detectedAt: new Date(),
    });
  }

  /**
   * Resolves the open incident for a monitor.
   * Records the resolved_at timestamp and computes duration_minutes.
   */
  private async resolveIncident(monitorId: string, checkResultId: string): Promise<void> {
    const [incident] = await db
      .select()
      .from(incidents)
      .where(and(eq(incidents.monitorId, monitorId), eq(incidents.status, 'open')))
      .limit(1);

    if (!incident) return; // no open incident to resolve

    const resolvedAt = new Date();
    const durationMinutes = Math.floor(
      (resolvedAt.getTime() - incident.detectedAt.getTime()) / 60_000,
    );

    await db
      .update(incidents)
      .set({
        status: 'resolved',
        resolvedAt,
        durationMinutes,
        updatedAt: new Date(),
      })
      .where(eq(incidents.id, incident.id));

    // Append a resolution event to the timeline
    await db.insert(incidentEvents).values({
      incidentId: incident.id,
      checkResultId,
      message: `Monitor recovered. Incident duration: ${durationMinutes} minute(s).`,
      occurredAt: resolvedAt,
    });
  }

  /**
   * Appends a check result as a timeline event on any open incident for the monitor.
   * Called after every check result is persisted.
   */
  async appendTimelineEvent(
    monitorId: string,
    checkResultId: string,
    message: string,
  ): Promise<void> {
    const [incident] = await db
      .select({ id: incidents.id })
      .from(incidents)
      .where(and(eq(incidents.monitorId, monitorId), eq(incidents.status, 'open')))
      .limit(1);

    if (!incident) return;

    await db.insert(incidentEvents).values({
      incidentId: incident.id,
      checkResultId,
      message,
      occurredAt: new Date(),
    });
  }

  /**
   * Dispatches an alert event via the AlertManagerService.
   */
  private async dispatchAlert(event: StateChangeEvent, eventType: 'monitor.down' | 'monitor.up' | 'monitor.degraded'): Promise<void> {
    // Load monitor name for the alert payload
    const [monitor] = await db
      .select({ name: monitors.name })
      .from(monitors)
      .where(eq(monitors.id, event.monitorId))
      .limit(1);

    if (!monitor) return;

    const messages: Record<string, string> = {
      'monitor.down': `${monitor.name} is DOWN.`,
      'monitor.up': `${monitor.name} has recovered and is UP.`,
      'monitor.degraded': `${monitor.name} is responding slowly (degraded).`,
    };

    await alertManagerService.dispatch({
      monitorId: event.monitorId,
      workspaceId: event.workspaceId,
      eventType,
      monitorName: monitor.name,
      message: messages[eventType] ?? eventType,
    });
  }
}

export const incidentManagerService = new IncidentManagerService();
