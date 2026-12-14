import type { NextConfig } from 'next'
const config: NextConfig = {
  devIndicators: false,
  transpilePackages: ['@clara/engine', '@clara/agent'],
  poweredByHeader: false,
}
export default config
