import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Project-level AI collaboration rules are maintained separately.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
