import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export interface MonitoredErrorEntry {
  id: string;
  timestamp: string;
  source: string;
  message: string;
  statusCode?: number;
  path?: string;
  method?: string;
  context?: Record<string, string | number | boolean>;
}

const MAX_ERROR_HISTORY = 50;
const WEBHOOK_THROTTLE_MS = 60_000;

const startedAtIso = new Date().toISOString();
const startedAtMs = Date.now();

let totalRequests = 0;
let total4xx = 0;
let total5xx = 0;
let lastWorkerHeartbeatAt: string | null = null;
let workerTickCount = 0;

const recentErrors: MonitoredErrorEntry[] = [];
const lastWebhookSentBySource = new Map<string, number>();

function redactSensitiveText(input: string): string {
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/(AIza[0-9A-Za-z\-_]{20,})/g, '[REDACTED_KEY]')
    .replace(/([?&](?:key|api_key|token|client_secret|access_token|refresh_token)=)[^&\s]+/gi, '$1[REDACTED]')
    .slice(0, 600);
}

function isSafeWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function dispatchWebhookAlert(entry: MonitoredErrorEntry): Promise<void> {
  const webhookUrl = process.env.ERROR_WEBHOOK_URL?.trim();
  if (!webhookUrl || !isSafeWebhookUrl(webhookUrl)) return;

  const now = Date.now();
  const prev = lastWebhookSentBySource.get(entry.source) || 0;
  if (now - prev < WEBHOOK_THROTTLE_MS) return;
  lastWebhookSentBySource.set(entry.source, now);

  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: `[NEXORA Production Alert] (${entry.source}) ${entry.message}`,
        service: 'nexora-youtube-studio',
        environment: process.env.NODE_ENV || 'development',
        error: entry,
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Never throw inside error monitoring alert dispatch
  }
}

export function recordWorkerHeartbeat(): void {
  lastWorkerHeartbeatAt = new Date().toISOString();
  workerTickCount += 1;
}

export function recordServerError(
  source: string,
  err: unknown,
  meta?: {
    statusCode?: number;
    path?: string;
    method?: string;
    context?: Record<string, string | number | boolean>;
  }
): MonitoredErrorEntry {
  const rawMessage = err instanceof Error ? err.message : String(err || 'Unknown server error');
  const entry: MonitoredErrorEntry = {
    id: crypto.randomBytes(6).toString('hex'),
    timestamp: new Date().toISOString(),
    source: source.slice(0, 80),
    message: redactSensitiveText(rawMessage),
    statusCode: meta?.statusCode,
    path: meta?.path ? meta.path.slice(0, 160) : undefined,
    method: meta?.method,
    context: meta?.context,
  };

  recentErrors.unshift(entry);
  if (recentErrors.length > MAX_ERROR_HISTORY) {
    recentErrors.length = MAX_ERROR_HISTORY;
  }

  console.error(
    JSON.stringify({
      level: 'error',
      service: 'nexora-youtube-studio',
      ...entry,
    })
  );

  void dispatchWebhookAlert(entry);
  return entry;
}

export function requestMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
    totalRequests += 1;
    res.on('finish', () => {
      if (res.statusCode >= 500) {
        total5xx += 1;
      } else if (res.statusCode >= 400) {
        total4xx += 1;
      }
    });
  }
  next();
}

export function getMemoryStatsMb(): { rss: number; heapUsed: number; heapTotal: number } {
  const usage = process.memoryUsage();
  return {
    rss: Math.round((usage.rss / (1024 * 1024)) * 10) / 10,
    heapUsed: Math.round((usage.heapUsed / (1024 * 1024)) * 10) / 10,
    heapTotal: Math.round((usage.heapTotal / (1024 * 1024)) * 10) / 10,
  };
}

export function getMonitoringSnapshot(): {
  startedAt: string;
  uptimeSec: number;
  environment: string;
  nodeVersion: string;
  memoryMb: { rss: number; heapUsed: number; heapTotal: number };
  worker: {
    lastHeartbeatAt: string | null;
    tickCount: number;
  };
  requests: {
    total: number;
    status4xx: number;
    status5xx: number;
  };
  webhookAlertsConfigured: boolean;
  recentErrorCount: number;
  recentErrors: MonitoredErrorEntry[];
} {
  const webhookRaw = process.env.ERROR_WEBHOOK_URL?.trim() || '';
  return {
    startedAt: startedAtIso,
    uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
    environment: process.env.NODE_ENV || 'development',
    nodeVersion: process.version,
    memoryMb: getMemoryStatsMb(),
    worker: {
      lastHeartbeatAt: lastWorkerHeartbeatAt,
      tickCount: workerTickCount,
    },
    requests: {
      total: totalRequests,
      status4xx: total4xx,
      status5xx: total5xx,
    },
    webhookAlertsConfigured: Boolean(webhookRaw && isSafeWebhookUrl(webhookRaw)),
    recentErrorCount: recentErrors.length,
    recentErrors: [...recentErrors],
  };
}
