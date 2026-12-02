import {createAuthClient} from "../../vendor/app-auth-client/src/index.js";
import {rememberInvitationReturn} from "./invitation-return.js";
import {cognitoAuthConfig} from "./auth-config.js";
import {authReturnPath, authCallbackReturnPath} from "./auth-return.js";
import {loadAuthSessionOnce} from "./auth-session-load.js";
import {devApiState,previewUsesHostedAuth,hostedAuthHref} from "./development-api.js";

const provider = `https://${cognitoAuthConfig.hostedUiDomain}`;
const client = createAuthClient({
  configuration: {
    clientId: cognitoAuthConfig.clientId,
    scopes: cognitoAuthConfig.scopes,
    authorizationEndpoint: `${provider}/oauth2/authorize`,
    tokenEndpoint: `${provider}/oauth2/token`,
    registrationEndpoint: `${provider}/signup`,
    passwordResetEndpoint: `${provider}/forgotPassword`,
    logoutEndpoint: `${provider}/logout`,
    redirectUri: cognitoAuthConfig.redirectUri,
    logoutUri: cognitoAuthConfig.logoutUri
  },
  storageKeys: {sessionKey: "esia.auth.session.v1", pkceKey: "esia.auth.pkce.v1"},
  resolveRedirectUri: () => isLocalhost() ? `${window.location.origin}/` : cognitoAuthConfig.redirectUri,
  resolveLogoutUri: () => isLocalhost() ? `${window.location.origin}/` : cognitoAuthConfig.logoutUri,
  beforeHostedFlow: moveToAuthOrigin,
  capturePkceContext: () => ({returnTo: authReturnPath(window.location.href, window.location.origin)}),
  refreshSession: true,
  groupsClaim: "cognito:groups",
  logoutRedirectParameter: "logout_uri",
  displayNameFallback: "ESIA user"
});

function notifySessionChange() {
  if (typeof window?.dispatchEvent === "function") window.dispatchEvent(new window.Event("esia-auth-session-change"));
}

export async function loadAuthSession() {
  const sourceHref = window.location.href;
  rememberInvitationReturn(sourceHref, sessionStorage);
  try {
    const requested = new URL(window.location.href);
    if (previewUsesHostedAuth(window)) {
      const actions = requested.searchParams.getAll("auth");
      const action = actions.length === 1 && ["sign-in", "register", "reset-password"].includes(actions[0]) ? actions[0] : null;
      const callbackParameters = ["auth", "code", "state", "error", "error_description", "access_token", "id_token", "refresh_token", "token_type", "expires_in"];
      for (const name of callbackParameters) requested.searchParams.delete(name);
      const fragment = new URLSearchParams(requested.hash.slice(1));
      if (callbackParameters.some(name => fragment.has(name))) {
        for (const name of callbackParameters) fragment.delete(name);
        requested.hash = fragment.toString();
      }
      window.history.replaceState({}, document.title, requested.href);
      if (action) {
        moveToAuthOrigin(action, sourceHref);
        return {status: "loading", session: null, error: null};
      }
      return {status: "hosted_only", session: null, error: null};
    }
    let pending;
    try {pending = sessionStorage.getItem("esia.auth.pkce.v1");} catch { /* The auth client reports unavailable storage. */ }
    const callbackReturn = authCallbackReturnPath(requested.href, pending,
      isLocalhost() ? `${window.location.origin}/` : cognitoAuthConfig.redirectUri);
    const development = devApiState(window);
    if (development.active && (!development.configured || !development.callbackAllowed) &&
        !requested.searchParams.has("code") && !requested.searchParams.has("error")) {
      requested.searchParams.delete("auth");
      window.history.replaceState({}, document.title, requested.href);
      return {status: "development_setup", session: null, error: development.error};
    }
    const shortcut = requested.searchParams.getAll("auth").length === 1 && requested.searchParams.get("auth") === "sign-in" &&
      !requested.searchParams.has("code") && !requested.searchParams.has("error");
    // The cover's direct sign-in link also opens an existing usable session.
    // Clear this one-shot intent before checking it so callback errors/reloads
    // cannot start another automatic provider round trip.
    if (shortcut) {
      requested.searchParams.delete("auth");
      window.history.replaceState({}, document.title, requested.href);
    }
    let result = await loadAuthSessionOnce(client, {
      window, storage: sessionStorage, pkceKey: "esia.auth.pkce.v1", sessionKey: "esia.auth.session.v1",
      identity: JSON.stringify([cognitoAuthConfig.clientId, provider,
        isLocalhost() ? `${window.location.origin}/` : cognitoAuthConfig.redirectUri])
    });
    if (result.status === "authenticated" && callbackReturn) result = {...result, returnTo: callbackReturn};
    if (shortcut && result.status === "unauthenticated" && !result.error) {
      await client.beginSignIn();
      return {status: "loading", session: null, error: null};
    }
    if (result.status !== "authenticated" || result.session.expiresAt > Date.now() + 30000) return result;
    const token = await client.getAccessToken();
    const session = token && client.getStoredAuthSession();
    return session ? {status: "authenticated", session, error: null, ...(callbackReturn ? {returnTo: callbackReturn} : {})} :
      {status: "unauthenticated", session: null, error: "Your session could not be renewed. Please sign in again."};
  } finally {notifySessionChange();}
}

export const {beginSignIn, beginRegistration, beginPasswordReset, getStoredAuthSession} = client;

export async function renewAuthSession() {
  if (previewUsesHostedAuth(window)) return null;
  const token = await client.getAccessToken();
  return token ? client.getStoredAuthSession() : null;
}

export function signOut(...args) {
  try {return client.signOut(...args);}
  finally {notifySessionChange();}
}

function moveToAuthOrigin(action, sourceHref = window.location.href) {
  const invitation = action === "sign-in" ? rememberInvitationReturn(sourceHref, sessionStorage) : null;
  if (previewUsesHostedAuth(window)) {
    window.location.replace(hostedAuthHref(action, sourceHref));
    return true;
  }
  const development = devApiState(window);
  if (development.active && (!development.configured || !development.callbackAllowed)) {
    throw Object.assign(new Error(development.error), {code: "DEVELOPMENT_API_NOT_CONFIGURED"});
  }
  if (isLocalhost()) return false;
  const target = new URL(cognitoAuthConfig.redirectUri);
  if (window.location.origin === target.origin) return false;
  target.searchParams.set("auth", action);
  if (invitation) {
    target.searchParams.set("invitation", invitation.invitation_id);
    target.hash = new URLSearchParams({invitation_token: invitation.token, invitation_revision: String(invitation.expected_revision)}).toString();
  }
  window.location.assign(target.toString());
  return true;
}

function isLocalhost() {
  return ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}
