import {appUrls} from './platform-config.js';

const paths=new Set(['/workspaces','/templates','/publications','/library','/resource-portal','/engagements','/lifecycle','/oversight','/fieldwork','/assistant']);
const h=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function safeWebWorkspaceHref(value){
 try{const url=new URL(value),loopback=url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname);if(url.username||url.password||!(url.origin===appUrls.productionOrigin||loopback)||!paths.has(url.pathname))throw Error();const query=new URLSearchParams();if(url.searchParams.get('preview')==='demo')query.set('preview','demo');for(const name of ['workspaceAccount','account']){const selected=url.searchParams.get(name);if(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(selected||''))query.set(name,selected);}const scope=url.searchParams.get('scope');if(/^account:[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(scope||''))query.set('scope',scope);const area=url.searchParams.get('area');if(['overview','projects','notebooks','collections'].includes(area))query.set('area',area);return url.origin+url.pathname+(query.size?'?'+query:'');}catch{return appUrls.productionOrigin+'/workspaces';}
}
export function workspaceModeLinks({mode='web',href,webHref}={}){
 const current=new URL(href||appUrls.productionOrigin),local=mode==='local';
 const web=local?safeWebWorkspaceHref(current.searchParams.get('web')||webHref):safeWebWorkspaceHref(paths.has(current.pathname)?current.href:current.origin+'/workspaces'+current.search);
 const target=new URL('http://127.0.0.1:4173/');target.searchParams.set('web',web);
 return {web,local:target.href};
}
export function renderWorkspaceModeNavigation(options={}){
 const links=workspaceModeLinks(options),local=options.mode==='local';
 return `<nav class="workspace-mode-switch" aria-label="Workspace location"><a href="${h(!local&&options.href?options.href:links.web)}"${local?' target="_blank" rel="noopener noreferrer"':' aria-current="page"'} title="Web workspace">Web</a><a href="${h(local&&options.href?options.href:links.local)}"${local?' aria-current="page"':' target="_blank" rel="noopener noreferrer"'} title="Files and records saved on this computer; the local app must be running">On this computer</a></nav>`;
}
