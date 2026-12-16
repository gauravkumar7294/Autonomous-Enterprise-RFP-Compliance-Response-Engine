/**
 * Sign-in is switched off for now: the app opens straight to the dashboard as a built-in admin.
 * Set NEXT_PUBLIC_REQUIRE_LOGIN=1 (and AUTH_ENABLED=true on the API) to bring back
 * the login page, roles and forgot-password flow. Nothing was deleted.
 */
export const LOGIN_REQUIRED = process.env.NEXT_PUBLIC_REQUIRE_LOGIN === "1";
