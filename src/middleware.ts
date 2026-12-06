import type { Limiter, LimitResult } from './limiter.js';

export interface RateLimitReq {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

export interface RateLimitRes {
  setHeader(name: string, value: string | number): unknown;
  status(code: number): this;
  json(body: unknown): unknown;
}

export interface MiddlewareOpts<
  TReq extends RateLimitReq = RateLimitReq,
  TRes extends RateLimitRes = RateLimitRes,
> {
  keyBy?: (req: TReq) => string;
  cost?: number | ((req: TReq) => number);
  onLimit?: (req: TReq, res: TRes, info: LimitResult) => void;
  /** Allow requests through if Redis errors out (default: true) */
  failOpen?: boolean;
}

function getClientIp(req: RateLimitReq): string {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0]!.trim();
  }
  if (Array.isArray(fwd) && fwd[0]) {
    return fwd[0].split(',')[0]!.trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function rateLimit<
  TReq extends RateLimitReq = RateLimitReq,
  TRes extends RateLimitRes = RateLimitRes,
>(limiter: Limiter, opts: MiddlewareOpts<TReq, TRes> = {}) {
  const keyBy = opts.keyBy ?? getClientIp;
  const failOpen = opts.failOpen ?? true;

  return async function rateLimitMiddleware(
    req: TReq,
    res: TRes,
    next: (err?: unknown) => void,
  ) {
    const key = keyBy(req);
    const cost = typeof opts.cost === 'function' ? opts.cost(req) : (opts.cost ?? 1);

    let result: LimitResult;
    try {
      result = await limiter.check(key, cost);
    } catch (err) {
      if (failOpen) return next();
      return next(err);
    }

    res.setHeader('X-RateLimit-Limit', result.limit);
    res.setHeader('X-RateLimit-Remaining', result.remaining);
    res.setHeader('X-RateLimit-Reset', Math.ceil((Date.now() + result.resetMs) / 1000));

    if (!result.allowed) {
      res.setHeader('Retry-After', Math.max(1, Math.ceil(result.retryAfterMs / 1000)));
      if (opts.onLimit) {
        opts.onLimit(req, res, result);
        return;
      }
      res.status(429).json({ error: 'Too many requests' });
      return;
    }

    next();
  };
}
