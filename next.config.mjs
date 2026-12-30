/** @type {import('next').NextConfig} */
// GitHub Pages serves this project under /Shwe-moung-HSat/.
// The basePath is applied only for the Pages build (GITHUB_PAGES=true,
// set by .github/workflows/pages.yml) so local dev stays at the root.
const isGitHubPages = process.env.GITHUB_PAGES === "true";
const basePath = isGitHubPages ? "/Shwe-moung-HSat" : "";
const isOwnerAndroid = process.env.NEXT_PUBLIC_OWNER_ANDROID === "true";
const appEnvironment = (process.env.NEXT_PUBLIC_APP_ENV ?? "").trim().toLowerCase();

if (isOwnerAndroid && !["development", "production"].includes(appEnvironment)) {
  throw new Error(
    "Owner Android builds require NEXT_PUBLIC_APP_ENV to be exactly 'development' or 'production'.",
  );
}

const nextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  ...(basePath ? { basePath, assetPrefix: basePath } : {}),
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
};

export default nextConfig;
