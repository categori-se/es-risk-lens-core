import {personalAccountForUser} from './workspace-organization.js';
import {projectHasAccountContext, projectHasTeamContext} from './project-workspace-scope.js';
import {groupDemoProjectReviews} from './demo-project-groups.js';
import {projectPath} from './account-routes.js';
import {activeProjectRows} from './project-consolidation.js';
import {canonicalProjectEntries,commonProjectName} from './canonical-project-groups.js';

const identifier = value => typeof value === 'string' && value.length > 0;

// Presentation over the current authorized metadata only. A personal owner can
// collect accessible work across accounts; account/team views narrow those rows.
// Neither the selected account nor a demo group changes a record's custody.
export function workspaceProjectRows(context, {accountId, teamIds} = {}) {
  let projects = (context.projects || []).filter(project => identifier(project.project_id) && identifier(project.account_id));
  if (accountId !== undefined && accountId !== null) {
    if (!(context.accounts || []).some(account => (account.account_id || account.id) === accountId)) return [];
    const personal = identifier(context.user?.user_id) && personalAccountForUser(context)?.account_id === accountId;
    if (!personal) projects = projects.filter(project => projectHasAccountContext(project, accountId));
  }
  projects = activeProjectRows(context, projects);
  return teamIds ? projects.filter(project => projectHasTeamContext(project, teamIds)) : projects;
}

// Group only supplied visible records. Standalone records keep their exact
// project identity and owning account instead of becoming synthetic demo hubs.
export function workspaceProjectChoices(projects, {previewMode = false, accounts = [], context} = {}) {
  if (context && previewMode) projects = activeProjectRows(context, projects);
  const entries = previewMode ? groupDemoProjectReviews(projects) : context ? canonicalProjectEntries(projects,context) : projects.map(project => ({kind: 'project', project}));
  return entries.map(entry => {
    const grouped = entry.kind === 'group', project = grouped ? entry.group : entry.project;
    const id = grouped ? project.id : project.project_id;
    return {...entry, id, activityKey:entry.activityKey||`${grouped?'demo':'project'}:${id}`,name:commonProjectName(project.name,project.origin), country: project.country, sector: project.sector,
      accountId: grouped ? null : project.account_id,
      href: grouped&&project.native?project.href:(!grouped && projectPath(accounts.find(account=>account.account_id===project.account_id),project)) || '/project?' + new URLSearchParams(grouped ? {project: id} : {id, workspaceAccount: project.account_id})};
  });
}
