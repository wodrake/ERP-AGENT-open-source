import type { NextConfig } from "next";

const apiOrigin = process.env.INTERNAL_API_ORIGIN || "http://localhost:8000";

const nextConfig: NextConfig = {
  env: {NEXT_PUBLIC_PARTS_ERP_ENABLED: process.env.PARTS_ERP_ORIGIN ? "1" : "0"},
  async rewrites() {
    const partsOrigin = process.env.PARTS_ERP_ORIGIN;
    return [
      ...(partsOrigin ? [{source: "/erp-api/:path*", destination: partsOrigin + "/erp-api/:path*"}] : []),
      {
        source: "/api/:path*",
        destination: `${apiOrigin}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
