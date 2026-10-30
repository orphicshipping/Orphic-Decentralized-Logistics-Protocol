import type { NextConfig } from "next";

const hostBuild = process.env.ORPHIC_BUILD_TARGET === "host";
if (process.env.ORPHIC_BUILD_TARGET && !["host", "container"].includes(process.env.ORPHIC_BUILD_TARGET)) throw new Error("ORPHIC_BUILD_TARGET must be host or container.");

const nextConfig: NextConfig = {
  // Host verification uses installed dependencies. Container builds retain the
  // default standalone dependency bundle required by the existing Dockerfile.
  output: hostBuild ? undefined : "standalone",
  // App images contain the backend build context. Host acceptance/benchmark
  // tools import the outer repository and stay in the separate full tsc gate.
  // This config still checks every application source and the bundle producer.
  typescript: { tsconfigPath: "tsconfig.app.json" },
  outputFileTracingIncludes: {
    "/api/pilot/instruments": ["./src/**/*", "./python/stac_observation.py", "./rust/spatial-index/src/main.rs", "./julia/corridor_delay.jl", "./julia/covariance/**/*"],
    "/api/pilot/replay": ["./src/**/*", "./python/stac_observation.py", "./rust/spatial-index/src/main.rs", "./julia/corridor_delay.jl", "./julia/covariance/**/*"],
    "/api/pilot/acquire": ["./src/**/*", "./python/stac_observation.py", "./rust/spatial-index/src/main.rs", "./julia/corridor_delay.jl", "./julia/covariance/**/*"],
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
      ],
    }]
  },
};

export default nextConfig;
