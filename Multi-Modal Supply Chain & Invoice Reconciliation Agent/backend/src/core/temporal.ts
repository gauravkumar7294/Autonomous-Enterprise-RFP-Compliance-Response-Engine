import { Client, Connection } from "@temporalio/client";
import { config } from "./config.js";

/** Connection options shared by the client and the worker. An API key (Temporal Cloud) turns TLS on. */
export const temporalConnectionOptions = () => ({
  address: config.TEMPORAL_ADDRESS,
  ...(config.TEMPORAL_API_KEY ? { apiKey: config.TEMPORAL_API_KEY } : {}),
});

let clientPromise: Promise<Client> | null = null;

/** Lazily connected Temporal client (pure JS gRPC: works in the API, the worker and scripts). */
export function getTemporalClient(): Promise<Client> {
  clientPromise ??= Connection.connect(temporalConnectionOptions())
    .then((connection) => new Client({ connection, namespace: config.TEMPORAL_NAMESPACE }))
    .catch((err) => {
      clientPromise = null;
      throw err;
    });
  return clientPromise;
}

export async function closeTemporalClient(): Promise<void> {
  if (!clientPromise) return;
  const client = await clientPromise.catch(() => null);
  clientPromise = null;
  await client?.connection.close();
}
