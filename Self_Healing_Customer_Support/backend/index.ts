// Vercel entrypoint. Vercel's Fastify support looks for an app/index/server file that imports
// fastify; the real server (routes + listen) lives in src/main.ts.
import "fastify";
import "./src/main.js";
