import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // No framework fingerprint in responses.
  poweredByHeader: false,
};

export default nextConfig;
