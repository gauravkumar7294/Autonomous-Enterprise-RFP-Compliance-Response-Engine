/** @type {import('next').NextConfig} */
const nextConfig = {
  // Standalone server for the Docker image. The browser only ever talks to this app: the BFF route
  // (src/app/api/[...path]/route.ts) forwards to the API with a server-side operator token.
  output: "standalone",
};
export default nextConfig;
