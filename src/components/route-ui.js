import {resolveSharedProjectRoute} from '../lib/canonical-project-groups.js';
// App presentation helpers. No session storage, permission decisions or network calls.
import {routeIcons as icons} from "./route-icons.js";
import {prettyAccountHref,projectWorkAreas,accountHandle} from '../lib/account-routes.js';
import {isScopedDemoApplicationPage} from '../lib/application-pages.js';

export function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => {
    const replacements = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return replacements[character];
  });
}

export function lucideIcon(name) {
  const icon = Object.hasOwn(icons, name) ? icons[name] : icons.Circle;
  const children = icon
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([key, value]) => `${key}="${escapeHtml(value)}"`).join(" ")}></${tag}>`)
    .join("");
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${children}</svg>`;
}

export function routeHref(path, state) {
  if(state.context){
    const url=new URL(path,globalThis.window?.location?.origin||'https://esia.invalid');
    // Document/filter actions remain in the chosen shared-project perspective.
    const location=globalThis.window?.location;
    if(!state.previewMode&&location?.pathname?.startsWith('/projects/')&&url.pathname==='/project'){
      const shared=resolveSharedProjectRoute(location.href,state.context),targetId=url.searchParams.get('id');
      if(shared?.project&&targetId===shared.project.project_id&&!url.searchParams.has('project')&&(!url.searchParams.has('workspaceAccount')||url.searchParams.get('workspaceAccount')===shared.project.account_id)){
        const current=new URL(location.href);url.pathname=current.pathname;
        for(const field of ['id','workspaceAccount','account','scope'])url.searchParams.delete(field);
        url.searchParams.set('view','@'+accountHandle(shared.account));
        if(current.searchParams.has('transaction'))url.searchParams.set('transaction',shared.project.project_id);
        path=url.pathname+url.search+url.hash;
      }
    }
    // Hosted editors still bind their own lifecycle to exact query context.
    // Demo editors use the shared shell and can resolve account/project paths.
    if(!url.pathname.startsWith('/projects/')&&(state.previewMode||!isScopedDemoApplicationPage(url.pathname.slice(1))))path=prettyAccountHref(path,state.context,{previewMode:state.previewMode,origin:globalThis.window?.location?.origin,accountId:url.pathname==='/project'||projectWorkAreas.includes(url.pathname.slice(1))?state.workspaceAccountId:undefined})||path;
  }
  if (!state.previewMode) return path;
  const url=new URL(path,'https://esia.invalid');url.searchParams.set('preview','demo');
  return `${url.pathname}${url.search}${url.hash}`;
}

export function formatDateTime(value) {
  if (!value) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {dateStyle: "medium", timeStyle: "short"}).format(new Date(value));
  } catch {
    return value;
  }
}

export function downloadTextFile(filename, type, content) {
  const blob = new Blob([content], {type});
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function safeFilename(value) {
  return String(value || "export").replace(/[^a-z0-9._-]+/gi, "_").replace(/^_+|_+$/g, "") || "export";
}

export function renderOptions(options, selectedValue) {
  return options
    .map((option) => {
      const value = typeof option === "string" ? option : option.value;
      const label = typeof option === "string" ? option || "Select" : option.label;
      return `<option value="${escapeHtml(value)}" ${String(selectedValue || "") === String(value) ? "selected" : ""}>${escapeHtml(label)}</option>`;
    })
    .join("");
}

export function renderNotFound(title, detail) {
  return `
    <section class="route-section">
      ${renderEmptyNotice(`${title}. ${detail}`)}
    </section>
  `;
}

export function renderEmptyNotice(detail) {
  return `<article class="empty-state-panel"><p>${escapeHtml(detail)}</p></article>`;
}

export function renderMetric(label, value, detail) {
  return `
    <article class="route-metric">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
      <em>${escapeHtml(detail)}</em>
    </article>
  `;
}
