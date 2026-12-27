import type { NextConfig } from "next";

const apiOrigin = process.env.INTERNAL_API_ORIGIN || "http://localhost:8000";

const nextConfig: NextConfig = {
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
