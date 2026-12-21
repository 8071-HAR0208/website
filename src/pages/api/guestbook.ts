import { createHash, randomUUID } from 'node:crypto';
import { Redis } from '@upstash/redis';

export const prerender = false;

const entriesKey = 'guestbook:entries';
const maxEntries = 50;
const maxNameLength = 40;
const maxMessageLength = 500;

interface GuestbookEntry {
  id: string;
  name: string;
  message: string;
  createdAt: string;
}

function getRedis() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? new Redis({ url, token }) : null;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export async function GET() {
  const redis = getRedis();
  if (!redis) {
    return jsonResponse({ error: 'Guestbook storage is not configured.' }, 503);
  }

  try {
    const entries = await redis.lrange<GuestbookEntry>(entriesKey, 0, maxEntries - 1);
    return jsonResponse({ entries });
  } catch (error) {
    console.error('Unable to load guestbook entries.', error);
    return jsonResponse({ error: 'Guestbook is temporarily unavailable.' }, 503);
  }
}

export async function POST({ request }: { request: Request }) {
  const redis = getRedis();
  if (!redis) {
    return jsonResponse({ error: 'Guestbook storage is not configured.' }, 503);
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > 4096) {
    return jsonResponse({ error: 'Entry is too large.' }, 413);
  }

  let payload: unknown;
  try {
    const body = await request.text();
    if (new TextEncoder().encode(body).byteLength > 4096) {
      return jsonResponse({ error: 'Entry is too large.' }, 413);
    }
    payload = JSON.parse(body);
  } catch {
    return jsonResponse({ error: 'Request must contain valid JSON.' }, 400);
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonResponse({ error: 'Entry must include a name and message.' }, 400);
  }

  const name = 'name' in payload && typeof payload.name === 'string' ? payload.name.trim() : '';
  const message = 'message' in payload && typeof payload.message === 'string'
    ? payload.message.trim()
    : '';
  const website = 'website' in payload && typeof payload.website === 'string'
    ? payload.website.trim()
    : '';

  if (website) {
    return jsonResponse({ error: 'Entry could not be accepted.' }, 400);
  }
  if (!name || name.length > maxNameLength) {
    return jsonResponse({ error: `Name must be between 1 and ${maxNameLength} characters.` }, 400);
  }
  if (!message || message.length > maxMessageLength) {
    return jsonResponse({ error: `Message must be between 1 and ${maxMessageLength} characters.` }, 400);
  }

  const captchaToken = 'captchaToken' in payload && typeof payload.captchaToken === 'string'
    ? payload.captchaToken.trim()
    : '';
  if (!captchaToken || captchaToken.length > 4096) {
    return jsonResponse({ error: 'Complete the CAPTCHA before signing.' }, 400);
  }

  const captchaSecret = process.env.HCAPTCHA_SECRET_KEY;
  const captchaSiteKey = process.env.PUBLIC_HCAPTCHA_SITE_KEY;
  if (!captchaSecret || !captchaSiteKey) {
    return jsonResponse({ error: 'Guestbook CAPTCHA is not configured.' }, 503);
  }

  let captchaResult: unknown;
  try {
    const response = await fetch('https://api.hcaptcha.com/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret: captchaSecret,
        response: captchaToken,
        sitekey: captchaSiteKey,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new Error(`hCaptcha verification returned HTTP ${response.status}.`);
    }
    captchaResult = await response.json();
  } catch (error) {
    console.error('Unable to verify guestbook CAPTCHA.', error);
    return jsonResponse({ error: 'CAPTCHA verification is temporarily unavailable.' }, 503);
  }

  if (
    typeof captchaResult !== 'object'
    || captchaResult === null
    || !('success' in captchaResult)
    || captchaResult.success !== true
  ) {
    return jsonResponse({ error: 'CAPTCHA check failed. Please try again.' }, 400);
  }

  const forwardedFor = request.headers.get('x-vercel-forwarded-for')
    ?? request.headers.get('x-forwarded-for')
    ?? 'unknown';
  const clientIp = forwardedFor.split(',')[0].trim();
  const ipHash = createHash('sha256').update(clientIp).digest('hex');

  try {
    const rateLimit = await redis.set(`guestbook:rate:${ipHash}`, '1', { nx: true, ex: 60 });
    if (rateLimit !== 'OK') {
      return jsonResponse({ error: 'Please wait a minute before signing again.' }, 429);
    }

    const entry: GuestbookEntry = {
      id: randomUUID(),
      name,
      message,
      createdAt: new Date().toISOString(),
    };

    await redis.lpush(entriesKey, entry);
    await redis.ltrim(entriesKey, 0, maxEntries - 1);
    return jsonResponse({ entry }, 201);
  } catch (error) {
    console.error('Unable to save guestbook entry.', error);
    return jsonResponse({ error: 'Guestbook is temporarily unavailable.' }, 503);
  }
}
