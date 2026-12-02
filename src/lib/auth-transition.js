// Keep this classifier self-contained: the head bootstrap serializes the same
// function so the first paint and the application use identical intent rules.
export function authTransitionPending(href) {
  try {
    const url = new URL(href);
    if (url.searchParams.has("code") || url.searchParams.has("error")) return true;
    const actions = url.searchParams.getAll("auth");
    return actions.length === 1 && ["sign-in", "register", "reset-password"].includes(actions[0]);
  } catch { return false; }
}

/** Begin a visually silent, bounded handoff after an explicit sign-in click. */
export function beginAuthTransition(view = globalThis.window) {
  return view?.__esiaAuthTransition?.begin?.() ?? false;
}

/** Reveal a resolved application/error without retrying authentication. */
export function revealAuthTransition(view = globalThis.window) {
  const document = view?.document;
  if (!document?.documentElement) return false;
  const pending = document.documentElement.hasAttribute("data-auth-transition");
  if (typeof view.__esiaAuthTransition?.reveal === "function") view.__esiaAuthTransition.reveal();
  else if (typeof view.dispatchEvent === "function" && typeof view.Event === "function") {
    view.dispatchEvent(new view.Event("esia-auth-transition-resolved"));
  }
  document.documentElement.removeAttribute("data-auth-transition");
  document.querySelector("[data-auth-transition-fallback]")?.remove();
  return pending;
}
