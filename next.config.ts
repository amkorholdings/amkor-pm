import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  // Vendor sign-up sends up to 8 shrunken photos in one server action (Vercel's hard cap is 4.5 MB).
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
};
export default nextConfig;
