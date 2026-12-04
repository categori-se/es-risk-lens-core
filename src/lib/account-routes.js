import {personalAccountForUser} from './workspace-organization.js';
import {projectHasAccountContext} from './project-workspace-scope.js';
import {getDemoProjectGroup} from './demo-project-groups.js';
import {projectWorkAreas, systemWorkspaceLists, isAccountScopedRoute, accountHandle, authorizedRouteAccounts, accountPath, accountLandingView, projectPath, resolveAccountRoute, accountRouteForUrl, resolveProjectAccountRoute} from './account-route-identities.js';
export {projectWorkAreas, systemWorkspaceLists, isAccountScopedRoute, accountHandle, authorizedRouteAccounts, accountPath, accountLandingView, projectPath, resolveAccountRoute, accountRouteForUrl, resolveProjectAccountRoute} from './account-route-identities.js';
import {resolveSharedProjectRoute} from './canonical-project-groups.js';
const workspaceViews=new Set(['overview','projects','notebooks','collections']);
function accountScope(context,accountId){return `${personalAccountForUser(context)?.account_id===accountId?'workspace':'account'}:${accountId}`;}
function conflicts(query,field,expected){return query.getAll(field).some(value=>value!==expected);}

// Translate public addresses into existing internal route/query semantics.
export function normalizeAccountRoute(href, context, options = {}) {
  let url;
  try {url = new URL(href, options.origin || 'https://esia.example.invalid');} catch {return null;}
  const originalUrl = new URL(url);
  const scoped = url.pathname.startsWith('/@');
  const notebook = /^\/n\/([A-Za-z0-9_.:-]{1,192})\/?$/.exec(url.pathname);
  let routeId, account = null;

  if(url.pathname.startsWith('/projects/')){
    const shared=resolveSharedProjectRoute(url,context);if(!shared)return null;
    const native=shared.project?.project_id||shared.group.hostProject?.project_id;if(!native)return null;
    account=shared.account;url.pathname='/project';url.searchParams.delete('transaction');url.searchParams.set('id',native);
    if(shared.project){url.searchParams.delete('view');url.searchParams.set('workspaceAccount',account.account_id);}
    else url.searchParams.set('view','project');
    return {routeId:'project',url,originalUrl,account,viewAccount:shared.account,project:shared.project,projectId:native,projectGroup:shared.group,sharedProject:true,sharedProjectRoute:shared,perspective:shared,emptyProjectAccount:shared.emptyProjectAccount};
  } else if (Object.hasOwn(systemWorkspaceLists, url.pathname)) {
    if (url.searchParams.has('scope') || conflicts(url.searchParams, 'area', 'projects')) return null;
    routeId = 'workspaces';
    url.pathname = '/workspaces';
    url.searchParams.set('list', systemWorkspaceLists[originalUrl.pathname]);
    url.searchParams.set('area', 'projects');
  } else if (scoped && /^\/@[^/]+\/projects\//.test(url.pathname)) {
    const result = resolveProjectAccountRoute(url, context, options);
    if (!result) return null;
    account = result.account;
    routeId = result.tool || 'project';
    url.pathname = '/' + routeId;
    url.searchParams.set('workspaceAccount', account.account_id);
    if (result.tool || result.group) {
      const groupId = result.tool && options.previewMode && result.project
        ? getDemoProjectGroup(result.projectId)?.id : null;
      url.searchParams.set('project', groupId || result.projectId);
    } else {
      url.searchParams.set('id', result.projectId);
    }
    return {routeId, url, originalUrl, account, project: result.project,
      projectId: result.projectId, projectGroup: result.group};
  } else if (scoped) {
    const resolved = accountRouteForUrl(url, context, options);
    if (!resolved) return null;
    account = resolved.account;
    const id = account.account_id, view = resolved.view;
    url.searchParams.set('workspaceAccount', id);
    if (workspaceViews.has(view)) {
      routeId = 'workspaces';
      url.pathname = '/workspaces';
      url.searchParams.set('area', view);
      url.searchParams.set('scope', accountScope(context, id));
    } else if (view === 'files') {
      routeId = 'institution';url.pathname = '/institution';
      url.searchParams.set('account', id);url.hash = '#files';
    } else if (view === 'teams') {
      routeId = 'team';url.pathname = '/team';url.searchParams.set('account', id);
    } else if (view === 'settings') {
      routeId = 'account';url.pathname = '/account';url.searchParams.set('id', id);
    } else {
      routeId = view;url.pathname = '/' + view;
    }
  } else if (notebook) {
    const id = notebook[1], query = url.searchParams;
    if (id.includes('..') || conflicts(query, 'notebook', id) || conflicts(query, 'area', 'notebooks')) return null;
    const values = query.getAll('workspaceAccount');
    if (values.length > 1 && new Set(values).size !== 1) return null;
    if (values.length) {
      account = authorizedRouteAccounts(context, options).find(row => row.account_id === values[0]);
      if (!account) return null;
    }
    if (query.has('account') || query.has('scope')) {
      if (!account || conflicts(query, 'account', account.account_id) ||
          conflicts(query, 'scope', accountScope(context, account.account_id))) return null;
    }
    routeId = 'workspaces';url.pathname = '/workspaces';
    query.set('area', 'notebooks');query.set('notebook', id);
    if (account) query.set('scope', accountScope(context, account.account_id));
  } else return null;
  return {routeId, url, originalUrl, account};
}

// This address is for interpretation only, never for browser history.
export function effectiveAccountAddress(href, context, options = {}) {
  let url;
  try {url = new URL(href, options.origin || 'https://esia.example.invalid');} catch {return null;}
  if (!isAccountScopedRoute(url.pathname)) return url;
  const notebook = /^\/n\/([A-Za-z0-9_.:-]{1,192})\/?$/.exec(url.pathname);
  const resolved = context.state?.notebookRouteAccount;
  if (notebook && resolved?.id === notebook[1]) {
    if (conflicts(url.searchParams, 'workspaceAccount', resolved.accountId)) return null;
    if (!url.searchParams.has('workspaceAccount')) url.searchParams.set('workspaceAccount', resolved.accountId);
  }
  return normalizeAccountRoute(url.href, context, options)?.url || null;
}

function cleanProjectCandidate(url, account, projectId, tool, context, previewMode) {
  const project = (context.projects || []).find(row => row.project_id === projectId);
  const path = projectPath(account, project || projectId, tool);
  if (!path) return null;
  const candidate = new URL(url);
  candidate.pathname = path;
  if (!resolveProjectAccountRoute(candidate, context, {previewMode})) return null;
  for (const key of ['id', 'project', 'account', 'workspaceAccount']) candidate.searchParams.delete(key);
  return candidate.pathname + candidate.search + candidate.hash;
}

function prettyProjectOrWorkArea(url, context, {accountId, previewMode}, accounts) {
  const isProject = url.pathname === '/project', tool = url.pathname.slice(1);
  const projectId = isProject ? (url.searchParams.get('id') || url.searchParams.get('project')) : url.searchParams.get('project');
  const explicit = url.searchParams.get('workspaceAccount');
  const exactProject = (context.projects || []).find(row => row.project_id === projectId);
  const selected = explicit || accountId || exactProject?.account_id;
  const account = accounts.find(row => row.account_id === selected);
  if (explicit && !account) return null;

  if (projectId && account) {
    const candidate = cleanProjectCandidate(url, account, projectId, isProject ? null : tool, context, previewMode);
    if (candidate) return candidate;
    if (explicit) return null;
    // A selected account can be unrelated to a visible project. Exact records
    // use their authorized owner; demo groups can use personal research scope.
    const fallback = exactProject ? accounts.find(row => row.account_id === exactProject.account_id)
      : previewMode ? personalAccountForUser(context) : null;
    return cleanProjectCandidate(url, fallback, projectId, isProject ? null : tool, context, previewMode);
  }
  if (projectId && previewMode && !explicit) {
    const candidate = cleanProjectCandidate(url, personalAccountForUser(context), projectId,
      isProject ? null : tool, context, previewMode);
    if (candidate) return candidate;
  }
  if (projectId) return url.pathname + url.search + url.hash;
  if (!isProject && projectWorkAreas.includes(tool) && account) {
    url.pathname = accountPath(account, tool);
    if (!accountRouteForUrl(url, context, {previewMode})) return null;
    url.searchParams.delete('workspaceAccount');url.searchParams.delete('account');
  }
  return url.pathname + url.search + url.hash;
}

// Convert established account and directory routes without changing storage IDs.
export function prettyAccountHref(href, context, {accountId, previewMode = false, origin = 'https://esia.example.invalid'} = {}) {
  let url;
  try {url = new URL(href, origin);} catch {return null;}
  if (url.origin !== new URL(origin).origin || url.username || url.password) return null;
  if(url.pathname.startsWith('/projects/'))return resolveSharedProjectRoute(url,context)?url.pathname+url.search+url.hash:null;
  const accounts = authorizedRouteAccounts(context, {previewMode});
  const isProject = url.pathname === '/project', tool = url.pathname.slice(1);
  if (isProject || projectWorkAreas.includes(tool)) {
    return prettyProjectOrWorkArea(url, context, {accountId, previewMode}, accounts);
  }

  let view, id = accountId;
  if (url.pathname === '/workspaces') {
    const scope = url.searchParams.get('scope');
    if (scope?.startsWith('account:') || scope?.startsWith('workspace:')) id = scope.slice(scope.indexOf(':') + 1);
    else if (scope) return url.pathname + url.search + url.hash;
    else if (!id) {
      if (url.searchParams.has('area') && url.searchParams.get('area') !== 'projects') return url.pathname + url.search + url.hash;
      const list = url.searchParams.get('list');
      const systemPath = Object.keys(systemWorkspaceLists).find(path => systemWorkspaceLists[path] === list);
      if (systemPath) url.pathname = systemPath;
      return url.pathname + url.search + url.hash;
    }
    view = url.searchParams.get('area') || accountLandingView(url);
    if (!workspaceViews.has(view)) return url.pathname + url.search + url.hash;
  } else if (url.pathname === '/institution' && url.hash === '#files') {
    id = url.searchParams.get('account') || id;view = 'files';
  } else if (url.pathname === '/account') {
    id = url.searchParams.get('id') || id;view = 'settings';
  } else if (url.pathname === '/team' && !url.searchParams.has('id')) {
    id = url.searchParams.get('account') || id;view = 'teams';
  } else return url.pathname + url.search + url.hash;

  const account = accounts.find(row => row.account_id === id), path = accountPath(account, view);
  if (!path || resolveAccountRoute(path, context.accounts || [])?.account.account_id !== id) return null;
  const query = url.searchParams;
  if (conflicts(query, 'workspaceAccount', id) || conflicts(query, 'account', id) ||
      query.getAll('scope').some(value => value !== `account:${id}` && value !== `workspace:${id}`)) return null;
  if (query.has('scope')) query.set('scope', accountScope(context, id));
  url.pathname = path;
  if (!normalizeAccountRoute(url.href, context, {previewMode, origin})) return null;
  for (const key of ['workspaceAccount', 'account', 'scope', 'area']) query.delete(key);
  if (view === 'settings') query.delete('id');
  if (view === 'files' && url.hash === '#files') url.hash = '';
  return url.pathname + url.search + url.hash;
}
