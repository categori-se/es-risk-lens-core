import {safeWebWorkspaceHref} from './workspace-mode-navigation.js';
import {sessionPortfolioEnabled} from './portfolio-context-preview.js';
const accountKey = /^(?:local-default|[a-f0-9-]{36})$/i;
const projectKey = /^[A-Za-z0-9_.:-]{1,192}$/;

export function localWorkspaceLinks({accountId, projectId, identityId,webHref} = {}) {
  const account = accountKey.test(accountId || "") ? accountId : "local-default";
  const project = accountKey.test(accountId || "") && projectKey.test(projectId || "") && !projectId.includes("..") ? projectId : "";
  const path = (route, scope = {}, hash = "") => `${route}?${new URLSearchParams({account,...(webHref?{web:safeWebWorkspaceHref(webHref)}:{}), ...scope})}${hash}`;
  const owned = (route, scope = {}, hash = "") => path(`/@${account}${route}`, scope, hash);
  const selected = project ? {project} : {};
  const returnScope = project ? {returnProject: project} : {};
  const publicContext = new URLSearchParams({returnAccount: account, ...returnScope});
  return {
    projects: owned(""),
    notebooks: owned("/-/notebooks"),
    projectNotebooks: owned("/-/notebooks",selected),
    project: /^[a-f0-9-]{36}$/i.test(identityId || "") ? `/project-space?${new URLSearchParams({identity:identityId})}` : project ? owned("", selected, "#lw-overview") : "",
    accountFiles: path("/files", returnScope),
    assistant: /^[a-f0-9-]{36}$/i.test(identityId || "") ? `/assistant?${new URLSearchParams({identity:identityId})}` : path("/assistant", selected),
    lifecycle: path("/lifecycle", {...selected, ...returnScope}),
    reporting: path("/oversight", selected),
    consolidation: path("/oversight-consolidation", returnScope),
    comparison: path("/oversight-comparison", returnScope),
    backup: path("/oversight-backup", selected),
    context: `/account-context?${publicContext}`,
    stylesheets:path('/app-styles'),library:path('/library'),resourcePortal:path('/resource-portal',selected),templates:path('/templates',selected),engagements:path('/engagements',selected),
    frameworks:path('/frameworks',selected),audits:path('/audits',selected),practice:path('/practice'),sectors:path('/sectors'),publications:path('/publications',selected),archive:path('/research-archive'),licenses:path('/licenses'),peerReference:path('/portfolio-benchmark'),settings:path('/',{},'#lw-account-title'),newProject:path('/',{task:'create'},'#new-project'),importProject:path('/',{task:'import'},'#import-project')
  };
}

export function updateLocalWorkspaceLinks(document, scope) {
  const links = localWorkspaceLinks({...scope,webHref:new URL(document.defaultView.location.href).searchParams.get('web')});
  for (const link of document.querySelectorAll("[data-local-workspace-link]")) {
    const href = links[link.dataset.localWorkspaceLink];
    let enabled=true;if(link.dataset.localWorkspaceLink==='context'){try{enabled=sessionPortfolioEnabled(document.defaultView.sessionStorage,{mode:'local',actorId:'local-owner'},scope.accountId);}catch{enabled=false;}}
    link.hidden = !href||!enabled;
    if (href) link.href = href;
    else link.removeAttribute("href");
    if(link.closest('.local-notebook-navigation'))continue;
    if (["/", "/local-workspace"].includes(document.defaultView?.location.pathname) && ["project", "projects"].includes(link.dataset.localWorkspaceLink)) {
      if (link.dataset.localWorkspaceLink === (links.project ? "project" : "projects")) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }
  const empty=document.querySelector('[data-project-menu-empty]');if(empty)empty.hidden=Boolean(scope.projectId);
  const label=scope.accountName||document.querySelector('[data-account-select] option:checked')?.textContent;
  if(label)for(const item of document.querySelectorAll('[data-local-account-name]'))item.textContent=label;
  const localSwitcher=document.querySelector('.local-account-switcher');
  if(localSwitcher){
    if(label)localSwitcher.querySelector('summary').setAttribute('aria-label',`Switch local account. ${label}`);
    for(const link of localSwitcher.querySelectorAll('.local-account-options a')){
      if(new URL(link.href,document.defaultView.location.href).searchParams.get('account')===scope.accountId)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
    }
  }
}

export function localReportingLinks(root) {
  const query = new URL(root.ownerDocument.defaultView.location.href).searchParams;
  return localWorkspaceLinks({
    accountId: query.get("account") || "local-default",
    webHref:query.get("web"),projectId: query.get("project") || query.get("returnProject")
  });
}

export function renderLocalNotebookNavigation({accountId,projectId,webHref,active='projects'}={}) {
 const links=localWorkspaceLinks({accountId,projectId,webHref});
 const h=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 return `<nav class="local-notebook-navigation" aria-label="Workspace content">${[['projects','Projects'],['notebooks','Notebooks']].map(([id,label])=>`<a data-local-workspace-link="${id}" href="${h(links[id])}"${active===id?' aria-current="page"':''}>${label}</a>`).join('')}</nav>`;
}
