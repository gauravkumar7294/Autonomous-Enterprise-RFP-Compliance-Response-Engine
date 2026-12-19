// The browser calls the API at NEXT_PUBLIC_API_URL (default http://localhost:8000). On Vercel, or
// behind a load balancer that routes /api/* to the API, set it to "" to use same-origin URLs.
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? (process.env.VERCEL ? "" : "http://localhost:8000");

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  env: { NEXT_PUBLIC_API_URL: apiUrl },
};
export default nextConfig;
