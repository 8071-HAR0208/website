import { randomUUID } from 'node:crypto';
import { getCollection } from 'astro:content';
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

const maxComments = 100;
const maxNameLength = 40;
const maxCommentLength = 1000;

interface BlogComment {
  id: string;
  name: string;
  message: string;
  createdAt: string;
}

async function isPublishedPost(postId: string) {
  const posts = await getCollection('blog');
  return posts.some((post) => post.id === postId);
}

export async function GET({ request }: { request: Request }) {
  const postId = new URL(request.url).searchParams.get('postId');
  if (!postId || !(await isPublishedPost(postId))) {
    return jsonResponse({ error: 'Blog post not found.' }, 404);
  }
  if (!claimReadRateLimit(request, 'comments-read', 60, 60)) {
    return jsonResponse({ error: 'Too many comment requests. Please try again shortly.' }, 429);
  }

  const redis = getRedisClient();
  if (!redis) {
    return jsonResponse({ error: 'Comment storage is not configured.' }, 503);
  }

  try {
    const comments = await redis.lrange<BlogComment>(`comments:${postId}`, 0, maxComments - 1);
    return jsonResponse(
      { comments },
      200,
      'public, max-age=10, s-maxage=10, stale-while-revalidate=30',
    );
  } catch (error) {
    console.error('Unable to load blog comments.', error);
    return jsonResponse({ error: 'Comments are temporarily unavailable.' }, 503);
  }
}

export async function POST({ request }: { request: Request }) {
  const redis = getRedisClient();
  if (!redis) {
    return jsonResponse({ error: 'Comment storage is not configured.' }, 503);
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > 8192) {
    return jsonResponse({ error: 'Comment is too large.' }, 413);
  }

  let payload: unknown;
  try {
    const body = await readRequestBody(request, 8192);
    if (body === null) {
      return jsonResponse({ error: 'Comment is too large.' }, 413);
    }
    payload = JSON.parse(body);
  } catch {
    return jsonResponse({ error: 'Request must contain valid JSON.' }, 400);
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonResponse({ error: 'Comment must include a name and message.' }, 400);
  }

  const postId = 'postId' in payload && typeof payload.postId === 'string'
    ? payload.postId
    : '';
  if (!postId || !(await isPublishedPost(postId))) {
    return jsonResponse({ error: 'Blog post not found.' }, 404);
  }

  const name = 'name' in payload && typeof payload.name === 'string' ? payload.name.trim() : '';
  const message = 'message' in payload && typeof payload.message === 'string'
    ? payload.message.trim()
    : '';
  const website = 'website' in payload && typeof payload.website === 'string'
    ? payload.website.trim()
    : '';
  const captchaToken = 'captchaToken' in payload && typeof payload.captchaToken === 'string'
    ? payload.captchaToken.trim()
    : '';

  if (website) {
    return jsonResponse({ error: 'Comment could not be accepted.' }, 400);
  }
  if (!name || name.length > maxNameLength) {
    return jsonResponse({ error: `Name must be between 1 and ${maxNameLength} characters.` }, 400);
  }
  if (!message || message.length > maxCommentLength) {
    return jsonResponse({ error: `Comment must be between 1 and ${maxCommentLength} characters.` }, 400);
  }
  if (!captchaToken || captchaToken.length > 4096) {
    return jsonResponse({ error: 'Complete the CAPTCHA before commenting.' }, 400);
  }

  const hcaptchaConfig = getHcaptchaConfig();
  if (!hcaptchaConfig) {
    return jsonResponse({ error: 'Comment CAPTCHA is not configured.' }, 503);
  }

  try {
    const withinCaptchaRateLimit = await claimRateLimit(redis, request, 'comments-captcha', 10);
    if (!withinCaptchaRateLimit) {
      return jsonResponse({ error: 'Please wait before trying the CAPTCHA again.' }, 429);
    }
  } catch (error) {
    console.error('Unable to apply comment CAPTCHA rate limit.', error);
    return jsonResponse({ error: 'Comments are temporarily unavailable.' }, 503);
  }

  let captchaVerified: boolean;
  try {
    captchaVerified = await verifyHcaptcha(captchaToken, hcaptchaConfig);
  } catch (error) {
    console.error('Unable to verify comment CAPTCHA.', error);
    return jsonResponse({ error: 'CAPTCHA verification is temporarily unavailable.' }, 503);
  }
  if (!captchaVerified) {
    return jsonResponse({ error: 'CAPTCHA check failed. Please try again.' }, 400);
  }

  try {
    const withinRateLimit = await claimRateLimit(redis, request, 'comments', 30);
    if (!withinRateLimit) {
      return jsonResponse({ error: 'Please wait before posting another comment.' }, 429);
    }

    const comment: BlogComment = {
      id: randomUUID(),
      name,
      message,
      createdAt: new Date().toISOString(),
    };

    const commentsKey = `comments:${postId}`;
    await redis.lpush(commentsKey, comment);
    await redis.ltrim(commentsKey, 0, maxComments - 1);
    return jsonResponse({ comment }, 201);
  } catch (error) {
    console.error('Unable to save blog comment.', error);
    return jsonResponse({ error: 'Comments are temporarily unavailable.' }, 503);
  }
}
