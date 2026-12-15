/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  ...(process.env.DS_WINDOWS_BUILD === '1' ? { typescript: { tsconfigPath: 'tsconfig.release.json' } } : {}),
  // Lets `next build` run next to a running `next dev` without sharing `.next`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  webpack(config) {
    // onnxruntime-web references its own bundle with `new URL("ort….mjs", import.meta.url)` (for its
    // optional proxy worker). Webpack would emit that file as an asset, and the production minifier
    // fails on it because it is not parsed as a module. We never use the proxy (ORT already runs in our
    // own worker and loads its WASM runtime from /ort/), so skip asset handling for that package.
    config.module.rules.push({
      test: /\.m?js$/,
      include: /[\\/]onnxruntime-web[\\/]/,
      parser: { url: false, worker: false },
    });
    return config;
  },
};

export default nextConfig;
