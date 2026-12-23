/** @type {import('next').NextConfig} */
const nextConfig = {
  // Standalone server for the Docker image. The browser only talks to this app; the route
  // src/app/api/engine/[...path] forwards to the engine with the API key added server-side.
  output: "standalone",
};
export default nextConfig;
