import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  // Keep visited pages in the client router cache for 30s so back/forward and tab switches are instant.
  experimental: { staleTimes: { dynamic: 30, static: 180 } },
  images: { formats: ["image/avif", "image/webp"] },
};
export default nextConfig;
