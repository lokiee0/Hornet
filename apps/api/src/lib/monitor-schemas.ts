import { z } from 'zod';

// ─── Base fields shared by all monitor types ──────────────────────────────────

const baseMonitorSchema = z.object({
  name: z.string().min(1).max(255),
  checkIntervalSeconds: z
    .number()
    .int()
    .min(60, { message: 'Minimum check interval is 60 seconds on the Free plan' }),
  timeoutSeconds: z.number().int().min(5).max(60).default(30),
  degradationThresholdMs: z.number().int().min(500).max(10000).default(2000),
  isSensitive: z.boolean().default(false),
});

// ─── HTTP monitor ─────────────────────────────────────────────────────────────

export const createHttpMonitorSchema = baseMonitorSchema.extend({
  type: z.literal('http'),
  target: z
    .string()
    .url({ message: 'Target must be a valid HTTP or HTTPS URL' })
    .refine((v) => v.startsWith('http://') || v.startsWith('https://'), {
      message: 'Target must use the http or https scheme',
    }),
  expectedStatusCode: z.number().int().min(100).max(599).optional(),
  keyword: z.string().max(500).optional(),
  customHeaders: z.record(z.string()).optional(),
});

// ─── TCP monitor ──────────────────────────────────────────────────────────────

export const createTcpMonitorSchema = baseMonitorSchema.extend({
  type: z.literal('tcp'),
  target: z.string().min(1, { message: 'Hostname is required' }),
  port: z
    .number()
    .int()
    .min(1, { message: 'Port must be between 1 and 65535' })
    .max(65535, { message: 'Port must be between 1 and 65535' }),
  bannerExpected: z.string().optional(),
});

// ─── Discriminated union ──────────────────────────────────────────────────────

export const createMonitorSchema = z.discriminatedUnion('type', [
  createHttpMonitorSchema,
  createTcpMonitorSchema,
]);

// For updates every field is optional, type is still required for discrimination
export const updateMonitorSchema = z.discriminatedUnion('type', [
  createHttpMonitorSchema.partial().required({ type: true }),
  createTcpMonitorSchema.partial().required({ type: true }),
]);

export type CreateMonitorInput = z.infer<typeof createMonitorSchema>;
export type UpdateMonitorInput = z.infer<typeof updateMonitorSchema>;
