import { Redis } from 'ioredis';
import { env } from '@hornet/shared';

export const redis = new Redis(env.REDIS_URL);
