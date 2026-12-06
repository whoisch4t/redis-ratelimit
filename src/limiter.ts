import { createHash } from 'node:crypto';
import { BUCKET_LUA } from './lua.js';

export interface RedisClient {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  evalsha?(sha: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

export interface LimiterOpts {
  capacity: number;
  /** Tokens added per second */
  refillRate: number;
  prefix?: string;
}

export interface LimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterMs: number;
  resetMs: number;
}

const SCRIPT_SHA = createHash('sha1').update(BUCKET_LUA).digest('hex');

export function createLimiter(redis: RedisClient, opts: LimiterOpts) {
  if (opts.capacity <= 0) throw new Error('capacity must be > 0');
  if (opts.refillRate <= 0) throw new Error('refillRate must be > 0');

  const prefix = opts.prefix ?? 'rl:';

  async function runScript(key: string, cost: number, now: number) {
    const args = [key, opts.capacity, opts.refillRate, now, cost];

    if (redis.evalsha) {
      try {
        return await redis.evalsha(SCRIPT_SHA, 1, ...args);
      } catch (err) {
        // Script not cached in Redis yet, fall back to full EVAL
        if (!(err instanceof Error) || !err.message.includes('NOSCRIPT')) {
          throw err;
        }
      }
    }

    return redis.eval(BUCKET_LUA, 1, ...args);
  }

  async function check(id: string, cost = 1, now = Date.now()): Promise<LimitResult> {
    const res = (await runScript(`${prefix}${id}`, cost, now)) as [number, number, number, number];

    return {
      allowed: res[0] === 1,
      limit: opts.capacity,
      remaining: res[1],
      retryAfterMs: res[2],
      resetMs: res[3],
    };
  }

  return { check };
}

export type Limiter = ReturnType<typeof createLimiter>;
