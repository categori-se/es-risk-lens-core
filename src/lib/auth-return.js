import {managedApplicationPages, scopedDemoApplicationPages} from './application-pages.js';

const fallback = '/workspaces';
const maxPathLength = 3072;
const callbackMaxAge = 15 * 60_000;
const projectAreas = new Set([
  'resource-portal', 'templates', 'publications', 'articles', 'lifecycle',
  'engagements', 'assistant', 'oversight', 'audits', 'frameworks', 'fieldwork'
]);
const accountViews = new Set(['overview', 'projects', 'notebooks', 'collections', 'files', 'settings', 'teams', ...projectAreas]);
const legacyPaths = new Set([
  '/workspaces', '/explore', '/following', '/starred', '/project', '/participant',
  '/account', '/team', '/institution', '/files', '/me', '/admin', '/read',
  ...Object.keys(managedApplicationPages).map(id => `/${id}`),
  ...Object.keys(scopedDemoApplicationPages).map(id => `/${id}`)
]);
const navigationFields = new Set([
  'id', 'account', 'workspaceAccount', 'project', 'projectId', 'project_id', 'team',
  'participant', 'engagement', 'document', 'sourceRecord', 'folder', 'notebook',
  'note', 'collection', 'file', 'resource', 'review', 'edition', 'scope', 'area',
  'view', 'tab', 'list', 'sort', 'assignment', 'create', 'shareTeam', 'q', 'mode',
  'checkSet', 'reviewQueue', 'reviewFilterFramework', 'notebookSort',
  'documentContext', 'documentFilter', 'format', 'asOf', 'framework', 'standard',
  'filter', 'page', 'cycleId', 'missionId', 'requirementId', 'findingId', 'findingRevision',
  'eventId', 'actionId', 'requestId', 'sourceVersionId', 'reportType', 'reportTemplate',
  'phase', 'criterion', 'actionRevision', 'cycle', 'transaction'
]);
const invitationField = key => ['invitation', 'invitation_token', 'invitation_revision'].includes(key.toLowerCase());
const controls = /[\u0000-\u001f\u007f]/;

function applicationPath(pathname) {
  if (pathname.includes('..')) return false;
  if (legacyPaths.has(pathname)) return true;
  const account = /^\/@[a-z0-9_][a-z0-9_.-]{0,191}(?:\/-\/([a-z-]+))?\/?$/i.exec(pathname);
  if (account) return !account[1] || accountViews.has(account[1]);
  if (/^\/projects\/[A-Za-z0-9_.:-]{1,192}\/?$/.test(pathname)) return true;
  const project = /^\/@[a-z0-9_][a-z0-9_.-]{0,191}\/projects\/[A-Za-z0-9_.:-]{1,192}(?:\/([a-z-]+))?\/?$/i.exec(pathname);
  if (project) return !project[1] || projectAreas.has(project[1]);
  return /^\/n\/[A-Za-z0-9_.:-]{1,192}\/?$/.test(pathname);
}

/** Navigation intent only. The destination still resolves current access normally. */
export function authReturnPath(href, origin) {
  try {
    if (typeof href !== 'string' || !href || href.length > maxPathLength ||
        href !== href.trim() || controls.test(href) || href.includes('\\')) return fallback;
    const base = new URL(origin);
    if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password ||
        base.pathname !== '/' || base.search || base.hash) return fallback;
    const absolute = /^https?:\/\/[^/?#]+([^?#]*)/i.exec(href);
    if ((!href.startsWith('/') && !absolute) || href.startsWith('//')) return fallback;
    const rawPath = absolute ? absolute[1] || '/' : href.split(/[?#]/, 1)[0];
    if (rawPath.includes('%') || rawPath.includes('//') || rawPath.split('/').some(part => ['.', '..'].includes(part))) return fallback;
    const url = new URL(href, base);
    if (url.origin !== base.origin || url.username || url.password || !applicationPath(url.pathname)) return fallback;
    const fragment = new URLSearchParams(url.hash.slice(1));
    if ([...url.searchParams.keys(), ...fragment.keys()].some(invitationField)) return fallback;
    const query = new URLSearchParams();
    for (const [key, value] of url.searchParams) {
      if (!navigationFields.has(key)) continue;
      if (key==='view'&&value===''&&url.searchParams.getAll(key).length===1)continue;
      if (query.has(key) || url.searchParams.getAll(key).length!==1 || controls.test(value) || value.includes('\\') ||
          (key === 'q' ? value.length > 256 : key==='view'&&/^@[a-z0-9_][a-z0-9_.-]{0,191}$/i.test(value) ? value.includes('..') : !/^[A-Za-z0-9_.:-]{1,224}$/.test(value))) return fallback;
      query.set(key, value);
    }
    const anchor = /^#[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(url.hash) &&
      !/^#(?:access_token|id_token|refresh_token|token|code|state|auth|error)$/i.test(url.hash) ? url.hash : '';
    const result = url.pathname + (query.size ? `?${query}` : '') + anchor;
    return result.length <= maxPathLength ? result : fallback;
  } catch { return fallback; }
}

/** Read before the auth client consumes PKCE; use only after its successful exchange. */
export function authCallbackReturnPath(href, pendingRaw, redirectUri, now = Date.now()) {
  try {
    if (typeof pendingRaw !== 'string' || pendingRaw.length > 8192 ||
        typeof href !== 'string' || href.length > 8192 || !Number.isFinite(now)) return null;
    const pending = JSON.parse(pendingRaw), callback = new URL(href), redirect = new URL(redirectUri);
    if (!['https:', 'http:'].includes(redirect.protocol) || redirect.pathname !== '/' ||
        redirect.username || redirect.password || redirect.search || redirect.hash ||
        callback.origin !== redirect.origin || callback.pathname !== '/' || callback.username || callback.password ||
        pending?.redirectUri !== redirect.href || typeof pending.state !== 'string' || !pending.state ||
        callback.searchParams.getAll('code').length !== 1 || !callback.searchParams.get('code') ||
        callback.searchParams.getAll('state').length !== 1 || callback.searchParams.get('state') !== pending.state ||
        callback.searchParams.has('error') || callback.searchParams.has('error_description') ||
        !Number.isFinite(pending.createdAt) || pending.createdAt > now || now - pending.createdAt > callbackMaxAge ||
        typeof pending.returnTo !== 'string') return null;
    return authReturnPath(pending.returnTo, redirect.origin);
  } catch { return null; }
}
