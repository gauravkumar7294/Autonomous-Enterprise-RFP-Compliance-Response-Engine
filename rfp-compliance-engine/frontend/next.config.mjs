// On Vercel the API is served from the same domain (/api/* is routed to the API service), so the
// browser calls relative /api/v1 URLs. Elsewhere NEXT_PUBLIC_API_URL is used as given.
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? (process.env.VERCEL ? "" : undefined);

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  ...(apiUrl !== undefined ? { env: { NEXT_PUBLIC_API_URL: apiUrl } } : {}),
};
export default nextConfig;
