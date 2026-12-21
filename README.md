# nixie.online

Personal website built with Astro and deployed to Vercel.

## Guestbook storage

The guestbook uses Upstash Redis over its REST API. Connect an Upstash Redis database to the Vercel project. The Vercel integration's `KV_REST_API_URL` and `KV_REST_API_TOKEN` variables are supported; the standard Upstash names below are also accepted:

- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`

Set either pair in `.env` to run the guestbook locally. Keep credentials private and do not commit `.env`.

The guestbook is available at `/guestbook`; its API stores the 50 newest entries. Blog post comments use the same Redis database and retain the 100 newest comments per post.

## Guestbook CAPTCHA

Guestbook signatures and blog comments require hCaptcha verification. Create an hCaptcha site for your domain and add both variables to the Vercel environments you deploy:

- `PUBLIC_HCAPTCHA_SITE_KEY` (public site key, available at build time)
- `HCAPTCHA_SECRET_KEY` (private server-side secret)

Redeploy after adding or changing the site key. The server rejects signatures and comments when either key is missing or the CAPTCHA response is invalid.
