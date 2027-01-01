import { randomUUID } from 'node:crypto';
import {
  claimRateLimit,
  claimReadRateLimit,
  getHcaptchaConfig,
  getRedisClient,
  jsonResponse,
  readRequestBody,
  verifyHcaptcha,
} from '../../lib/server';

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

export async function GET({ request }: { request: Request }) {
  if (!claimReadRateLimit(request, 'guestbook-read', 60, 60)) {
    return jsonResponse({ error: 'Too many guestbook requests. Please try again shortly.' }, 429);
  }

  const redis = getRedisClient();
  if (!redis) {
    return jsonResponse({ error: 'Guestbook storage is not configured.' }, 503);
  }

  try {
    const entries = await redis.lrange<GuestbookEntry>(entriesKey, 0, maxEntries - 1);
    return jsonResponse(
      { entries },
      200,
      'public, max-age=10, s-maxage=10, stale-while-revalidate=30',
    );
  } catch (error) {
    console.error('Unable to load guestbook entries.', error);
    return jsonResponse({ error: 'Guestbook is temporarily unavailable.' }, 503);
  }
}

export async function POST({ request }: { request: Request }) {
  const redis = getRedisClient();
  if (!redis) {
    return jsonResponse({ error: 'Guestbook storage is not configured.' }, 503);
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > 4096) {
    return jsonResponse({ error: 'Entry is too large.' }, 413);
  }

  let payload: unknown;
  try {
    const body = await readRequestBody(request, 4096);
    if (body === null) {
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

  const hcaptchaConfig = getHcaptchaConfig();
  if (!hcaptchaConfig) {
    return jsonResponse({ error: 'Guestbook CAPTCHA is not configured.' }, 503);
  }

  try {
    const withinCaptchaRateLimit = await claimRateLimit(redis, request, 'guestbook-captcha', 10);
    if (!withinCaptchaRateLimit) {
      return jsonResponse({ error: 'Please wait before trying the CAPTCHA again.' }, 429);
    }
  } catch (error) {
    console.error('Unable to apply guestbook CAPTCHA rate limit.', error);
    return jsonResponse({ error: 'Guestbook is temporarily unavailable.' }, 503);
  }

  let captchaVerified: boolean;
  try {
    captchaVerified = await verifyHcaptcha(captchaToken, hcaptchaConfig);
  } catch (error) {
    console.error('Unable to verify guestbook CAPTCHA.', error);
    return jsonResponse({ error: 'CAPTCHA verification is temporarily unavailable.' }, 503);
  }

  if (!captchaVerified) {
    return jsonResponse({ error: 'CAPTCHA check failed. Please try again.' }, 400);
  }

  try {
    const withinRateLimit = await claimRateLimit(redis, request, 'guestbook', 60);
    if (!withinRateLimit) {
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
