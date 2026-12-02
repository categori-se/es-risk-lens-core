import {appUrls,localPreviewRedirectUris} from "./platform-config.js";
import {invitationFromLocation} from "./invitation-return.js";

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const configurationError = "Use an exact authenticated API origin: a reviewed ESIA HTTPS API, or an HTTP API on the preview's loopback hostname. Credentials, paths, queries and fragments are not supported.";

export function isLoopbackOrigin(origin) {
  try {
    const url = new URL(origin);
    return ["http:", "https:"].includes(url.protocol) && loopbackHosts.has(url.hostname) && url.origin === origin;
  } catch { return false; }
}

/** Validate an explicit development destination without contacting it. */
export function validateDevelopmentApiBase(value = "", {origin} = {}) {
  if (value === "") return "";
  if (typeof value !== "string" || value.length > 2048 || !/^https?:\/\/[^/?#]+\/?$/i.test(value) || /[\s<>\\]/.test(value) || /^https?:\/\/[^/?#]*@/i.test(value)) throw Error(configurationError);
  let url;
  try { url = new URL(value); } catch { throw Error(configurationError); }
  if (url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) throw Error(configurationError);
  const reviewedHttps = url.protocol === "https:" && (url.origin === "https://api.esia.categori.se" || /^https:\/\/[a-z0-9]+\.execute-api\.us-east-1\.amazonaws\.com$/.test(url.origin) || url.origin === origin);
  const localApi = url.protocol === "http:" && loopbackHosts.has(url.hostname);
  if (!reviewedHttps && !localApi) throw Error(configurationError);
  if (localApi && origin !== undefined && (!isLoopbackOrigin(origin) || url.hostname !== new URL(origin).hostname)) throw Error(configurationError);
  return url.origin;
}

/** A preview marker changes only loopback pages; isolated fixtures stay unchanged. */
export function devApiState(view = globalThis.window) {
  const origin = view?.location?.origin;
  const local = isLoopbackOrigin(origin), active = local && view?.ESIA_DEV_RUNTIME === true;
  const callbackAllowed = !local || localPreviewRedirectUris.includes(`${origin}/`);
  let apiBase = "", error;
  try {
    apiBase = validateDevelopmentApiBase(view?.ESIA_API_BASE_URL ?? "", {origin});
  } catch (cause) { error = cause.message; }
  const configured = Boolean(apiBase);
  if (active && !error && !configured) error = "This development preview has no authenticated API. Set ESIA_DEV_API_BASE_URL to your explicitly selected backend origin and restart npm run dev, or open the demo or local workspace.";
  if (active && !error && !callbackAllowed) error = "This preview address has no registered sign-in callback. Use http://localhost or http://127.0.0.1 on port 3000, 3001 or 3002.";
  return {active, configured, apiBase, callbackAllowed, ...(error ? {error} : {})};
}

export function previewUsesHostedAuth(view = globalThis.window) {
  const state = devApiState(view);
  return state.active && !state.configured;
}

export function hostedAuthHref(action = "sign-in", sourceHref) {
  if (!["sign-in", "register", "reset-password"].includes(action)) throw new TypeError("Choose a supported sign-in action.");
  const url = new URL("/", appUrls.productionOrigin);
  url.searchParams.set("auth", action);
  const invitation = action === "sign-in" && sourceHref ? invitationFromLocation(sourceHref) : null;
  if (invitation) {
    url.searchParams.set("invitation", invitation.invitation_id);
    url.hash = new URLSearchParams({invitation_token: invitation.token, invitation_revision: String(invitation.expected_revision)}).toString();
  }
  return url.href;
}

export function signInHref(view = globalThis.window) {
  return previewUsesHostedAuth(view) ? hostedAuthHref("sign-in", view?.location?.href) : "/workspaces?auth=sign-in";
}
