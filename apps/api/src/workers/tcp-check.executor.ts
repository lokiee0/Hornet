import net from 'node:net';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TcpCheckConfig {
  target: string;
  port: number;
  timeoutSeconds: number;
  bannerExpected?: string | null;
}

export interface TcpCheckResult {
  status: 'up' | 'down';
  connectionTimeMs: number | null;
  reason: string | null;
}

// ─── Executor ─────────────────────────────────────────────────────────────────

export class TcpCheckExecutor {
  run(config: TcpCheckConfig): Promise<TcpCheckResult> {
    const { target, port, timeoutSeconds, bannerExpected } = config;
    const start = Date.now();

    return new Promise<TcpCheckResult>((resolve) => {
      const socket = new net.Socket();
      let settled = false;

      const finish = (result: TcpCheckResult) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(result);
      };

      socket.setTimeout(timeoutSeconds * 1000);

      socket.connect(port, target, () => {
        const connectionTimeMs = Date.now() - start;

        // If no banner validation required, we're done
        if (!bannerExpected) {
          finish({ status: 'up', connectionTimeMs, reason: null });
          return;
        }

        // Read up to 1 KB for banner validation
        let bannerBuffer = '';
        socket.on('data', (chunk: Buffer) => {
          bannerBuffer += chunk.toString('utf8');
          if (bannerBuffer.length >= 1024) {
            socket.destroy();
          }
        });

        // Give the server 3 seconds to send a banner
        const bannerTimer = setTimeout(() => {
          if (bannerExpected && !bannerBuffer.includes(bannerExpected)) {
            finish({
              status: 'down',
              connectionTimeMs,
              reason: 'banner_mismatch',
            });
          } else {
            finish({ status: 'up', connectionTimeMs, reason: null });
          }
        }, 3000);

        socket.on('close', () => {
          clearTimeout(bannerTimer);
          if (!settled) {
            if (bannerExpected && !bannerBuffer.includes(bannerExpected)) {
              finish({ status: 'down', connectionTimeMs, reason: 'banner_mismatch' });
            } else {
              finish({ status: 'up', connectionTimeMs, reason: null });
            }
          }
        });
      });

      socket.on('timeout', () => {
        finish({ status: 'down', connectionTimeMs: Date.now() - start, reason: 'timeout' });
      });

      socket.on('error', (err: NodeJS.ErrnoException) => {
        const connectionTimeMs = Date.now() - start;
        if (err.code === 'ECONNREFUSED') {
          finish({ status: 'down', connectionTimeMs, reason: 'connection_refused' });
        } else if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') {
          finish({ status: 'down', connectionTimeMs, reason: 'dns_failure' });
        } else {
          finish({ status: 'down', connectionTimeMs, reason: err.message.slice(0, 200) });
        }
      });
    });
  }
}

export const tcpCheckExecutor = new TcpCheckExecutor();
