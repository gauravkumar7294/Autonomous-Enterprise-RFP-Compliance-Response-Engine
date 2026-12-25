/**
 * An in-process mock SaaS for tests and evals: the real Fastify mock routes, reached through
 * app.inject() instead of the network. Provider clients run their real HTTP code against it.
 */
import Fastify from "fastify";
import { mockSaasRoutes } from "../api/v1/mockSaas.js";
import { MockSaasStore, type MockSaasSeed } from "../mock/store.js";
import type { FetchLike } from "../providers/http.js";
import { buildProviders, type Providers } from "../providers/index.js";

export type InProcessSaas = { store: MockSaasStore; providers: Providers; close: () => Promise<void> };

export async function inProcessSaas(seed: MockSaasSeed, clock?: () => Date): Promise<InProcessSaas> {
  const app = Fastify({ logger: false });
  const store = new MockSaasStore(seed, clock);
  await app.register(mockSaasRoutes, { store, presets: [], resetSeed: () => seed });
  await app.ready();

  const fetchImpl: FetchLike = async (url, init) => {
    const u = new URL(url);
    const res = await app.inject({
      method: (init?.method ?? "GET") as "GET",
      url: u.pathname + u.search,
      headers: (init?.headers ?? {}) as Record<string, string>,
      payload: typeof init?.body === "string" ? init.body : undefined,
    });
    return new Response(res.statusCode === 204 ? null : res.body, { status: res.statusCode, headers: { "content-type": String(res.headers["content-type"] ?? "application/json") } });
  };

  return { store, providers: buildProviders({ fetchImpl, mockBaseUrl: "http://mock.local" }), close: () => app.close() };
}
