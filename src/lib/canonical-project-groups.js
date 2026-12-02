import {authorizedRouteAccounts, projectPath} from './account-routes.js';
import {getDemoProjectGroup,demoProjectGroups} from './demo-project-groups.js';
import {projectIdentityCatalogueLink} from './project-identity-catalogue.js';
import {buildInstitutionPortfolio,getInstitution} from './institution-records.js';
import {activeProjectRows, projectConsolidation} from './project-consolidation.js';

const id=value=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,192}$/.test(value)&&!value.includes('..');
const current=row=>row&&(row.status===undefined||row.status==='active');
export function commonProjectName(value,origin){
  const original=String(value||'Project');let name=original.replace(/^\s*(?:\[(?:Research|Demo)\]\s*)+/i,'').trim();
  if(/^\s*\[Research\]/i.test(original)||['corpus_seed','institution_corpus_copy'].includes(origin?.kind))name=name.replace(/^(?:00[1-9]|0[1-9]\d|1[01]\d|120)\s*[·:-]\s*/,'');
  return name||'Project';
}

export function projectAccountReferences(project){
  const origin=project.origin;
  if(origin?.kind!=='demo_import'||!id(origin.fixtureProjectId)||!id(origin.institutionId))return {roleLabel:'Source-review context · financing role awaiting verification',transactions:[]};
  const catalogue=buildInstitutionPortfolio({institutionId:origin.institutionId,projects:[{project_id:origin.fixtureProjectId,name:project.name}]}).projects[0];
  const kind=getInstitution(origin.institutionId)?.kind;
  return {roleLabel:({civil_society:'Accountability and research context',project_company:'Client / promoter context',guarantee_institution:'Guarantee institution context'})[kind]||'Institution review context',transactions:catalogue?.transactions||[]};
}

function identity(project,context){
  const origin=project.origin;
  if(project.server_authoritative!==true||!current(project))return null;
  const entity=project.physical_entity_binding;
  if(entity?.schemaVersion===1&&entity.status==='owner_confirmed_metadata'&&entity.grantsTransferred===false&&id(entity.entityId)&&typeof entity.entityName==='string'&&entity.entityName.trim()&&typeof entity.assetKey==='string'&&/^(?:asset|entity|project|corpus):[A-Za-z0-9_.:-]{1,600}$/.test(entity.assetKey)&&!entity.assetKey.includes('..')){
    const owner=context.accounts.find(account=>account.account_id===project.account_id);
    if(!owner||entity.institutionId&&owner.institution_reference_id!==entity.institutionId)return null;
    const physical=entity.catalogueAssetId&&demoProjectGroups.find(group=>group.id===entity.catalogueAssetId);
    const canonicalId=physical?.id||entity.anchorProjectId||entity.entityId;
    return {key:entity.assetKey,canonicalId,name:entity.entityName,physical,fixtureGroupId:physical?.id,canonicalProject:entity.anchorProjectId===project.project_id?project:null};
  }
  if(!origin||!id(origin.collectionId))return null;
  const catalogueLink=projectIdentityCatalogueLink(origin),physical=catalogueLink&&demoProjectGroups.find(group=>group.id===catalogueLink.physicalProjectId);
  const collectionBinding=canonicalProject=>physical?{key:`asset:${physical.id}`,canonicalId:physical.id,canonicalProject,fixtureGroupId:physical.id,name:physical.name,physical,catalogueLink}:null;
  if(origin.kind==='corpus_seed'&&id(origin.candidateId))return collectionBinding(project)||{key:`corpus:${origin.collectionId}:${origin.candidateId}:${project.project_id}`,canonicalId:project.project_id,canonicalProject:project};
  if(origin.kind==='institution_corpus_copy'&&id(origin.candidateId)&&id(origin.sourceProjectId)&&id(origin.sourceAccountId)){
    const owner=context.accounts.find(account=>account.account_id===project.account_id);
    if(!id(origin.institutionId)||owner?.institution_reference_id!==origin.institutionId||project.institution_reference_id!==origin.institutionId)return null;
    const sources=context.projects.filter(row=>row.project_id===origin.sourceProjectId);
    if(sources.length>1)return null;
    const source=sources[0];
    if(source&&(source.server_authoritative!==true||source.account_id!==origin.sourceAccountId||source.origin?.kind!=='corpus_seed'||source.origin.collectionId!==origin.collectionId||source.origin.candidateId!==origin.candidateId))return null;
    return collectionBinding(source)||{key:`corpus:${origin.collectionId}:${origin.candidateId}:${origin.sourceProjectId}`,canonicalId:origin.sourceProjectId,canonicalProject:source};
  }
  if(origin.kind==='demo_import'&&id(origin.fixtureProjectId)&&id(origin.institutionId)){
    const owner=context.accounts.find(account=>account.account_id===project.account_id);
    if(owner?.type!=='personal'&&(owner?.institution_reference_id!==origin.institutionId||project.institution_reference_id!==origin.institutionId))return null;
    // Reuse the maintained fixture-to-physical-project/institution catalogue;
    // an account name, project title or financier roster cannot establish this.
    const catalogue=buildInstitutionPortfolio({institutionId:origin.institutionId,projects:[{project_id:origin.fixtureProjectId,name:project.name}]}).projects[0];
    if(!catalogue)return null;
    const physical=getDemoProjectGroup(origin.fixtureProjectId);
    return {key:`asset:${catalogue.canonicalProjectId}`,canonicalId:catalogue.canonicalProjectId,fixtureGroupId:physical?.id,name:physical?.name,physical};
  }
  return null;
}

/** Physical directory projections only. Every transaction retains its native
 * project/account identity, current permissions and original source custody. */
export function canonicalProjectEntries(projects,context){
  const accounts=authorizedRouteAccounts(context),allowed=new Set(accounts.map(account=>account.account_id)),visible=activeProjectRows(context,projects),groups=new Map(),entries=[];
  for(const project of visible){
    const binding=allowed.has(project.account_id)?identity(project,context):null;
    if(!binding){entries.push({kind:'project',project});continue;}
    let entry=groups.get(binding.key);
    if(!entry){entry={kind:'group',group:{id:binding.canonicalId,canonicalProjectId:binding.canonicalId,identityKey:binding.key,native:true,fixtureGroupId:binding.fixtureGroupId},records:[],reviews:[],custodyRecords:[],binding};groups.set(binding.key,entry);entries.push(entry);}
    entry.records.push(project);
    const account=accounts.find(row=>row.account_id===project.account_id);
    (project.origin?.kind==='corpus_seed'||account?.type==='personal'?entry.custodyRecords:entry.reviews).push(project);
  }
  for(const entry of groups.values()){
    const {binding,group,records}=entry,canonical=binding.canonicalProject||entry.custodyRecords.find(project=>project.origin?.kind==='corpus_seed');
    const sorted=[...records].sort((a,b)=>a.account_id.localeCompare(b.account_id)||a.project_id.localeCompare(b.project_id));
    const currentCanonical=canonical&&records.includes(canonical)?canonical:null;
    const consolidated=currentCanonical&&projectConsolidation(context,currentCanonical);
    const institutionHosts=sorted.filter(project=>entry.reviews.includes(project));
    const institutionAnchors=institutionHosts.filter(project=>records.some(row=>row.physical_entity_binding?.anchorProjectId===project.project_id));
    const host=consolidated?.target&&records.includes(consolidated.target)?consolidated.target:institutionAnchors[0]||institutionHosts[0]||currentCanonical||sorted[0];
    const account=accounts.find(row=>row.account_id===host.account_id),path=projectPath(account,host);
    Object.assign(group,{name:commonProjectName(binding.name||canonical?.name||host.name,canonical?.origin||host.origin),country:binding.physical?.country||canonical?.country||host.country,sector:binding.physical?.sector||canonical?.sector||host.sector,canonicalProject:canonical||null,hostProject:host,href:path?`${path}?view=project`:null});
    entry.activityKey=`project:${group.canonicalProjectId}`;
    delete entry.binding;
  }
  return entries;
}

export function canonicalProjectForContext(context,project){
  return canonicalProjectEntries(context.projects||[],context).find(entry=>entry.kind==='group'&&entry.records.some(row=>row.project_id===project?.project_id&&row.account_id===project?.account_id))||null;
}
