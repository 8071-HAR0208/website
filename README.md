# nixie.online

Personal website built with Astro and deployed to Vercel.

## Guestbook storage

The guestbook uses Upstash Redis over its REST API. Connect an Upstash Redis database to the Vercel project and make these environment variables available to the deployment:

- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`

Set the same variables in `.env` to run the guestbook locally. Keep credentials private and do not commit `.env`.

The guestbook is available at `/guestbook`; its API stores the 50 newest entries.
