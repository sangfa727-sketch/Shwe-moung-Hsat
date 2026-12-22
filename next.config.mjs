/** @type {import('next').NextConfig} */
// GitHub Pages serves this project under /Shwe-moung-Hsat/.
// The basePath is applied only for the Pages build (GITHUB_PAGES=true,
// set by .github/workflows/pages.yml) so local dev stays at the root.
const isGitHubPages = process.env.GITHUB_PAGES === "true";
const basePath = isGitHubPages ? "/Shwe-moung-Hsat" : "";

const nextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  // Keep static export reliable in constrained CI/container worker limits.
  experimental: { cpus: 1 },
  ...(basePath ? { basePath, assetPrefix: basePath } : {}),
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
};

export default nextConfig;
