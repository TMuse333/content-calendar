import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev only: lets the local rehearsal be opened from another device on the Wi-Fi or a demo
  // tunnel (DEV_ORIGINS="192.168.2.118,*.ngrok-free.dev"). Unset everywhere else.
  ...(process.env.DEV_ORIGINS ? { allowedDevOrigins: process.env.DEV_ORIGINS.split(",") } : {}),
  // Demo tunnel only: onboard and the client home share one public address, so the strategy
  // app's page files get their own path (ASSET_PREFIX="/s-assets"). Unset everywhere else.
  ...(process.env.ASSET_PREFIX ? { assetPrefix: process.env.ASSET_PREFIX } : {}),
};

export default nextConfig;
