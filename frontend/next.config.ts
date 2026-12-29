import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {NEXT_PUBLIC_PARTS_ERP_ENABLED: process.env.PARTS_ERP_ORIGIN ? "1" : "0"},
};
export default nextConfig;
