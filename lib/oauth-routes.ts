export type OAuthAppContext = "customer" | "shop_owner" | "rider";

const OAUTH_ROUTE: Readonly<Record<OAuthAppContext, string>> = {
  customer: "customer",
  shop_owner: "shop",
  rider: "rider",
};

/**
 * Build the post-OAuth app URL for both root-hosted local development and
 * GitHub Pages project sites. Keep role identifiers separate from URL slugs:
 * Shop Owner's app route is /shop/, not /shop_owner/.
 */
export function googleOAuthCallbackUrl(
  origin: string,
  basePath: string,
  appContext: OAuthAppContext,
): string {
  const normalizedOrigin = origin.replace(/\/+$/, "");
  const trimmedBasePath = basePath.replace(/^\/+|\/+$/g, "");
  const normalizedBasePath = trimmedBasePath ? `/${trimmedBasePath}` : "";
  const callback = `${normalizedOrigin}${normalizedBasePath}/${OAUTH_ROUTE[appContext]}/`;
  return callback;
}
