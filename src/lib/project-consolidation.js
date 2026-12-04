import {authorizedRouteAccounts, resolveProjectAccountRoute, projectPath} from './account-route-identities.js';
import {personalAccountForUser} from './workspace-organization.js';

const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 192 && !/[\u0000-\u001f\u007f]/.test(value);
const current = row => row && (row.status === undefined || row.status === 'active');
const sameOrigin = (first, second) => first?.kind === 'demo_import' && second?.kind === 'demo_import' &&
  ['collectionId', 'fixtureProjectId', 'institutionId'].every(key => identifier(first[key]) && first[key] === second[key]);

// This is presentation over current authorized metadata, never a lookup or a
// permission grant. An unmatched marker must leave the personal row available.
export function projectConsolidation(context, project) {
  if (!identifier(context.user?.user_id) || !current(context.user)) return null;
  const sources = (context.projects || []).filter(row => row.project_id === project?.project_id && row.account_id === project?.account_id);
  if (sources.length !== 1 || !current(sources[0])) return null;
  const source = sources[0], marker = source.import_supersession;
  if (marker?.schemaVersion !== 1 || marker.state !== 'superseded' || marker.keep_history !== true || marker.mergeScope !== 'imported_sources' ||
      !identifier(marker.targetAccountId) || !identifier(marker.targetProjectId) ||
      marker.targetAccountId === source.account_id || marker.targetProjectId === source.project_id ||
      marker.fixtureProjectId !== source.origin?.fixtureProjectId || marker.institutionId !== source.origin?.institutionId) return null;
  const accounts = authorizedRouteAccounts(context);
  const sourceAccount = accounts.find(row => row.account_id === source.account_id);
  const targetAccount = accounts.find(row => row.account_id === marker.targetAccountId);
  if (sourceAccount?.type !== 'personal' || !targetAccount || targetAccount.type === 'personal' ||
      targetAccount.institution_reference_id !== marker.institutionId) return null;
  if ((context.accountMembers || []).some(row => row.account_id === targetAccount.account_id && row.user_id === context.user.user_id &&
      (row.status !== 'active' || row.expires_at && Date.parse(row.expires_at) <= Date.now() || row.not_before && Date.parse(row.not_before) > Date.now()))) return null;
  const targets = (context.projects || []).filter(row => row.project_id === marker.targetProjectId && row.account_id === marker.targetAccountId);
  if (targets.length !== 1 || !current(targets[0])) return null;
  const target = targets[0];
  if (!sameOrigin(source.origin, target.origin) || target.institution_reference_id !== marker.institutionId) return null;
  const path = projectPath(targetAccount, target);
  if (!path || resolveProjectAccountRoute(new URL(path,'https://esia.invalid'), context)?.projectId !== target.project_id) return null;
  return {source, sourceAccount, target, targetAccount, marker};
}

export function activeProjectRows(context, projects = context.projects || []) {
  // The ordinary directory already contains the exact current row objects.
  // A row without a supersession marker cannot consolidate; avoid rescanning
  // the whole portfolio for each of those rows. Detached caller projections
  // still resolve against the current context, including its retained marker.
  const currentRows = new Set(context.projects || []);
  return projects.filter(project => currentRows.has(project) && !project.import_supersession || !projectConsolidation(context, project));
}

export function retainedProjectHistories(context, {accountId = personalAccountForUser(context)?.account_id} = {}) {
  if (!accountId) return [];
  return (context.projects || []).filter(project => project.account_id === accountId)
    .map(project => projectConsolidation(context, project)).filter(Boolean);
}

export function retainedProjectHistoryHref(consolidation) {
  const path = projectPath(consolidation?.sourceAccount, consolidation?.source);
  return path ? `${path}?history=retained#overview` : null;
}

export function currentInstitutionProjectHref(consolidation) {
  const path = projectPath(consolidation?.targetAccount, consolidation?.target);
  return path ? `${path}#overview` : null;
}

export function retainedHistoryRequested(url) {
  return url.searchParams.getAll('history').length === 1 && url.searchParams.get('history') === 'retained';
}

// Document links use document= plus document-* anchors; public notebook links
// use sourceRecord/sourceVersion/sourceSha256. Unknown artifact/version keys
// also retain old custody: imported copies have different native source IDs.
export function projectCitationSelected(url) {
  const routing=new Set(['id','project','projectId','project_id','workspaceAccount','account','scope','view','history','preview']);
  return [...url.searchParams].some(([key, value]) => !routing.has(key)&&(/artifact|document|version|citation|source|evidence|passage|original|case|engagement|cycle|mission|review|finding|action|criterion|report|snapshot|edition/i.test(key) ||
    /(?:^|[^a-z])(?:artifact|document|version|source)[_:-]/i.test(value))) || /^#(?:document|artifact|source)[-:]/i.test(url.hash);
}
