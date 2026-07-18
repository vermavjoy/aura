import { defineMiddleware } from 'astro:middleware';
import { setRuntimeEnv } from './lib/db';

/**
 * Astro Middleware
 *
 * Runs before every request. Injects Node.js process.env into the DB layer
 * so getDb() can resolve MONGODB_URI etc. from the .env file.
 *
 * Note: This project uses @astrojs/node adapter. All env vars are available
 * directly via process.env — no Cloudflare runtime needed.
 */
export const onRequest = defineMiddleware(async (_context, next) => {
  // On Node.js, env vars are always in process.env
  if (typeof process !== 'undefined' && process.env) {
    setRuntimeEnv(process.env as Record<string, string>);
  }
  return next();
});
