// Working research remains separate from account findings and approvals.
// The same bounded format is used by the preview draft and the private local
// profile store; using this format does not synchronize those stores.
export const projectNotebookLimits=Object.freeze({entries:100,text:4000,quote:4000,locator:1000,refs:8,bytes:2*1024*1024});
const text=(value,max)=>typeof value==='string'?value.slice(0,max):'';
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const id=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(value);
const kinds=new Set(['observation','question']);
const taskStatuses=new Set(['open','done']);
const sourceFields={recordId:2000,title:2000,versionId:2000,sha256:64,publisherName:1000,capturedAt:100,captureMethod:300,originalHref:4000,archiveHref:4000};
const refFields={source:['recordId','versionId','sha256'], 'map-feature':['recordId','versionId','sha256','featureIndex','featureId','layerId'], stakeholder:['stakeholderId','revision'], question:['noteId','revision'], 'draft-finding':['accountId','projectId','phaseId','frameworkId','checkSet','checkId','cycleId','revision','engagementId','findingId'], action:['accountId','projectId','phaseId','frameworkId','checkSet','checkId','cycleId','revision','actionId']};
const commonRefFields=['kind','projectIdentity','label','locator','quote'];
function source(value){if(!object(value))return null;const result=Object.fromEntries(Object.entries(sourceFields).map(([key,max])=>[key,text(value[key],max)]));if(!result.recordId)return null;if(!/^[a-f0-9]{64}$/i.test(result.sha256))result.sha256='';return result;}
const revision=value=>Number.isSafeInteger(value)&&value>=0?value:null;
export function normalizeProjectNotebookReference(value,{projectIdentity}={}){
  if(!object(value)||!Object.hasOwn(refFields,value.kind))return null;
  if(value.projectIdentity!==undefined&&!id(value.projectIdentity)||projectIdentity&&value.projectIdentity&&value.projectIdentity!==projectIdentity)return null;
  const result={kind:value.kind,...(value.projectIdentity?{projectIdentity:value.projectIdentity}:{})};
  for(const key of ['label','locator','quote'])if(value[key])result[key]=text(value[key],key==='label'?500:projectNotebookLimits[key]);
  const copyIds=keys=>{for(const key of keys){if(value[key]!==undefined&&!id(value[key]))return false;if(value[key]!==undefined)result[key]=value[key];}return true;};
  if(value.kind==='source'||value.kind==='map-feature'){
    if(typeof value.recordId==='string'&&value.recordId&&value.recordId.length<=2000)result.recordId=value.recordId;
    if(typeof value.versionId==='string'&&value.versionId&&value.versionId.length<=2000)result.versionId=value.versionId;
    if(/^[a-f0-9]{64}$/i.test(value.sha256||''))result.sha256=value.sha256;
    if(!result.recordId&&!result.versionId)return null;
    if(value.kind==='map-feature'){
      if(!result.versionId||!result.sha256||!Number.isSafeInteger(value.featureIndex)||value.featureIndex<0||value.featureIndex>10000000)return null;
      result.featureIndex=value.featureIndex;
      for(const key of ['featureId','layerId'])if(value[key]!==undefined){if(!['string','number'].includes(typeof value[key])||String(value[key]).length>500||typeof value[key]==='number'&&!Number.isFinite(value[key]))return null;result[key]=value[key];}
    }
  }else{
    if(!value.projectIdentity)return null;
    if(value.kind==='stakeholder'){if(!copyIds(['stakeholderId'])||!result.stakeholderId)return null;}
    if(value.kind==='question'){if(!copyIds(['noteId'])||!result.noteId)return null;}
    if(value.kind==='draft-finding'){
      if(!copyIds(['accountId','projectId','phaseId','frameworkId','checkId','cycleId','engagementId','findingId'])||!result.accountId||!result.projectId)return null;
      if(result.engagementId||result.findingId){if(!result.engagementId||!result.findingId)return null;}
      else{if(!result.phaseId||!result.frameworkId||!result.checkId||!['detailed','diagnostic'].includes(value.checkSet))return null;result.checkSet=value.checkSet;}
      if(revision(value.revision)===null)return null;
    }
    if(value.kind==='action'){
      if(!copyIds(['accountId','projectId','phaseId','frameworkId','checkId','cycleId','actionId'])||!result.accountId||!result.projectId||!result.phaseId||!result.frameworkId||!result.checkId||!result.actionId||!['detailed','diagnostic'].includes(value.checkSet)||revision(value.revision)===null)return null;result.checkSet=value.checkSet;
    }
    if(value.revision!==undefined){if(revision(value.revision)===null)return null;result.revision=value.revision;}
  }
  return result;
}
export function projectNotebookSource(record){
  return source({recordId:record?.id,title:record?.title,versionId:record?.archive?.versionId,sha256:record?.sourceSha256,publisherName:record?.publisherName,capturedAt:record?.capturedAt,captureMethod:record?.archive?.captureMethod,originalHref:record?.originalHref||record?.originalUrl||record?.sourceUrl,archiveHref:record?.archiveHref});
}
export function projectNotebookReferences(note,options={}){
  const values=[...(note?.source?[{kind:'source',recordId:note.source.recordId,...(note.source.versionId?{versionId:note.source.versionId}:{}),...(note.source.sha256?{sha256:note.source.sha256}:{})}]:[]),...(Array.isArray(note?.refs)?note.refs:[])],seen=new Set();
  return values.flatMap(value=>{const ref=normalizeProjectNotebookReference(value,options);if(!ref)return [];const key=JSON.stringify(ref);if(seen.has(key))return [];seen.add(key);return [ref];}).slice(0,projectNotebookLimits.refs);
}
export function normalizeProjectNotebookDraft(value={},options={}){
  const result=Object.fromEntries(['introduction','research_notes','spatial_notes'].map(key=>[key,text(value?.[key],20000)])),seen=new Set();
  result.sourceNotes=(Array.isArray(value?.sourceNotes)?value.sourceNotes:[]).slice(0,projectNotebookLimits.entries).flatMap(note=>{
    if(!object(note)||!/^[-A-Za-z0-9]{1,100}$/.test(note.id||'')||seen.has(note.id)||!kinds.has(note.kind))return [];
    const reference=source(note.source),refs=projectNotebookReferences({...note,source:reference},options);
    if(!reference&&!refs.length&&note.kind!=='question')return [];seen.add(note.id);
    const task=note.kind==='question'&&note.task&&taskStatuses.has(note.task.status)?{status:note.task.status,createdAt:text(note.task.createdAt,100),updatedAt:text(note.task.updatedAt,100)}:null;
    return [{id:note.id,kind:note.kind,revision:Number.isSafeInteger(note.revision)&&note.revision>=1?note.revision:1,text:text(note.text,projectNotebookLimits.text),locator:text(note.locator,projectNotebookLimits.locator),quote:text(note.quote,projectNotebookLimits.quote),createdAt:text(note.createdAt,100),updatedAt:text(note.updatedAt,100),...(reference?{source:reference}:{}),...(refs.length?{refs}:{}),...(task?{task}:{})}];
  });
  const draft=value?.notebookDraft||{};
  result.notebookDraft={recordId:text(draft.recordId,2000),kind:kinds.has(draft.kind)?draft.kind:'observation',text:text(draft.text,projectNotebookLimits.text),locator:text(draft.locator,projectNotebookLimits.locator),quote:text(draft.quote,projectNotebookLimits.quote)};
  return result;
}
// Persisted local profiles reject unsupported fields and lossy normalization.
export function validateProjectNotebookDraft(value,options={}){
  const fail=()=>{throw Error('The private notebook contains invalid, unsupported or overlong working-reference fields.');};
  const fields=(item,allowed)=>{if(!object(item)||Object.keys(item).some(key=>!allowed.includes(key)))fail();};
  const strings=(item,limits)=>{for(const[key,max]of Object.entries(limits))if(item[key]!==undefined&&(typeof item[key]!=='string'||item[key].length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(item[key])))fail();};
  fields(value,['introduction','research_notes','spatial_notes','sourceNotes','notebookDraft']);strings(value,{introduction:20000,research_notes:20000,spatial_notes:20000});
  if(value.sourceNotes!==undefined&&(!Array.isArray(value.sourceNotes)||value.sourceNotes.length>projectNotebookLimits.entries))fail();
  for(const note of value.sourceNotes||[]){
    fields(note,['id','kind','revision','text','locator','quote','createdAt','updatedAt','source','refs','task']);strings(note,{id:100,text:4000,locator:1000,quote:4000,createdAt:100,updatedAt:100});
    if(typeof note.text!=='string'||!note.text.trim()||note.revision!==undefined&&(!Number.isSafeInteger(note.revision)||note.revision<1))fail();
    if(note.source!==undefined){fields(note.source,Object.keys(sourceFields));strings(note.source,sourceFields);if(note.source.sha256&&!/^[a-f0-9]{64}$/i.test(note.source.sha256))fail();}
    if(note.refs!==undefined&&(!Array.isArray(note.refs)||note.refs.length>projectNotebookLimits.refs))fail();
    for(const ref of note.refs||[]){fields(ref,[...commonRefFields,...(Object.hasOwn(refFields,ref?.kind)?refFields[ref.kind]:[])]);strings(ref,{projectIdentity:192,label:500,locator:1000,quote:4000,recordId:2000,versionId:2000,sha256:64});if(!normalizeProjectNotebookReference(ref,options)||ref.sha256&&!/^[a-f0-9]{64}$/i.test(ref.sha256))fail();}
    const effectiveRefs=new Set([...(note.source?[{kind:'source',recordId:note.source.recordId,...(note.source.versionId?{versionId:note.source.versionId}:{}),...(note.source.sha256?{sha256:note.source.sha256}:{})}]:[]),...(note.refs||[])].map(ref=>JSON.stringify(normalizeProjectNotebookReference(ref,options))));if(effectiveRefs.size>projectNotebookLimits.refs)fail();
    if(note.task!==undefined){fields(note.task,['status','createdAt','updatedAt']);strings(note.task,{createdAt:100,updatedAt:100});if(note.kind!=='question'||!taskStatuses.has(note.task.status))fail();}
  }
  if(value.notebookDraft!==undefined){fields(value.notebookDraft,['recordId','kind','text','locator','quote']);strings(value.notebookDraft,{recordId:2000,text:4000,locator:1000,quote:4000});if(value.notebookDraft.kind!==undefined&&!kinds.has(value.notebookDraft.kind))fail();}
  const result=normalizeProjectNotebookDraft(value,options);if(result.sourceNotes.length!==(value.sourceNotes||[]).length||new TextEncoder().encode(JSON.stringify(result)).length>projectNotebookLimits.bytes)fail();return result;
}
export function createProjectNotebookNote(draft,{id=globalThis.crypto.randomUUID(),at=new Date().toISOString(),projectIdentity}={}){
  if(!kinds.has(draft?.kind)||typeof draft?.text!=='string'||!draft.text.trim()||draft.text.length>projectNotebookLimits.text)throw Error('Write a question or observation of at most 4,000 characters.');
  if(draft.refs!==undefined&&(!Array.isArray(draft.refs)||draft.refs.length>projectNotebookLimits.refs||draft.refs.some(ref=>!normalizeProjectNotebookReference(ref,{projectIdentity}))))throw Error('Choose valid, bounded working references in this project.');
  const normalized=normalizeProjectNotebookDraft({sourceNotes:[{...draft,id,revision:1,createdAt:at,updatedAt:at}]},{projectIdentity}).sourceNotes[0];
  if(!normalized)throw Error('Choose a valid working reference, or write an independent question.');return normalized;
}
export function createProjectSourceNote(record,draft,options={}){
  const reference=projectNotebookSource(record);if(!reference)throw Error('Choose a source record for this note.');
  return createProjectNotebookNote({...draft,source:reference},options);
}
export function projectNotebookReferenceMatches(note,record){const current=projectNotebookSource(record);return Boolean(current&&note?.source&&note.source.recordId===current.recordId&&note.source.versionId===current.versionId&&note.source.sha256===current.sha256);}
export function projectNotebookReferenceStatus(ref,{projectIdentity,sources=[],stakeholders=[],notes=[],findings=[],actions=[],profileRevision}={}){
  if(!normalizeProjectNotebookReference(ref)||ref.projectIdentity&&ref.projectIdentity!==projectIdentity)return {state:'unavailable',message:'This reference belongs to another project or is unavailable.'};
  if(ref.kind==='source'||ref.kind==='map-feature'){
    const same=sources.filter(item=>ref.recordId?(item.recordId||item.id)===ref.recordId:item.versionId===ref.versionId),exact=same.find(item=>(!ref.versionId||(item.versionId||item.archive?.versionId)===ref.versionId)&&(!ref.sha256||(item.sha256||item.sourceSha256)===ref.sha256));
    if(exact&&(exact.availability==='unavailable'||exact.shareStatus==='revoked'))return {state:'unavailable',message:'The retained source is unavailable or its reference access was revoked.'};
    if(exact?.availability==='changed')return {state:'changed',message:'The retained original has changed; no replacement was selected.'};
    if(!exact)return {state:same.length?'changed':'unavailable',message:same.length?'The available source differs from the retained version or hash.':'The exact source reference is unavailable here.'};
    if(ref.kind==='map-feature'&&!Array.isArray(exact.features))return {state:'unverified',message:'The exact source version is retained; open it to inspect the referenced map feature.'};
    if(ref.kind==='map-feature'&&(!exact.features[ref.featureIndex]||ref.featureId!==undefined&&String(exact.features[ref.featureIndex].sourceId)!==String(ref.featureId)))return {state:'unavailable',message:'The referenced feature is unavailable in this exact source version.'};
    return {state:'available',message:ref.kind==='source'?(ref.versionId&&ref.sha256?'Exact source reference available.':'Source record available; no complete version and hash are pinned.'):'Exact source version and map feature available.'};
  }
  let current;
  if(ref.kind==='stakeholder')current=stakeholders.find(item=>item.id===ref.stakeholderId);
  if(ref.kind==='question')current=notes.find(item=>item.id===ref.noteId&&item.kind==='question');
  if(ref.kind==='draft-finding')current=findings.find(item=>item.accountId===ref.accountId&&item.projectId===ref.projectId&&(ref.engagementId?item.engagementId===ref.engagementId&&item.findingId===ref.findingId&&(item.cycleId||'')===(ref.cycleId||''):item.phaseId===ref.phaseId&&item.frameworkId===ref.frameworkId&&item.checkSet===ref.checkSet&&item.checkId===ref.checkId&&(item.cycleId||'')===(ref.cycleId||'')));
  if(ref.kind==='action')current=actions.find(item=>item.accountId===ref.accountId&&item.projectId===ref.projectId&&item.actionId===ref.actionId&&item.phaseId===ref.phaseId&&item.frameworkId===ref.frameworkId&&item.checkSet===ref.checkSet&&item.checkId===ref.checkId&&(item.cycleId||'')===(ref.cycleId||''));
  if(!current)return {state:'unavailable',message:'The referenced working record is unavailable here; no replacement was selected.'};
  if(ref.revision!==undefined&&ref.revision!==(ref.kind==='stakeholder'?profileRevision:current.revision))return {state:'changed',message:ref.kind==='stakeholder'?'The private profile revision differs; this note retains its original stakeholder reference.':'The working record has changed; this note retains its original revision reference.'};
  return {state:'available',message:'Referenced working record available; this is not an approval.'};
}
// A research task follows up a question. Completing it never approves a finding.
export function updateProjectResearchTask(value,noteId,status,{at=new Date().toISOString()}={}){
  const draft=normalizeProjectNotebookDraft(value),note=draft.sourceNotes.find(note=>note.id===noteId);
  if(!note||note.kind!=='question'||!taskStatuses.has(status))throw Error('Choose an existing research question and a valid task state.');
  note.task={status,createdAt:note.task?.createdAt||at,updatedAt:at};return draft;
}
export function projectResearchSummary({projectName,draft,at=new Date().toISOString()}={}){
  const normalized=normalizeProjectNotebookDraft(draft);
  const lines=['Research summary — working draft',String(projectName||'Project'),`Prepared: ${at}`,'Private working research; no institution approval or issue status.','',normalized.research_notes];
  for(const[index,note]of normalized.sourceNotes.entries()){
    lines.push('',`${index+1}. ${note.kind==='question'?'Question':'Observation'}${note.task?` · task ${note.task.status}`:''}`,note.text);
    if(note.source){lines.push(`Source: ${note.source.title}`,`Record: ${note.source.recordId}`,`Version: ${note.source.versionId||'Not recorded'}`,`SHA-256: ${note.source.sha256||'Not recorded'}`);if(note.source.originalHref)lines.push(`Publisher source: ${note.source.originalHref}`);if(note.source.archiveHref)lines.push(`Referenced capture: ${note.source.archiveHref}`);}
    for(const ref of note.refs||[])if(ref.kind!=='source'||!note.source)lines.push(`Working reference (${ref.kind}): ${JSON.stringify(ref)}`);
    lines.push(`Locator: ${note.locator||'Not recorded'}`);if(note.quote)lines.push(`Quoted passage: ${note.quote}`);
    lines.push(`Note created: ${note.createdAt}`,`Note updated: ${note.updatedAt}`);
  }
  lines.push('','This summary retains the cited versions. Check source availability and rights before sharing it.');return lines.join('\n');
}

// Targets are built only from the caller's current authorized projection. A
// source version/hash or finding revision is never replaced by its successor.
export function projectNotebookReferenceHref(ref,context,{baseHref,origin='https://esia.invalid'}={}){
  const state=projectNotebookReferenceStatus(ref,context).state;
  if(!['available','unverified','changed'].includes(state))return '';
  let base;try{base=new URL(baseHref,origin);if(base.origin!==new URL(origin).origin||base.pathname!=='/project-space'||base.searchParams.get('identity')!==context.projectIdentity)return '';}catch{return '';}
  const query=new URLSearchParams({identity:context.projectIdentity});let hash='';
  if(ref.kind==='source'||ref.kind==='map-feature'){
    if(state==='changed'||!ref.versionId||!ref.sha256)return '';
    query.set('source',ref.recordId||'');query.set('version',ref.versionId);query.set('sha256',ref.sha256);hash='personal-documents';
    if(ref.kind==='map-feature'){query.set('feature',String(ref.featureIndex));if(ref.featureId!==undefined)query.set('featureId',String(ref.featureId));if(ref.layerId!==undefined)query.set('layer',String(ref.layerId));}
  }else if(ref.kind==='stakeholder'){query.set('participant',ref.stakeholderId);query.set('returnTo',`${base.pathname}?identity=${encodeURIComponent(context.projectIdentity)}#personal-notebook`);hash='participant';}
  else if(ref.kind==='question'){query.set('note',ref.noteId);hash=`notebook-note-${ref.noteId}`;}
  else if(ref.kind==='draft-finding'){
    if(state!=='available')return '';
    const finding=(context.findings||[]).find(item=>item.accountId===ref.accountId&&item.projectId===ref.projectId&&(ref.engagementId?item.engagementId===ref.engagementId&&item.findingId===ref.findingId&&(item.cycleId||'')===(ref.cycleId||''):item.phaseId===ref.phaseId&&item.frameworkId===ref.frameworkId&&item.checkSet===ref.checkSet&&item.checkId===ref.checkId&&(item.cycleId||'')===(ref.cycleId||''))&&(ref.revision===undefined||item.revision===ref.revision));
    try{
      const url=new URL(finding?.href,origin);if(url.origin!==base.origin||url.username||url.password)return '';
      const expected=ref.engagementId?{project:ref.projectId,engagement:ref.engagementId,findingId:ref.findingId,findingRevision:String(ref.revision??finding.revision),cycleId:ref.cycleId||''}:{id:ref.projectId,phase:ref.phaseId,framework:ref.frameworkId,criterion:ref.checkId,checkSet:ref.checkSet,cycle:ref.cycleId||''};
      if(ref.engagementId&&url.searchParams.has('cycle')&&(url.searchParams.getAll('cycle').length!==1||url.searchParams.get('cycle')!==(ref.cycleId||'')))return '';
      if(url.pathname!==(ref.engagementId?'/engagements':'/project')||Object.entries(expected).some(([key,value])=>url.searchParams.getAll(key).length>1||(url.searchParams.get(key)||'')!==value))return '';
      return `${url.pathname}${url.search}${url.hash}`;
    }catch{return '';}
  }else return '';
  const href=`${base.pathname}?${query}#${hash}`;return href.length<=4096?href:'';
}

// Preview geometry is a derivative. Only a complete, identity-preserving
// mapping permits its selection to name an original feature.
export function projectNotebookSpatialFeatureMap(originals,preview){
  if(!Array.isArray(originals)||preview?.format!=='GeoJSON'||!Array.isArray(preview.features)||preview.features.length!==originals.length)return null;
  if(originals.some(feature=>feature.sourceId===undefined)||new Set(originals.map(feature=>JSON.stringify(feature.sourceId))).size!==originals.length)return null;
  const same=preview.features.every((feature,index)=>feature?.id===index+1&&feature.sourceId===originals[index].sourceId);
  return same?originals.map((_,index)=>index):null;
}
