import {createHash} from 'node:crypto';
import {normalizeProjectNotebookReference,projectNotebookReferences} from '../src/lib/project-notebook.js';

export const researchNoteCopyMediaType='application/vnd.esia.working-research-note+json';
export const researchNoteCopyMaxBytes=128*1024;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const fields=(value,allowed)=>{if(!object(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail(400,'Copy one saved notebook note using its exact source, destination and acknowledged audience only.');};
const positive=value=>Number.isSafeInteger(value)&&value>=1;
const token=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(value);
const noteId=value=>typeof value==='string'&&/^[-A-Za-z0-9]{1,100}$/.test(value);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const text=(value,max)=>typeof value==='string'&&value.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
const referenceFields=['kind','projectIdentity','recordId','versionId','sha256','featureIndex','featureId','layerId','stakeholderId','noteId','revision','accountId','projectId','phaseId','frameworkId','checkSet','checkId','cycleId','engagementId','findingId','actionId','locator'];

/** Derive one immutable working-research artifact, never a review decision.
 * No referenced record is opened or expanded and no source bytes are read. */
export function buildProjectNotebookCopySnapshot({identityId,profileRevision,note,target}={}){
  if(!uuid(identityId)||!positive(profileRevision)||!object(note)||!noteId(note.id)||!positive(note.revision)||!['observation','question'].includes(note.kind)||!text(note.text,4000)||!note.text.trim()||!text(note.locator??'',1000)||!text(note.quote??'',4000)||!uuid(target?.accountId)||!token(target?.projectId))fail(409,'The exact saved working note or destination identity is unavailable.');
  if(note.refs!==undefined&&(!Array.isArray(note.refs)||note.refs.length>8||note.refs.some(ref=>!normalizeProjectNotebookReference(ref,{projectIdentity:identityId}))))fail(409,'The saved note contains an invalid or foreign working reference.');
  if(note.source!==undefined&&(!object(note.source)||typeof note.source.recordId!=='string'||!note.source.recordId||note.source.recordId.length>2000))fail(409,'The saved source reference is invalid.');
  const refs=[...new Map(projectNotebookReferences(note,{projectIdentity:identityId}).map(ref=>{
    const retained=Object.fromEntries(referenceFields.filter(key=>ref[key]!==undefined).map(key=>[key,ref[key]]));
    return [JSON.stringify(retained),retained];
  })).entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([,ref])=>ref);
  const snapshot={format:'esia-working-research-note',schemaVersion:1,status:'unreviewed_research',
    source:{identityId,profileRevision,noteId:note.id,noteRevision:note.revision},
    audience:{kind:'local_account_project_records',accountId:target.accountId,projectId:target.projectId},
    note:{kind:note.kind,text:note.text,locator:note.locator??'',quote:note.quote??'',refs}};
  const bytes=Buffer.from(JSON.stringify(snapshot)+'\n','utf8');
  if(bytes.length>researchNoteCopyMaxBytes)fail(413,'The selected working-note snapshot exceeds its 128 KiB copy limit.');
  return {snapshot,bytes,sha256:createHash('sha256').update(bytes).digest('hex')};
}

/** Local OS-owner operation. Scope comes from the saved personal note and
 * canonical custody linkage, never account labels or caller-supplied content. */
export function createProjectNotebookCopyService({personalSpaces,workspace,projectIdentities}={}){
  function resolveTarget(identityId,target){
    const account=workspace.listAccounts().find(item=>item.custodyId===target.accountId);
    if(!account)fail(404,'The selected destination account custody is unavailable.');
    const project=workspace.readProjectSummary(account.id,target.projectId);
    if(!project)fail(404,'The selected destination project is unavailable in this account.');
    const linked=projectIdentities.lookup(account.custodyId,target.projectId);
    if(linked?.identity?.id!==identityId)fail(409,'Choose an institution project linked to this exact canonical project identity.');
    return {account,project,store:workspace.forAccount(account.id)};
  }
  return {copy(identityId,input){
    fields(input,['noteId','noteRevision','expectedProfileRevision','target','audienceAcknowledged']);
    fields(input.target,['accountId','projectId','expectedRevision']);
    if(input.audienceAcknowledged!==true)fail(400,'Acknowledge that this independent copy belongs to the selected local account project records.');
    if(!noteId(input.noteId)||!positive(input.noteRevision)||!positive(input.expectedProfileRevision)||!uuid(input.target.accountId)||!token(input.target.projectId)||!positive(input.target.expectedRevision))fail(400,'Choose one saved note revision and an exact destination custody/project revision.');
    const source=personalSpaces.get(identityId);
    if(source.identityId!==identityId||source.profile?.revision!==input.expectedProfileRevision)fail(409,'The private project profile changed. Reload the saved notebook before copying.');
    const note=source.profile.notebook?.sourceNotes?.find(item=>item.id===input.noteId);
    if(!note)fail(404,'The selected saved notebook note is unavailable.');
    if(note.revision!==input.noteRevision)fail(409,'The saved notebook note revision changed. Reload it before copying.');
    let destination=resolveTarget(identityId,input.target);
    const artifact=buildProjectNotebookCopySnapshot({identityId,profileRevision:source.profile.revision,note,target:input.target});
    const receipt=(resource,version,projectRevision,created)=>({format:'esia-research-note-copy-receipt',schemaVersion:1,created,
      source:artifact.snapshot.source,target:{accountId:destination.account.custodyId,projectId:input.target.projectId,projectRevision},
      copy:{resourceId:resource.id,versionId:version.id,sha256:version.sha256,size:version.size,mediaType:version.mediaType},
      audience:{...artifact.snapshot.audience,accountName:destination.account.name,projectName:destination.project.name,description:`Records in ${destination.account.name} / ${destination.project.name} on this computer. This independent research copy does not grant access to cited originals.`},
      href:'/?'+new URLSearchParams({account:destination.account.id,project:input.target.projectId})+'#lw-documents'});
    const existing=()=>{
      const observed=workspace.observeProjectSources(destination.account.id,input.target.projectId);
      for(const resource of observed.resources)for(const version of resource.versions){
        if(version.mode!=='managed'||version.externalReference||version.mediaType!==researchNoteCopyMediaType||version.sha256!==artifact.sha256||version.size!==artifact.bytes.length)continue;
        const original=destination.store.readVersionBounded(input.target.projectId,version.id,{maxBytes:researchNoteCopyMaxBytes});
        if(original.version.id!==version.id||original.version.sha256!==artifact.sha256||!Buffer.from(original.bytes).equals(artifact.bytes))fail(409,'The retained research copy no longer matches its exact saved snapshot.');
        return receipt(resource,version,observed.projectRevision,false);
      }
      return null;
    };
    const prior=existing();if(prior)return prior;
    let saved;
    try{saved=destination.store.mutate(input.target.projectId,input.target.expectedRevision,{type:'intake',mode:'managed',
      title:`Research ${note.kind} · ${note.text.replace(/\s+/g,' ').trim().slice(0,160)}`,filename:`research-${note.id}-r${note.revision}.research-note.json`,mediaType:researchNoteCopyMediaType,contentBase64:artifact.bytes.toString('base64')});}
    catch(error){
      if(error.status!==409)throw error;
      destination=resolveTarget(identityId,input.target);const committed=existing();if(committed)return committed;
      throw error;
    }
    for(const resource of saved.resources)for(const version of resource.versions)if(version.mode==='managed'&&version.mediaType===researchNoteCopyMediaType&&version.sha256===artifact.sha256&&version.size===artifact.bytes.length)return receipt(resource,version,saved.revision,true);
    fail(409,'The saved research-copy receipt could not be resolved. Reload the selected destination register.');
  }};
}
