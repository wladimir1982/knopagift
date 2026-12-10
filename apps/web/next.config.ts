import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cached by default, revalidated by tag (ADR-0002).
  cacheComponents: true,
  // Recommended for new Cache Components apps; becomes the default in the next major release.
  partialPrefetching: true,
};

export default nextConfig;
