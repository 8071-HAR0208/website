import { createHash } from 'node:crypto';
import { Redis } from '@upstash/redis';

export interface HcaptchaConfig {
  secret: string;
  siteKey: string;
}

export function getRedisClient() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? new Redis({ url, token }) : null;
}

export function getHcaptchaConfig(): HcaptchaConfig | null {
  const secret = process.env.HCAPTCHA_SECRET_KEY;
  const siteKey = process.env.PUBLIC_HCAPTCHA_SITE_KEY;
  return secret && siteKey ? { secret, siteKey } : null;
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export async function verifyHcaptcha(token: string, config: HcaptchaConfig): Promise<boolean> {
  const response = await fetch('https://api.hcaptcha.com/siteverify', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      secret: config.secret,
      response: token,
      sitekey: config.siteKey,
    }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(`hCaptcha verification returned HTTP ${response.status}.`);
  }

  const result: unknown = await response.json();
  return (
    typeof result === 'object'
    && result !== null
    && 'success' in result
    && result.success === true
  );
}

export async function claimRateLimit(
  redis: Redis,
  request: Request,
  scope: string,
  seconds: number,
): Promise<boolean> {
  const forwardedFor = request.headers.get('x-vercel-forwarded-for')
    ?? request.headers.get('x-forwarded-for')
    ?? 'unknown';
  const clientIp = forwardedFor.split(',')[0].trim();
  const ipHash = createHash('sha256').update(clientIp).digest('hex');
  const result = await redis.set(`${scope}:rate:${ipHash}`, '1', { nx: true, ex: seconds });
  return result === 'OK';
}
