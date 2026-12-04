import {memberMatchesUser} from './access-model.js';
import {personalAccountForUser} from './workspace-organization.js';
import {projectHasAccountContext} from './project-workspace-scope.js';
import {getDemoProjectGroup} from './demo-project-groups.js';

// Handles are presentation identifiers only. They never grant account access.
const handlePattern = /^[a-z0-9_][a-z0-9_.-]{0,191}$/i;
export const projectWorkAreas = Object.freeze([
  'resource-portal', 'templates', 'publications', 'articles', 'lifecycle',
  'engagements', 'assistant', 'oversight', 'audits', 'frameworks', 'fieldwork'
]);
export const systemWorkspaceLists = Object.freeze({
  '/explore': 'all', '/following': 'recent', '/starred': 'pinned'
});
const views = new Set(['overview', 'projects', 'notebooks', 'collections', 'files', 'settings', 'teams', ...projectWorkAreas]);
const workspaceViews = new Set(['overview', 'projects', 'notebooks', 'collections']);
const projectIdPattern = /^[A-Za-z0-9_.:-]{1,192}$/;

export function isAccountScopedRoute(pathname) {
  return pathname.startsWith('/@') || pathname.startsWith('/n/') || pathname.startsWith('/projects/') || Object.hasOwn(systemWorkspaceLists, pathname);
}

function accountScope(context, accountId) {
  return `${personalAccountForUser(context)?.account_id === accountId ? 'workspace' : 'account'}:${accountId}`;
}

function conflicts(query, field, expected) {
  return query.getAll(field).some(value => value !== expected);
}
export function accountHandle(account) {
  const value = account?.handle || account?.username || account?.slug || account?.account_id;
  return typeof value === 'string' && handlePattern.test(value) && !value.includes('..') ? value : null;
}
export function authorizedRouteAccounts(context, {previewMode = false, now = Date.now()} = {}) {
  const personal = personalAccountForUser(context);
  return (context.accounts || []).filter(account => {
    if (['revoked', 'disabled', 'deleted'].includes(account.status)) return false;
    if (previewMode || account.account_id === personal?.account_id || account.owner_user_id === context.user?.user_id) return true;
    return (context.accountMembers || []).some(member =>
      member.account_id === account.account_id && memberMatchesUser(member, context.user) &&
      (!member.expires_at || Date.parse(member.expires_at) > now) &&
      (!member.not_before || Date.parse(member.not_before) <= now));
  });
}
export function accountPath(account, view = 'overview') {
  const handle = accountHandle(account);
  if (!handle || !views.has(view)) return null;
  return `/@${handle}${view === 'overview' ? '' : `/-/${view}`}`;
}

// Explicit notebook selections keep their old bookmarks; an unselected account
// address and the ordinary post-login destination open the account overview.
export function accountLandingView(url) {
  return url.searchParams.get('area') === 'notebooks' || !url.searchParams.has('area') &&
    (url.searchParams.has('notebook') || /^#notebooks?$|^#notebook[-:]/i.test(url.hash)) ? 'notebooks' : 'overview';
}

export function projectPath(account, projectOrId, tool) {
  const handle = accountHandle(account);
  const projectId = typeof projectOrId === 'object' && projectOrId
    ? projectOrId.account_id === account?.account_id && typeof projectOrId.slug === 'string' && handlePattern.test(projectOrId.slug) && !projectOrId.slug.includes('..')
      ? projectOrId.slug : projectOrId.project_id
    : projectOrId;
  if (!handle || typeof projectId !== 'string' || !projectIdPattern.test(projectId) ||
      projectId.includes('..') || (tool && !projectWorkAreas.includes(tool))) return null;
  return `/@${handle}/projects/${projectId}${tool ? `/${tool}` : ''}`;
}

export function resolveAccountRoute(pathname, accounts) {
  const match = /^\/@([a-z0-9_][a-z0-9_.-]{0,191})(?:\/-\/([a-z-]+))?\/?$/i.exec(pathname);
  if (!match || (match[2] && !views.has(match[2]))) return null;

  // ID aliases remain valid. Collisions across handles and IDs are ambiguous,
  // even when one of the matching accounts is not currently accessible.
  const matches = (accounts || []).filter(account =>
    [accountHandle(account), account.account_id, ...(Array.isArray(account.route_aliases) ? account.route_aliases : [])].some(value =>
      typeof value === 'string' && value.toLowerCase() === match[1].toLowerCase()));
  return matches.length === 1 ? {account: matches[0], view: match[2] || 'overview'} : null;
}

export function accountRouteForUrl(url, context, options = {}) {
  let resolved = resolveAccountRoute(url.pathname, context.accounts || []);
  if (!resolved || !authorizedRouteAccounts(context, options).some(account =>
    account.account_id === resolved.account.account_id)) return null;

  if (/^\/@[^/]+\/?$/.test(url.pathname)) resolved = {...resolved, view: accountLandingView(url)};
  const id = resolved.account.account_id, query = url.searchParams;
  if (conflicts(query, 'workspaceAccount', id) || conflicts(query, 'account', id) ||
      conflicts(query, 'scope', accountScope(context, id)) ||
      query.getAll('area').some(value => !workspaceViews.has(resolved.view) || value !== resolved.view) ||
      (resolved.view === 'settings' && conflicts(query, 'id', id)) ||
      (projectWorkAreas.includes(resolved.view) && query.has('project'))) return null;
  return resolved;
}

/** Stable readable aliases resolve only within their authorized owning account.
 * Existing IDs and demo-only physical group IDs remain accepted addresses. */
export function resolveProjectAccountRoute(url, context, options = {}) {
  const match = /^\/@([a-z0-9_][a-z0-9_.-]{0,191})\/projects\/([A-Za-z0-9_.:-]{1,192})(?:\/([a-z-]+))?\/?$/i.exec(url.pathname);
  if (!match || match[2].includes('..') || (match[3] && !projectWorkAreas.includes(match[3]))) return null;
  const owner = accountRouteForUrl(new URL(`/@${match[1]}`, url), context, options);
  if (!owner) return null;

  const account = owner.account, pathId = match[2], projects = context.projects || [];
  const matches = projects.filter(row => projectHasAccountContext(row, account.account_id) &&
    [row.project_id, ...(row.account_id === account.account_id ? [row.slug, ...(Array.isArray(row.route_aliases) ? row.route_aliases : [])] : [])]
      .some(value => typeof value === 'string' && value.toLowerCase() === pathId.toLowerCase()));
  if (matches.length > 1) return null;
  const exact = projects.find(row => row.project_id === pathId), project = matches[0] || null, id = project?.project_id || pathId;
  let group = false;
  if (!project && options.previewMode && !exact) {
    const groupRows = projects.filter(row => getDemoProjectGroup(row.project_id)?.id === id);
    const ownPersonal = personalAccountForUser(context)?.account_id === account.account_id;
    group = groupRows.some(row => ownPersonal || projectHasAccountContext(row, account.account_id));
  }
  if (!project && !group) return null;

  const query = url.searchParams;
  if (conflicts(query, 'workspaceAccount', account.account_id) ||
      conflicts(query, 'account', account.account_id) ||
      ['project','id'].some(field => query.getAll(field).some(value => value !== id && value !== pathId)) || query.has('scope')) return null;
  return {account, project, projectId: id, group, tool: match[3] || null};
}

