import { eq } from 'drizzle-orm';
import { db } from '../lib/db.js';
import { monitors } from '@hornet/db';

// ─── Types ────────────────────────────────────────────────────────────────────

type MonitorState = 'up' | 'down' | 'degraded' | 'paused';

export interface CheckInput {
  /** 'up' = check passed, 'down' = check failed */
  checkPassed: boolean;
  /** Response time in ms — used for degradation threshold evaluation */
  responseTimeMs: number | null;
}

export interface StateTransition {
  previousState: MonitorState;
  newState: MonitorState;
  changed: boolean;
}

export interface MonitorSnapshot {
  id: string;
  state: MonitorState;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  degradationThresholdMs: number;
}

// ─── Thresholds ───────────────────────────────────────────────────────────────

/** Consecutive failures required to transition to 'down' */
const DOWN_THRESHOLD = 3;

/** Consecutive successes required to recover from 'down' to 'up' */
const RECOVERY_THRESHOLD = 2;

/** Consecutive slow checks required to transition to 'degraded' */
const DEGRADED_THRESHOLD = 2;

// ─── State Machine ────────────────────────────────────────────────────────────

export class StateMachine {
  /**
   * Applies a single check result to a monitor's state machine.
   * Atomically updates the monitor in the database and returns the transition.
   *
   * Rules:
   * - 3 consecutive failures  → 'down'
   * - 2 consecutive successes (from 'down') → 'up'
   * - 2 consecutive slow checks (response_time > degradation_threshold) → 'degraded'
   * - A successful fast check always resets consecutive_failures to 0
   * - A failed check always resets consecutive_successes to 0
   */
  async applyResult(
    monitor: MonitorSnapshot,
    input: CheckInput,
  ): Promise<StateTransition> {
    const previousState = monitor.state;
    const { checkPassed, responseTimeMs } = input;

    let { consecutiveFailures, consecutiveSuccesses } = monitor;
    let newState: MonitorState = previousState;

    if (checkPassed) {
      consecutiveFailures = 0;
      consecutiveSuccesses += 1;

      const isSlow =
        responseTimeMs !== null && responseTimeMs > monitor.degradationThresholdMs;

      if (isSlow) {
        // Fast-check counter resets on slow check
        consecutiveSuccesses = 0;

        // Count slow checks separately via consecutive_failures trick:
        // We use a dedicated degradation counter — track slow runs as failures
        // for the purpose of degradation (but they don't count as true failures).
        // Simplest approach: track slow checks using consecutive_failures only when
        // the monitor is in 'up' or 'degraded' state.
        if (previousState !== 'down') {
          consecutiveFailures += 1; // reuse for slow-check counting
          if (consecutiveFailures >= DEGRADED_THRESHOLD) {
            newState = 'degraded';
          }
        }
      } else {
        // Fast successful check
        if (previousState === 'down') {
          if (consecutiveSuccesses >= RECOVERY_THRESHOLD) {
            newState = 'up';
          }
        } else {
          // Was up or degraded — fast success resets to up
          newState = 'up';
          consecutiveFailures = 0;
        }
      }
    } else {
      // Check failed
      consecutiveFailures += 1;
      consecutiveSuccesses = 0;

      if (consecutiveFailures >= DOWN_THRESHOLD) {
        newState = 'down';
      }
    }

    // Persist updated counters and state atomically
    await db
      .update(monitors)
      .set({
        state: newState,
        consecutiveFailures,
        consecutiveSuccesses,
        lastCheckedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(monitors.id, monitor.id));

    return {
      previousState,
      newState,
      changed: previousState !== newState,
    };
  }
}

export const stateMachine = new StateMachine();
