import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingIncludes: {
    "/api/pilot/instruments": ["./src/**/*", "./python/stac_observation.py", "./rust/spatial-index/src/main.rs", "./julia/corridor_delay.jl"],
    "/api/pilot/replay": ["./src/**/*", "./python/stac_observation.py", "./rust/spatial-index/src/main.rs", "./julia/corridor_delay.jl"],
    "/api/pilot/acquire": ["./src/**/*", "./python/stac_observation.py", "./rust/spatial-index/src/main.rs", "./julia/corridor_delay.jl"],
  },
  turbopack: { root: process.cwd() },
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Content-Security-Policy", value: "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" },
      ],
    }]
  },
};

export default nextConfig;
