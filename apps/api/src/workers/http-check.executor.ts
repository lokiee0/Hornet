import { fetch, type RequestInit } from 'undici';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface HttpCheckConfig {
  target: string;
  timeoutSeconds: number;
  expectedStatusCode?: number | null;
  keyword?: string | null;
  customHeaders?: Record<string, string> | null;
  isSensitive: boolean;
}

export interface HttpCheckResult {
  status: 'up' | 'down' | 'degraded';
  statusCode: number | null;
  responseTimeMs: number | null;
  reason: string | null;
  /** Raw response body — only populated for non-sensitive monitors, max 10 KB */
  responseBody: string | null;
}

// ─── Executor ─────────────────────────────────────────────────────────────────

export class HttpCheckExecutor {
  async run(config: HttpCheckConfig): Promise<HttpCheckResult> {
    const {
      target,
      timeoutSeconds,
      expectedStatusCode,
      keyword,
      customHeaders,
      isSensitive,
    } = config;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

    const start = Date.now();

    try {
      const init: RequestInit = {
        method: 'GET',
        signal: controller.signal,
        headers: customHeaders ?? {},
        redirect: 'follow',
      };

      const response = await fetch(target, init);
      const responseTimeMs = Date.now() - start;
      const statusCode = response.status;

      // Read body (max 10 KB)
      const rawBody = await response.text();
      const body = rawBody.slice(0, 10 * 1024);
      const responseBody = isSensitive ? null : body;

      // Keyword validation
      if (keyword && !body.includes(keyword)) {
        return {
          status: 'down',
          statusCode,
          responseTimeMs,
          reason: 'keyword_not_found',
          responseBody,
        };
      }

      // Status code check
      const expected = expectedStatusCode ?? 200;
      if (statusCode !== expected) {
        return {
          status: 'down',
          statusCode,
          responseTimeMs,
          reason: `unexpected_status_code:${statusCode}`,
          responseBody,
        };
      }

      return {
        status: 'up',
        statusCode,
        responseTimeMs,
        reason: null,
        responseBody,
      };
    } catch (err: unknown) {
      const responseTimeMs = Date.now() - start;

      if ((err as Error).name === 'AbortError') {
        return { status: 'down', statusCode: null, responseTimeMs, reason: 'timeout', responseBody: null };
      }

      const message = (err as Error).message ?? 'unknown_error';

      if (message.includes('ECONNREFUSED')) {
        return { status: 'down', statusCode: null, responseTimeMs, reason: 'connection_refused', responseBody: null };
      }
      if (message.includes('ENOTFOUND') || message.includes('EAI_AGAIN')) {
        return { status: 'down', statusCode: null, responseTimeMs, reason: 'dns_failure', responseBody: null };
      }
      if (message.includes('certificate') || message.includes('SSL') || message.includes('TLS')) {
        return { status: 'down', statusCode: null, responseTimeMs, reason: 'tls_failure', responseBody: null };
      }

      return { status: 'down', statusCode: null, responseTimeMs, reason: message.slice(0, 200), responseBody: null };
    } finally {
      clearTimeout(timer);
    }
  }
}

export const httpCheckExecutor = new HttpCheckExecutor();
