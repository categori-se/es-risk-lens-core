// A projection of records already supplied by the caller's authorized project
// scope. Names, membership and account custody never establish an identity link.
const text=(value,max=2000)=>typeof value==='string'?value.trim().slice(0,max):'';
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(value);
const list=value=>Array.isArray(value)?value:[];
const kinds=new Set(['person','organization','stakeholder_group']);
const baseOrigin='https://esia.example.invalid';

function internalUrl(value,origin){
  if(typeof value!=='string'||value.length>4096)return null;
  try{const url=new URL(value,origin);return url.origin===new URL(origin).origin&&['https:','http:'].includes(url.protocol)&&!url.username&&!url.password?url:null;}catch{return null;}
}
const localHref=url=>`${url.pathname}${url.search}${url.hash}`;
const externalHref=value=>{try{const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password?url.href:'';}catch{return '';}};

export function participantReturnHref(value,project,{origin=baseOrigin,validateReturn}={}){
  const fallback=internalUrl(project.href,origin);
  if(!fallback)return '';
  const returned=url=>{if(project.mode==='public_demo')url.searchParams.set('preview','demo');return localHref(url);};
  const candidate=typeof validateReturn==='function'?validateReturn(value):value===localHref(fallback)?value:'';
  const url=internalUrl(candidate,origin);if(!url)return returned(fallback);
  if(project.mode==='local_private')return url.pathname==='/project-space'&&url.searchParams.get('identity')===project.id?returned(url):returned(fallback);
  const scoped=/^\/@[^/]+\/projects\/([A-Za-z0-9_.:-]{1,192})\/?$/.exec(url.pathname);
  if(scoped&&typeof validateReturn==='function')return returned(list(project.reviewIds).includes(scoped[1])||scoped[1]===project.id?url:fallback);
  if(url.pathname!=='/project')return returned(fallback);
  const id=url.searchParams.get('id'),canonical=url.searchParams.get('project');
  return returned(id&&list(project.reviewIds).includes(id)||!id&&canonical===project.id?url:fallback);
}

function participantHref(project,id,returnHref){
  if(project.mode==='local_private')return `/project-space?${new URLSearchParams({identity:project.id,participant:id,...(returnHref?{returnTo:returnHref}:{})})}#participant`;
  const query=new URLSearchParams({project:project.id,id});
  if(project.mode==='public_demo')query.set('preview','demo');
  if(returnHref)query.set('returnTo',returnHref);
  return `/participant?${query}`;
}

function sourceReferences(ids,sources){
  return [...new Set(list(ids).map(id=>text(id)).filter(Boolean))].slice(0,128).map(id=>{
    const source=sources.get(id),versionId=text(source?.versionId,500),sha256=text(source?.sha256,64),locator=text(source?.locator,1000);
    return {id,label:text(source?.title,1000)||id,href:externalHref(source?.url),...(versionId&&/^[a-f0-9]{64}$/i.test(sha256)&&locator?{versionId,sha256,locator,retained:true}:{retained:false})};
  });
}

function roleProjection(value,sources){
  const role=typeof value==='string'?{role:value}:value;
  if(!role||typeof role!=='object')return null;
  return {role:text(role.role,500)||'Role not recorded',fromYear:role.fromYear,toYear:role.toYear,status:text(role.status,200),basis:text(role.basis),phaseId:text(role.phaseId,192),references:sourceReferences(role.sourceIds,sources)};
}

function participantReviewLinks(project,actorId,origin,validateReturn){
  const allowed=new Set(list(project.reviewIds).filter(identifier)),seen=new Set();
  return list(project.reviewLinks?.[actorId]).slice(0,16).flatMap(review=>{
    if(!identifier(review?.projectId)||!allowed.has(review.projectId))return [];
    const original=internalUrl(review.href,origin);if(!original)return [];
    const scoped=original.pathname.startsWith('/@');
    const url=scoped&&typeof validateReturn==='function'?internalUrl(validateReturn(review.href),origin):original;
    const scopedId=url&&/^\/@[^/]+\/projects\/([A-Za-z0-9_.:-]{1,192})\/?$/.exec(url.pathname)?.[1];
    if(!url||(scoped?typeof validateReturn!=='function'||scopedId!==review.projectId:url.pathname!=='/project'||url.searchParams.getAll('id').length!==1||url.searchParams.get('id')!==review.projectId||url.searchParams.has('project')))return [];
    if(!['#overview','#standards','#gap-analysis','#findings','#actions','#monitoring','#reports'].includes(url.hash))return [];
    for(const key of [...url.searchParams.keys()])if(!['id','phase','framework','criterion','checkSet','cycle','preview'].includes(key))url.searchParams.delete(key);
    if(project.mode==='public_demo')url.searchParams.set('preview','demo');else url.searchParams.delete('preview');
    const href=localHref(url);if(seen.has(href))return [];seen.add(href);
    return [{projectId:review.projectId,label:text(review.label,500)||'Project review',href}];
  });
}

export function buildProjectParticipants({projects=[],projectId,participantId,returnTo='',origin=baseOrigin,validateReturn}={}){
  // Only exact supplied project IDs participate. An inaccessible project cannot
  // reveal its name, participants, counts, contact fields or affiliation names.
  const matches=list(projects).filter(project=>project?.id===projectId&&identifier(project.id));
  if(matches.length!==1)return {state:'unavailable',rows:[]};
  const project=matches[0],returnHref=participantReturnHref(returnTo,project,{origin,validateReturn});
  if(!returnHref)return {state:'unavailable',rows:[]};
  const actors=list(project.participants).slice(0,256).filter(actor=>identifier(actor?.id)&&text(actor?.name,500));
  const counts=new Map();for(const actor of actors)counts.set(actor.id,(counts.get(actor.id)||0)+1);
  const unique=actors.filter(actor=>counts.get(actor.id)===1),byId=new Map(unique.map(actor=>[actor.id,actor]));
  const sources=new Map(list(project.sources).filter(source=>text(source?.id)).map(source=>[source.id,source]));
  const rows=unique.map(actor=>{
    const kind=kinds.has(actor.kind)?actor.kind:'unrecorded',institution=project.institutionLinks?.[actor.id];
    const institutionQuery=identifier(institution?.id)?new URLSearchParams({id:institution.id,project:project.id,returnTo:returnHref}):null;
    if(institutionQuery&&project.mode==='public_demo')institutionQuery.set('preview','demo');
    const affiliations=kind==='person'?list(actor.affiliations).filter(value=>value&&typeof value==='object').slice(0,16).map(affiliation=>{
      const organization=byId.get(affiliation.organizationId),resolved=organization?.kind==='organization';
      return {id:text(affiliation.id,192),role:text(affiliation.role,500),status:text(affiliation.status,200),basis:text(affiliation.basis),fromYear:affiliation.fromYear,toYear:affiliation.toYear,references:sourceReferences(affiliation.sourceIds,sources),...(resolved?{organization:{id:organization.id,name:text(organization.name,500),href:participantHref(project,organization.id,returnHref)}}:{unavailable:true})};
    }):[];
    return {id:actor.id,projectId:project.id,name:text(actor.name,500),kind,href:participantHref(project,actor.id,returnHref),description:text(actor.description),status:text(actor.status,200),share:text(actor.share,100),roles:list(actor.roles).slice(0,64).map(role=>roleProjection(role,sources)).filter(Boolean),affiliations,references:sourceReferences(actor.sourceIds,sources),reviewLinks:participantReviewLinks(project,actor.id,origin,validateReturn),...(institutionQuery?{institution:{id:institution.id,name:text(institution.name,500),href:`/institution?${institutionQuery}`}}:{})};
  });
  for(const organization of rows.filter(row=>row.kind==='organization'))organization.affiliatedPeople=rows.filter(row=>row.kind==='person').flatMap(person=>person.affiliations.filter(affiliation=>affiliation.organization?.id===organization.id).map(affiliation=>({id:person.id,name:person.name,href:person.href,affiliation})));
  const selected=participantId?rows.find(row=>row.id===participantId):undefined;
  if(participantId&&!selected)return {state:'participant_unavailable',project:{id:project.id,name:text(project.name,500),href:project.href},returnHref,rows:[]};
  return {state:'ready',project:{id:project.id,name:text(project.name,500),href:project.href,mode:project.mode},returnHref,rows,...(selected?{selected}:{})};
}
