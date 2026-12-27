import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev only: lets the local rehearsal be opened from another device on the same Wi-Fi
  // (DEV_ORIGINS="192.168.2.113"). Unset everywhere else, so nothing changes in production.
  ...(process.env.DEV_ORIGINS ? { allowedDevOrigins: process.env.DEV_ORIGINS.split(",") } : {}),
};

export default nextConfig;
