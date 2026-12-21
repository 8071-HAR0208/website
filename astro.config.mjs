// @ts-check
import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';

export default defineConfig({
  site: 'https://nixie.online',
  trailingSlash: 'never',
  adapter: vercel(),
});
