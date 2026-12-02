import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,lstatSync,realpathSync,readFileSync,writeFileSync,renameSync,existsSync,readdirSync} from 'node:fs';
import {join,resolve,isAbsolute,basename} from 'node:path';
import {privateStorageDirectory} from './private-storage-path.mjs';
import {captureSource,inspectSource,cleanSourceUrl} from './source-intake.mjs';
import {normalizeCatalog,evaluateResourceRight,projectResourceCatalog,resourceDetail,validateInstrument,bibliographyReference} from '../src/lib/resource-library.js';
import {exportResourceCitations} from '../src/lib/resource-citations.js';
import {analyzeResourceSources,resourceAnalysisLimits} from './resource-analysis.mjs';
import {probeResourceSource,interpretResourceObservation,createVerificationBudget,resourceVerificationLimits} from './resource-verification.mjs';
import {getFramework} from '../src/lib/framework-register.js';
import {sourceFormDefinitionIdentity,sourceFormAcceptancePacket,validateSourceFormAcceptance} from '../src/lib/source-form-acceptance.js';
import {qualificationPreflightFromSourceForm} from '../src/lib/professional-qualification.js';

const clone=value=>structuredClone(value),sha=/^[a-f0-9]{64}$/,hash=value=>createHash('sha256').update(value).digest('hex');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status,statusCode:status});};
const stable=value=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
const arrayNames=['resources','versions','files','instruments','mappings','collections','institutions','events'];
const emptyCatalog=()=>Object.fromEntries([['schemaVersion',1],...arrayNames.map(name=>[name,[]])]);
const boundedText=(value,name,max=2000)=>{if(typeof value!=='string'||!value.trim()||value.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))fail(`${name} requires bounded nonempty text.`);return value.trim();};
function originalBase64(value,maximum){if(typeof value!=='string'||!value.length||value.length>Math.ceil(maximum/3)*4||value.length%4!==0||/[^A-Za-z0-9+/=]/.test(value))fail('Use a bounded canonical base64 original.',413);const bytes=Buffer.from(value,'base64');if(bytes.length>maximum||bytes.toString('base64')!==value)fail('Original base64 does not encode canonical complete bytes.');return bytes;}
function regular(path,max=64*1024*1024){const stat=lstatSync(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size<1||stat.size>max||realpathSync(path)!==resolve(path))fail('Use a bounded regular original file without symbolic links or hard links.');return stat;}
function publicReference(value){const clean=cleanSourceUrl(value);if(clean.removed)fail('Rights and source policy evidence must use stable credential-free source URLs.');return clean.url;}
function derivativeRightsNotice(rights){const result={};for(const key of ['attribution','adaptationNotice','license'])if(rights[key])result[key]=boundedText(rights[key],`Source ${key}`,8000);if(rights.licenseUrl)result.licenseUrl=publicReference(rights.licenseUrl);if(rights.conditions!==undefined){if(!Array.isArray(rights.conditions)||rights.conditions.length>50)fail('Source license conditions must be a bounded list.');result.conditions=rights.conditions.map(value=>boundedText(value,'Source license condition',4000));}return result;}
function policyFor(input){
  if(!input||input.robots!=='allowed'||input.terms!=='permitted')fail('Review the official source terms and robots permission before an automated request.',403);
  const result={robots:'allowed',terms:'permitted',evidenceUrl:publicReference(input.evidenceUrl),reviewedBy:boundedText(input.reviewedBy,'Source policy reviewer',300),reviewedAt:input.reviewedAt};
  if(typeof result.reviewedAt!=='string'||!Number.isFinite(Date.parse(result.reviewedAt))||Date.parse(result.reviewedAt)>Date.now()+60000)fail('Source policy review requires a real observed review time.');return result;
}
const safeFile=file=>Object.fromEntries(['id','resourceVersionId','filename','mediaType','size','sha256','sourceUrl','downloadedAt'].filter(key=>file[key]!==undefined).map(key=>[key,clone(file[key])]));
const externalKeys=['engagement','project','account','workspace','secrets','credentials','prompt','tools','provider','endpoint'];
function noForeignContext(options){if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(key=>externalKeys.some(term=>key.toLowerCase().includes(term))))fail('Resource operations accept source-only inputs; engagement data, prompts, providers and credentials are not accepted.');}

/** Independent local catalog. Construction performs no network call and starts
 * no worker/timer. All writes are atomic, bounded and outside publication roots. */
export function createResourceLibrary({directory,capture=captureSource,inspect=inspectSource,probe=probeResourceSource,assistant,sourceSignoffs,shippedInstruments=[],now=()=>new Date().toISOString()}={}){
  directory=privateStorageDirectory(directory);mkdirSync(directory,{recursive:true,mode:0o700});
  if(lstatSync(directory).isSymbolicLink()||realpathSync(directory)!==resolve(directory))fail('Resource storage must use its physical private directory.');
  const objects=join(directory,'objects');mkdirSync(objects,{recursive:true,mode:0o700});if(lstatSync(objects).isSymbolicLink())fail('Resource object storage cannot use symbolic links.');
  const statePath=join(directory,'catalog.json');
  let state={schemaVersion:1,revision:0,catalog:emptyCatalog(),analyses:[],templates:[],verifications:[],versionProposals:[],sourcePolicies:{},notifications:[],reviewFlags:[],runs:[],schedule:{enabled:false,cadence:'monthly',resourceVersionIds:[],maxResources:20,maxRequests:100,maxMilliseconds:300000,expectedRequestsPerRun:0,idleRequests:0,enabledAt:null,lastRunAt:null}};
  if(existsSync(statePath)){regular(statePath,64*1024*1024);const loaded=JSON.parse(readFileSync(statePath,'utf8'));if(loaded.schemaVersion!==1||!Number.isSafeInteger(loaded.revision)||loaded.revision<0)fail('Unsupported resource library state.');state={...state,...loaded,schedule:{...state.schedule,...loaded.schedule},catalog:normalizeCatalog(loaded.catalog)};}
  const save=()=>{if(existsSync(statePath))regular(statePath,64*1024*1024);const value={...state,revision:state.revision+1},bytes=Buffer.from(JSON.stringify(value));if(bytes.length>64*1024*1024)fail('The local resource catalog exceeded its bounded metadata size.',413);const path=join(directory,`catalog-${randomUUID()}.tmp`);writeFileSync(path,bytes,{flag:'wx',mode:0o600});renameSync(path,statePath);state.revision=value.revision;};
  const version=id=>{const value=state.catalog.versions.find(item=>item.id===id);if(!value)fail('Resource version not found.',404);return value;};
  const right=(value,action,audience='practitioner')=>{const decision=evaluateResourceRight(value,action,{audience,now:now()});if(!decision.allowed)fail(decision.reason||`The resource does not permit ${action}.`,403);};
  const fileRight=(file,action,audience='practitioner',parent=version(file.resourceVersionId))=>{if(file.resourceVersionId!==parent.id)fail('The source file belongs to another exact resource version.',409);right(parent,action,audience);if(file.rights)right({...parent,rights:file.rights},action,audience);};
  const visible=(id,audience)=>{const value=resourceDetail(state.catalog,id,{audience});if(!value)fail('Resource version not found.',404);return value;};
  const fileRecord=id=>{const file=state.catalog.files.find(item=>item.id===id);if(!file)fail('Resource file not found.',404);return file;};
  const readObject=file=>{if(!sha.test(file.sha256||'')||file.storage?.kind!=='local_sha256')fail('This original is an external reference; no permitted local copy is retained.',404);const path=join(objects,file.sha256),stat=regular(path);if(stat.size!==file.size)fail('Retained original size differs from its exact file identity.',409);const bytes=readFileSync(path);if(hash(bytes)!==file.sha256)fail('Retained original failed its exact SHA-256 check.',409);return bytes;};
  const storeBytes=(bytes,expected)=>{if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>64*1024*1024)fail('Resource originals are bounded to 64 MiB.',413);const digest=hash(bytes);if(expected&&digest!==expected)fail('Original bytes differ from the expected SHA-256.',409);const path=join(objects,digest);if(existsSync(path)){const stat=regular(path);if(stat.size!==bytes.length||hash(readFileSync(path))!==digest)fail('Existing retained bytes failed their immutable identity check.',409);}else writeFileSync(path,bytes,{flag:'wx',mode:0o600});return digest;};
  const retain=({versionId,bytes,sha256,fileId,filename,mediaType,sourceUrl,source,http,extraction})=>{
    const parent=version(versionId);right(parent,'store');if(sha256!==undefined&&!sha.test(sha256))fail('Provide an exact SHA-256 for the retained original.');const digest=hash(bytes);
    let file=fileId?fileRecord(fileId):state.catalog.files.find(item=>item.resourceVersionId===versionId&&item.sha256===digest);
    if(file&&(file.resourceVersionId!==versionId||file.sha256!==digest||file.size!==bytes.length))fail('An existing file ID cannot be reassigned to another version or byte identity.',409);
    if(file)fileRight(file,'store');storeBytes(bytes,sha256);
    if(!file){file={id:randomUUID(),resourceVersionId:versionId,sha256:digest,size:bytes.length,filename:basename(filename||'original.bin').replace(/[\x00-\x1f\x7f]/g,'_'),mediaType:mediaType||'application/octet-stream',downloadedAt:now(),sourceUrl:sourceUrl?publicReference(sourceUrl):parent.downloadUrl||parent.officialUrl};state.catalog.files.push(file);}
    file.storage={kind:'local_sha256',object:digest};if(source)file.capture=clone(source);if(http)file.http=clone(http);if(extraction)file.intakeExtraction=clone(extraction);
    state.catalog=normalizeCatalog(state.catalog);save();return{file:safeFile(file),version:visible(versionId,'practitioner'),retained:true};
  };
  const verifiedPolicy=(id,input)=>{const value=policyFor(input||state.sourcePolicies[id]);state.sourcePolicies[id]=value;return value;};
  const sourceFileFor=(id,target)=>{const files=state.catalog.files.filter(item=>item.resourceVersionId===id);return files.find(item=>item.sourceUrl===target)||files.find(item=>item.storage?.kind==='local_sha256')||(files.length===1?files[0]:undefined);};
  const retainInputRight=(versionId,fileId,digest)=>{const file=fileId?fileRecord(fileId):state.catalog.files.find(item=>item.resourceVersionId===versionId&&item.sha256===digest);if(file){if(file.resourceVersionId!==versionId)fail('Retained input must identify the exact parent resource version.',409);fileRight(file,'store');}};
  const readableInstrument=item=>{try{const file=fileRecord(item.source.fileId);fileRight(file,'derive');fileRight(file,'excerpt');return true;}catch{return false;}};
  const effectiveRightsNotice=(template,parent)=>{const recorded=derivativeRightsNotice(template.rightsNotice||{});return recorded.attribution||recorded.adaptationNotice||recorded.license||recorded.licenseUrl||recorded.conditions?.length?recorded:derivativeRightsNotice(parent.rights);};
  const acceptancePacket=instrument=>{let sourceAvailable=false,rightsAllowed=false;try{const file=fileRecord(instrument.source.fileId);fileRight(file,'derive');fileRight(file,'excerpt');rightsAllowed=true;readObject(file);sourceAvailable=true;}catch{}return sourceFormAcceptancePacket({instrument,definitionSha256:hash(stable(sourceFormDefinitionIdentity(instrument))),sourceAvailable,rightsAllowed});};
  const qualificationPreflight=(instrument,acceptance)=>{
    if(!instrument.source?.sha256||!instrument.fields?.length)return null;
    const framework=instrument.frameworks?.[0],frameworkId=typeof framework==='string'?framework:framework?.frameworkId||'project_specific_source_form',edition=typeof framework==='object'&&framework.edition||getFramework(frameworkId)?.edition||version(instrument.resourceVersionId).edition;
    return qualificationPreflightFromSourceForm({instrument,definitionSha256:acceptance.definitionSha256,mappingSha256:hash(stable(instrument.fields)),frameworkId,edition,
      rendering:{id:'resource-library-source-derived-html',revision:1,specificationSha256:hash(stable({fields:instrument.fields,structure:instrument.structure,notice:'Source-derived application form; original and project applicability require review.',format:'html'}))},sourceAvailable:acceptance.sourceAvailable,rightsAllowed:acceptance.rightsAllowed});
  };
  const shippedRevision=instrument=>{const candidate=shippedInstruments.find(row=>row.id===instrument.id);if(!candidate||(candidate.definitionRevision||1)<=(instrument.definitionRevision||1)||candidate.resourceVersionId!==instrument.resourceVersionId||candidate.source?.sha256!==instrument.source?.sha256||candidate.source?.fileId!==instrument.source?.fileId)return null;const checked=validateInstrument(candidate,state.catalog);return{candidate:checked,definitionSha256:hash(stable(sourceFormDefinitionIdentity(checked)))}};
  const revisionProposal=instrument=>{const next=shippedRevision(instrument);if(!next)return null;return {requiresExplicitAdoption:true,definitionRevision:next.candidate.definitionRevision,definitionSha256:next.definitionSha256,currentDefinitionSha256:hash(stable(sourceFormDefinitionIdentity(instrument))),revisionNote:next.candidate.revisionNote||'',addedFields:next.candidate.fields.filter(row=>!instrument.fields.some(field=>field.id===row.id)),changedFields:next.candidate.fields.filter(row=>instrument.fields.some(field=>field.id===row.id&&stable(field)!==stable(row))),removedFieldIds:instrument.fields.filter(row=>!next.candidate.fields.some(field=>field.id===row.id)).map(row=>row.id),structure:clone(next.candidate.structure)}};
  const acceptedScope=instrument=>{const acceptance=instrument.approval?.professionalAcceptance;if(!acceptance)return{fields:clone(instrument.fields),structure:clone(instrument.structure)};const excluded=new Set(acceptance.fieldReviews.filter(row=>row.decision==='excluded').map(row=>row.fieldId)),sections=new Set(acceptance.sectionReviews.filter(row=>row.decision==='excluded').map(row=>row.sectionId)),structure=instrument.structure.filter(row=>!sections.has(row.id)),included=new Set(structure.flatMap(row=>row.fieldIds||[])),fields=instrument.fields.filter(row=>!excluded.has(row.id)&&included.has(row.id));return{fields:clone(fields),structure:clone(structure.map(row=>({...row,fieldIds:row.fieldIds.filter(id=>fields.some(field=>field.id===id))})))}};
  const publicTemplate=(template,audience)=>{
    visible(template.resourceVersionId,audience);const parent=version(template.resourceVersionId),instrument=state.catalog.instruments.find(item=>item.id===template.instrumentId),file=fileRecord(template.source.fileId);fileRight(file,'derive',audience);fileRight(file,'excerpt',audience);if(instrument?.approval?.status!=='approved')fail('The source instrument is no longer approved.',403);if(instrument.acceptancePolicy?.version===1&&stable(template.fields)!==stable(acceptedScope(instrument).fields))fail('The accepted source-field scope changed. Create a new reviewed template for the current scope.',409);
    const publicView=['client','public'].includes(audience);if(!publicView)return clone(template);fileRight(file,'redistribute',audience);if(instrument.approval.audience!=='public'||template.approval?.audience!=='public')fail('An explicit public editorial approval is required for this template.',403);
    const allowed=['id','instrumentId','resourceVersionId','title','kind','authorityCategory','source','fields','approval','createdAt','citation','rightsNotice','notice'],value=Object.fromEntries(allowed.filter(key=>template[key]!==undefined).map(key=>[key,clone(template[key])]));
    value.approval={status:template.approval.status,audience:'public',reviewedAt:template.approval.reviewedAt};value.source=Object.fromEntries(['fileId','sha256','page','section','locator'].filter(key=>template.source[key]!==undefined).map(key=>[key,clone(template.source[key])]));
    value.fields=validateInstrument({...instrument,...acceptedScope(instrument),fields:template.fields,approval:template.approval},state.catalog).fields;
    value.citation=bibliographyReference(state.catalog,template.resourceVersionId);value.rightsNotice=effectiveRightsNotice(template,parent);return value;
  };
  const sourceMatches=({query,versionIds,audience='practitioner',limit=40})=>{
    const stopWords=new Set('what which where when why how should shall must would could does do the a an and or of to for in on is are be include contain describe explain please'.split(' ')),terms=[...new Set(boundedText(query,'Resource source question',2000).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)||[])].filter(term=>!stopWords.has(term)),allowed=new Set(versionIds),matches=[];if(!terms.length)return[];
    for(const analysis of state.analyses){if(!allowed.has(analysis.resourceVersionId))continue;const parent=version(analysis.resourceVersionId);if(['client','public'].includes(audience))continue; // Client text is separately curated, never an automatic full-text disclosure.
      if(!evaluateResourceRight(parent,'index',{audience,now:now()}).allowed||!evaluateResourceRight(parent,'excerpt',{audience,now:now()}).allowed)continue;
      for(const passage of analysis.passages){try{const file=fileRecord(passage.fileId);fileRight(file,'index',audience);fileRight(file,'excerpt',audience);}catch{continue;}const lower=passage.quote.toLowerCase();if(!terms.every(term=>lower.includes(term)))continue;matches.push({...clone(passage),score:terms.reduce((sum,term)=>sum+lower.split(term).length-1,0)});}
    }
    return matches.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,limit);
  };
  const api={
    async catalog({audience='practitioner',query='',filters={}}={}){
      const metadata=projectResourceCatalog(state.catalog,{audience,query,filters});if(!query.trim()||['client','public'].includes(audience))return{...metadata,revision:state.revision};
      const base=projectResourceCatalog(state.catalog,{audience,filters}),matches=sourceMatches({query,versionIds:base.versions.map(row=>row.resourceVersionId),audience,limit:100}),ids=new Set([...metadata.versions.map(row=>row.resourceVersionId),...matches.map(row=>row.resourceVersionId)]);
      const rows=base.versions.filter(row=>ids.has(row.resourceVersionId)).map(row=>({...row,snippets:matches.filter(item=>item.resourceVersionId===row.resourceVersionId).slice(0,3).map(item=>({quote:item.quote.slice(0,800),locator:item.locator,page:item.page,fileId:item.fileId,sourceSha256:item.sourceSha256,method:item.method}))}));
      const facetFields={institutions:'institutionId',publishers:'publisher',types:'type',statuses:'status',topics:'topics',lifecycleStages:'lifecycleStages',sectors:'sectors',geographies:'geographies',languages:'language'},facets={};for(const [facet,field]of Object.entries(facetFields)){const counts=new Map();for(const row of rows)for(const value of new Set(Array.isArray(row[field])?row[field]:[row[field]]))if(value)counts.set(value,(counts.get(value)||0)+1);facets[facet]=[...counts].sort(([a],[b])=>a.localeCompare(b)).map(([value,count])=>({value,count}));}
      return{...metadata,resources:rows,versions:rows,total:rows.length,facets,revision:state.revision,searchMethod:'metadata_and_permitted_retained_text'};
    },
    async detail(id,{audience='practitioner'}={}){
      const detail=visible(id,audience),parent=version(id),allowed=evaluateResourceRight(parent,'index',{audience,now:now()}).allowed&&evaluateResourceRight(parent,'excerpt',{audience,now:now()}).allowed;
      const analyses=audience==='practitioner'&&allowed?state.analyses.filter(item=>item.resourceVersionId===id).filter(item=>{try{const ids=new Set([...(item.documents||[]).map(row=>row.versionId),...(item.passages||[]).map(row=>row.fileId)]);for(const fileId of ids){const file=fileRecord(fileId);fileRight(file,'index',audience);fileRight(file,'excerpt',audience);}return true;}catch{return false;}}).map(item=>({...clone(item),instruments:(item.instruments||[]).filter(readableInstrument).map(clone),...(item.aiCandidates?{aiCandidates:item.aiCandidates.filter(readableInstrument).map(clone)}:{})})):[];
      return{...detail,...(audience==='practitioner'?{instruments:detail.instruments.map(item=>{const source=state.catalog.instruments.find(row=>row.id===item.id);const acceptance=acceptancePacket(source);return {...item,acceptancePacket:acceptance,qualificationPreflight:qualificationPreflight(source,acceptance),revisionProposal:revisionProposal(source)}})}:{}),files:detail.files.map(file=>({...file,downloadable:file.downloadable&&fileRecord(file.id).storage?.kind==='local_sha256'})),analyses,templates:state.templates.filter(item=>item.resourceVersionId===id).flatMap(item=>{try{return[publicTemplate(item,audience)];}catch{return[];}}),...(audience==='practitioner'?{verification:state.verifications.filter(item=>item.resourceVersionId===id).slice(-10).map(item=>({...item})),versionProposals:clone(state.versionProposals.filter(item=>item.previousVersionId===id)),reviewFlags:clone(state.reviewFlags.filter(item=>item.resourceVersionId===id))}:{})};
    },
    async citation(ids,format='csl-json',{audience='practitioner'}={}){if(!Array.isArray(ids)||ids.length>100||new Set(ids).size!==ids.length)fail('Select at most 100 distinct resource versions for citation export.');const records=ids.map(id=>{visible(id,audience);return bibliographyReference(state.catalog,id);});return{format,mediaType:format==='csv'?'text/csv':format==='csl-json'?'application/json':'text/plain',content:exportResourceCitations(records,format)};},
    async importCatalog(input){
      const incoming=normalizeCatalog(input),next=clone(state.catalog);
      for(const name of arrayNames)for(const item of incoming[name]||[]){
        const previous=next[name].find(row=>row.id===item.id);
        if(!previous){next[name].push(item);continue;}
        if(stable(previous)===stable(item))continue;
        // A retained edition may gain its missing descriptive classification
        // once. Every other field, including rights/reviews/source custody,
        // must be identical. Existing human classifications remain immutable
        // through import; final validation checks parent/file agreement.
        if(['versions','files'].includes(name)&&previous.referenceMetadata===undefined&&item.referenceMetadata!==undefined&&stable({...previous,referenceMetadata:item.referenceMetadata})===stable(item))previous.referenceMetadata=clone(item.referenceMetadata);
        else fail(`An existing ${name} identity cannot be silently overwritten.`,409);
      }
      state.catalog=normalizeCatalog(next);save();return{imported:true,revision:state.revision,resources:state.catalog.resources.length,versions:state.catalog.versions.length};
    },
    async reviewVersion(id,input={}){
      noForeignContext(input);if(Object.keys(input).some(key=>!['reviewedBy','statement','rights','curation','summary','topics','status','supersededBy'].includes(key)))fail('Resource review can change rights, editorial summary/topics and curation only; publication identity and editions remain immutable.');const previous=version(id),reviewedBy=boundedText(input.reviewedBy,'Resource reviewer',300),statement=boundedText(input.statement,'Resource review statement',8000),reviewedAt=now(),next=clone(previous);
      if(input.rights){next.rights={...clone(input.rights),reviewedBy,reviewedAt};if(Object.values(next.rights.actions||{}).some(value=>value==='permitted')&&(!next.rights.evidenceUrl||!next.rights.attribution))fail('Positive permissions need source evidence and an explicit attribution requirement.');}
      if(input.curation)next.curation={...clone(input.curation),reviewedBy,reviewedAt};if(input.summary!==undefined)next.summary=input.summary;if(input.topics!==undefined)next.topics=input.topics;if(input.status!==undefined)next.status=input.status;
      if(input.supersededBy!==undefined){if(input.supersededBy!==null&&input.supersededBy!==''&&(input.supersededBy===id||version(input.supersededBy).resourceId!==previous.resourceId))fail('A successor must be another retained edition of the same publication.');next.supersededBy=input.supersededBy;}
      const reviewedFields=value=>Object.fromEntries(['rights','curation','summary','topics','status','supersededBy'].filter(key=>value[key]!==undefined).map(key=>[key,clone(value[key])]));
      state.catalog=normalizeCatalog({...state.catalog,versions:state.catalog.versions.map(item=>item.id===id?next:item),events:[...state.catalog.events,{id:randomUUID(),type:'resource_version_review',resourceVersionId:id,reviewedBy,reviewedAt,statement,previous:reviewedFields(previous),current:reviewedFields(next)}]});save();return{version:visible(id,'practitioner')};
    },
    async ingestUpload({versionId,filename,mediaType,contentBase64,sha256}={}){right(version(versionId),'store');const bytes=originalBase64(contentBase64,16*1024*1024),digest=hash(bytes);if(sha256!==undefined&&sha256!==digest)fail('Uploaded original bytes differ from the expected SHA-256.',409);retainInputRight(versionId,undefined,digest);const staged=await inspect({filename,mediaType,contentBase64,receivedVia:'file_upload'});return retain({versionId,bytes,sha256:digest,filename:staged.filename,mediaType:staged.mediaType,extraction:staged.metadata?.extraction});},
    async ingestRetained({versionId,path,sha256,fileId,filename,mediaType,sourceUrl}={}){const parent=version(versionId);right(parent,'store');retainInputRight(versionId,fileId,sha256);if(typeof path!=='string'||!isAbsolute(path)||!sha.test(sha256||''))fail('Select an absolute retained-original path and its verified expected SHA-256.');regular(path);const bytes=readFileSync(path);return retain({versionId,bytes,sha256,fileId,filename:filename||basename(path),mediaType,sourceUrl});},
    async acquire(id,options={}){
      noForeignContext(options);const parent=version(id);right(parent,'retrieve');right(parent,'store');const retained=state.catalog.files.find(item=>item.resourceVersionId===id&&item.storage?.kind==='local_sha256');
      if(retained&&!options.refresh){fileRight(retained,'store');readObject(retained);return{file:safeFile(retained),version:visible(id,'practitioner'),retained:true,reused:true,requests:0};}
      verifiedPolicy(id,options.sourcePolicy);const target=parent.downloadUrl||parent.officialUrl;if(!target)fail('The resource has no configured official source.');const targetFile=sourceFileFor(id,target);if(targetFile){fileRight(targetFile,'retrieve');fileRight(targetFile,'store');}
      const result=await capture(target,{maximumBytes:16*1024*1024,timeoutMs:30000,inspect}),bytes=Buffer.from(result.contentBase64,'base64');
      if(!bytes.length||bytes.length!==result.size||hash(bytes)!==result.sha256)fail('The source transfer failed its original-byte identity check.',409);
      const expectedPdf=/\.pdf(?:$|[?#])/i.test(target)||state.catalog.files.some(item=>item.resourceVersionId===id&&item.mediaType==='application/pdf');if(expectedPdf&&bytes.subarray(0,5).toString()!=='%PDF-')fail('The official source returned a page or access challenge instead of its expected PDF original.',422);
      if(/html/i.test(result.mediaType)&&/^(?:just a moment|access denied|attention required|request rejected|403 forbidden)/i.test(String(result.metadata?.title||'')))fail('An access challenge cannot be retained as the requested original.',422);
      if(retained&&result.sha256!==retained.sha256){storeBytes(bytes,result.sha256);const observation={resourceVersionId:id,checkedAt:now(),status:200,sha256:result.sha256,size:result.size,outcome:'changed_bytes',requiresReview:true,note:'Changed download retained only as a version proposal; historical edition and original remain unchanged.'};state.verifications.push(observation);state.versionProposals.push({id:randomUUID(),previousVersionId:id,status:'pending',observedFile:{sha256:result.sha256,size:result.size,mediaType:result.mediaType,filename:result.filename,storage:{kind:'local_sha256',object:result.sha256},source:clone(result.source)},createdAt:now()});save();return{requiresReview:true,observation};}
      return retain({versionId:id,bytes,sha256:result.sha256,filename:result.filename,mediaType:result.mediaType,sourceUrl:result.source.originalUrl,source:result.source,http:result.http,extraction:result.metadata?.extraction});
    },
    async analyze(id,options={}){
      noForeignContext(options);if(Object.keys(options).some(key=>!['fileId','ai'].includes(key)))fail('Analysis accepts only an exact file ID and an explicit AI choice.');const parent=version(id);right(parent,'index');right(parent,'excerpt');if(options.ai)right(parent,'ai');
      const files=state.catalog.files.filter(item=>item.resourceVersionId===id&&item.storage?.kind==='local_sha256'&&(!options.fileId||item.id===options.fileId));for(const file of files){fileRight(file,'index');fileRight(file,'excerpt');if(options.ai){fileRight(file,'ai');fileRight(file,'derive');}}
      const canDerive=evaluateResourceRight(parent,'derive',{audience:'practitioner',now:now()}).allowed&&files.every(file=>{try{fileRight(file,'derive');return true;}catch{return false;}});
      const analysis=await analyzeResourceSources({version:parent,files,readFile:async fileId=>readObject(fileRecord(fileId)),provider:assistant,ai:options.ai===true,derive:canDerive});
      const candidates=canDerive?[...analysis.instruments,...(analysis.aiCandidates||[])]:[];
      const retainedIds=new Set(state.catalog.instruments.filter(item=>item.resourceVersionId===id).map(item=>`${item.source.fileId}:${item.title}:${item.source.page}`));
      for(const item of candidates){const key=`${item.source.fileId}:${item.title}:${item.source.page}`;if(retainedIds.has(key))continue;const valid=validateInstrument(item,state.catalog);state.catalog.instruments.push(valid);retainedIds.add(key);}
      if(!canDerive){analysis.instruments=[];analysis.aiCandidates=[];analysis.warnings.push('Derivative extraction is not permitted; no instrument definitions were registered.');}
      state.analyses=state.analyses.filter(item=>item.resourceVersionId!==id);state.analyses.push(analysis);state.catalog=normalizeCatalog(state.catalog);save();return{analysis:clone(analysis),instruments:clone(state.catalog.instruments.filter(item=>item.resourceVersionId===id&&readableInstrument(item)))};
    },
    async reviewInstrument(id,input={}, {sourceSignoffs:operationSignoffs}={}){
      noForeignContext(input);const instrument=state.catalog.instruments.find(item=>item.id===id);if(!instrument)fail('Instrument candidate not found.',404);const parent=version(instrument.resourceVersionId);right(parent,'derive');right(parent,'excerpt');
      if(input.decision==='adopt_shipped_revision'){
        if(input.comparisonExamined!==true)fail('Review the added fields, changed meanings and source structure before adopting this revision.');
        const sourceFile=fileRecord(instrument.source.fileId);fileRight(sourceFile,'derive');fileRight(sourceFile,'excerpt');readObject(sourceFile);const proposed=shippedRevision(instrument);if(!proposed)fail('No later shipped revision matches this exact retained source.',409);
        if(input.expectedDefinitionSha256!==hash(stable(sourceFormDefinitionIdentity(instrument)))||input.expectedShippedDefinitionSha256!==proposed.definitionSha256)fail('The installed or proposed definition changed. Reload the revision comparison.',409);
        const reviewedBy=boundedText(input.reviewedBy,'Revision reviewer',300),statement=boundedText(input.statement,'Source revision adoption rationale',4000),reviewedAt=now();if((instrument.definitionHistory||[]).length>=50)fail('The source definition history reached its bounded limit.',413);
        const next=validateInstrument({...proposed.candidate,definitionHistory:[...(instrument.definitionHistory||[]),{definition:sourceFormDefinitionIdentity(instrument),approval:clone(instrument.approval),approvalHistory:clone(instrument.approvalHistory||[]),supersededAt:reviewedAt,supersededBy:reviewedBy,statement}],approval:{status:'draft',audience:'internal'},revisionAdoption:{reviewedBy,reviewedAt,statement,previousDefinitionSha256:input.expectedDefinitionSha256,shippedDefinitionSha256:proposed.definitionSha256}},state.catalog);
        state.catalog.instruments=state.catalog.instruments.map(row=>row.id===id?next:row);save();return{instrument:clone(next),requiresNewProfessionalAcceptance:true};
      }
      if(!['approved','rejected','approve','reject'].includes(input.decision))fail('Approve or reject the exact extracted instrument.');const sourceFile=fileRecord(instrument.source.fileId);fileRight(sourceFile,'derive');fileRight(sourceFile,'excerpt');readObject(sourceFile);
      if(input.audience!==undefined&&!['public','internal'].includes(input.audience))fail('Instrument editorial audience must be public or internal.');if(input.audience==='public'){visible(parent.id,'client');fileRight(sourceFile,'redistribute','client');}
      const approval={status:['approved','approve'].includes(input.decision)?'approved':'rejected',audience:input.audience||'internal',reviewedBy:boundedText(input.reviewedBy,'Instrument reviewer',300),reviewedAt:now(),statement:boundedText(input.statement,'Source and field verification statement',4000)};
      const next=clone(instrument);
      if(input.fields!==undefined){if(!Array.isArray(input.fields)||input.fields.length!==instrument.fields.length||input.fields.some((field,index)=>field.id!==instrument.fields[index].id||field.label!==instrument.fields[index].label))fail('Field review can map extracted fields without rewriting their source headings.');next.fields=instrument.fields.map((field,index)=>({...field,canonicalPath:input.fields[index].canonicalPath||''}));}
      if(approval.status==='approved'&&instrument.acceptancePolicy?.version===1){
        if(stable(next.fields)!==stable(instrument.fields))fail('Save field-mapping revisions before approving their exact definition. Reload the acceptance worksheet.',409);
        approval.professionalAcceptance=validateSourceFormAcceptance({packet:acceptancePacket(next),input:input.professionalAcceptance,reviewedBy:approval.reviewedBy,reviewedAt:approval.reviewedAt});
        const signoffs=operationSignoffs||sourceSignoffs;if(signoffs){approval.professionalAcceptance.signoff=await signoffs.requireComplete({policyId:input.professionalAcceptance.policyId,policyRevision:input.professionalAcceptance.policyRevision,subject:{id:next.id,sha256:approval.professionalAcceptance.definitionSha256},authorId:next.authorId||'source-analysis',stageApprovals:input.professionalAcceptance.stageApprovals,context:{institutionId:state.catalog.resources.find(row=>row.id===parent.resourceId)?.institutionId}});if(!approval.professionalAcceptance.signoff.complete)fail('Complete every required institutional source-form sign-off stage before final acceptance.',409);}
      }
      next.approvalHistory=[...(instrument.approvalHistory||[]),{id:randomUUID(),previous:clone(instrument.approval),current:clone(approval),reviewedBy:approval.reviewedBy,reviewedAt:approval.reviewedAt,statement:approval.statement}];next.approval=approval;validateInstrument(next,state.catalog);state.catalog.instruments=state.catalog.instruments.map(item=>item.id===id?next:item);save();return{instrument:clone(next)};
    },
    async createTemplate(instrumentId,input={}){
      noForeignContext(input);const instrument=state.catalog.instruments.find(item=>item.id===instrumentId);if(!instrument||instrument.approval?.status!=='approved')fail('An approved, source-validated instrument is required before generating a template.',409);const parent=version(instrument.resourceVersionId),sourceFile=fileRecord(instrument.source.fileId);fileRight(sourceFile,'derive');fileRight(sourceFile,'excerpt');readObject(sourceFile);
      const accepted=instrument.approval.professionalAcceptance,template={id:randomUUID(),instrumentId,resourceVersionId:instrument.resourceVersionId,title:input.title?boundedText(input.title,'Template title',500):instrument.title,kind:'source_derived_form',authorityCategory:instrument.authorityCategory,source:clone(instrument.source),fields:acceptedScope(instrument).fields,approval:clone(instrument.approval),createdAt:now(),citation:bibliographyReference(state.catalog,instrument.resourceVersionId),rightsNotice:derivativeRightsNotice(parent.rights),notice:'Source-derived application form. Retain attribution and review completeness and applicability; this generated form is not an unaltered institutional original.'+(accepted?` Accepted scope: ${accepted.scopeStatement}${accepted.scope==='limited'?` Limited acceptance: ${accepted.exclusionCount} explicitly excluded source items are omitted.`:''}`:'')};state.templates.push(template);save();return{template:clone(template)};
    },
    async instrumentWorkflowDefinition(id){
      const instrument=state.catalog.instruments.find(row=>row.id===id);
      if(!instrument)fail('Instrument not found.',404);
      if(instrument.approval?.status!=='approved')fail('Review and approve the source fields before using this instrument with project records.',409);
      const sourceFile=fileRecord(instrument.source.fileId),parent=version(instrument.resourceVersionId);
      fileRight(sourceFile,'derive');fileRight(sourceFile,'excerpt');readObject(sourceFile);
      const checked=validateInstrument(instrument,state.catalog);
      const parentNotice=derivativeRightsNotice(parent.rights),fileNotice=derivativeRightsNotice(sourceFile.rights||{});
      const rightsNotice={conditions:[...new Set([...(parentNotice.conditions||[]),...(fileNotice.conditions||[])])]};
      for(const key of ['attribution','adaptationNotice','license','licenseUrl']){const notices=[...new Set([parentNotice[key],fileNotice[key]].filter(Boolean))];if(notices.length)rightsNotice[key]=notices.join('\n');}
      // One previous shipped parent used the publication label as its policy
      // edition. Migrate that exact binding at read time without rewriting old
      // records. Explicit instrument mappings must match the canonical edition.
      const explicit=checked.frameworks!==undefined,mappings=explicit?checked.frameworks:parent.frameworks;
      if(!Array.isArray(mappings)||mappings.length>100)fail('Use bounded, reviewed instrument framework mappings.',409);
      const requirementMappings=mappings.map(mapping=>{
        if(!mapping||typeof mapping!=='object'||Array.isArray(mapping))fail('Use structured instrument framework mappings.',409);
        const framework=getFramework(mapping.frameworkId);
const legacyParent = false;
        if(framework&&mapping.edition!==framework.edition&&!legacyParent)fail('The instrument framework mapping conflicts with its exact canonical policy edition. Review this mapping before using project criteria.',409);
        return {...clone(mapping),declaredEdition:mapping.edition,edition:framework?.edition||mapping.edition,recognized:Boolean(framework)};
      });
      return {instrument:{...clone(checked),...acceptedScope(checked)},resource:{...bibliographyReference(state.catalog,parent.id),frameworks:clone(parent.frameworks),rights:clone(parent.rights)},requirementMappings,rightsNotice};
    },
    async renderTemplate(id,values={}, {audience='practitioner'}={}){
      const item=state.templates.find(row=>row.id===id);if(!item)fail('Template not found.',404);const template=publicTemplate(item,audience),instrument=state.catalog.instruments.find(row=>row.id===template.instrumentId);if(instrument?.approval?.status!=='approved')fail('The template source instrument is not currently approved.',403);if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(key=>!template.fields.some(field=>field.id===key)))fail('Provide values only for this approved template field list.');
      const fields=template.fields.map(field=>{const value=values[field.id]??'';if(typeof value!=='string'||value.length>16000)fail('Template values must be bounded plain text.');return{...field,value};});
      const rightsNotice=effectiveRightsNotice(template,version(template.resourceVersionId)),notices=[rightsNotice.attribution,rightsNotice.license,rightsNotice.licenseUrl,rightsNotice.adaptationNotice,...(rightsNotice.conditions||[])].filter(Boolean);
      const markdown=[`# ${template.title}`,'',template.notice,'',...fields.flatMap(field=>[`## ${field.label}`,'',field.value,'']),`Source: ${template.citation.title}; edition ${template.citation.edition}; ${template.citation.officialUrl}`,`Source location: ${template.source.locator}`,`Source SHA-256: ${template.source.sha256}`,'',...notices].join('\n');return{format:'esia-resource-template-output',schemaVersion:1,templateId:id,resourceVersionId:template.resourceVersionId,source:template.source,citation:template.citation,rightsNotice,fields,markdown};
    },
    async verify(id,options={}){
      noForeignContext(options);const parent=version(id);right(parent,'retrieve');verifiedPolicy(id,options.sourcePolicy);const previous=state.verifications.filter(item=>item.resourceVersionId===id&&!item.simulated&&item.status===200).at(-1),target=parent.downloadUrl||parent.officialUrl,file=sourceFileFor(id,target);if(file)fileRight(file,'retrieve');
      const observation=await probe(target,{etag:previous?.etag||file?.http?.headers?.etag,lastModified:previous?.lastModified||file?.http?.headers?.['last-modified'],budget:options.budget||createVerificationBudget()});
      const result={id:randomUUID(),resourceVersionId:id,...interpretResourceObservation({sha256:previous?.sha256||file?.sha256},observation)};state.verifications.push(result);
      if(result.requiresReview){const notification={id:randomUUID(),resourceVersionId:id,type:'source_change_review',message:'Source bytes changed. Review edition, rights, mappings and templates before migration.',createdAt:now()};state.notifications.push(notification);state.reviewFlags.push({resourceVersionId:id,kind:'source_change',mappingIds:state.catalog.mappings.filter(item=>item.resourceVersionId===id).map(item=>item.id),templateIds:state.templates.filter(item=>item.resourceVersionId===id).map(item=>item.id),createdAt:now()});}
      save();return{verification:clone(result)};
    },
    async proposeVersion(id,input={}){
      noForeignContext(input);const previous=version(id);const edition=boundedText(input.edition,'New publication edition',200);if(edition===previous.edition)fail('A new bibliographic edition requires an explicit different edition label.');
      const resource=state.catalog.resources.find(item=>item.id===previous.resourceId),newer={id:randomUUID(),resourceId:previous.resourceId,edition,status:'uncertain',title:input.title?boundedText(input.title,'Version title',500):previous.title||resource.title,authors:clone(previous.authors||resource.authors||[]),publisher:previous.publisher||resource.publisher||'',language:previous.language,topics:clone(previous.topics),sectors:clone(previous.sectors),geographies:clone(previous.geographies),lifecycleStages:clone(previous.lifecycleStages),officialUrl:input.officialUrl?publicReference(input.officialUrl):previous.officialUrl,publicationDate:input.publicationDate||'',downloadUrl:input.downloadUrl?publicReference(input.downloadUrl):'',identifiers:[],frameworks:[],summary:'',acquisitionStatus:'external_reference',curation:{status:'draft',audience:'internal'},rights:{category:'unknown',actions:Object.fromEntries(['retrieve','store','index','ai','derive','download','redistribute','excerpt'].map(action=>[action,'unknown']))}};
      state.catalog=normalizeCatalog({...state.catalog,versions:[...state.catalog.versions,newer]});const proposal={id:randomUUID(),previousVersionId:id,proposedVersionId:newer.id,status:'pending_applicability_review',createdAt:now(),statement:boundedText(input.statement,'Edition review statement',4000)};state.versionProposals.push(proposal);state.reviewFlags.push({resourceVersionId:id,kind:'new_edition',proposedVersionId:newer.id,createdAt:now()});state.notifications.push({id:randomUUID(),resourceVersionId:id,type:'new_edition_review',message:'A new edition is registered. Historical assessments and templates retain their selected edition.',createdAt:now()});save();return{version:visible(newer.id,'practitioner'),proposal:clone(proposal)};
    },
    async scheduleSettings(input){
      if(input!==undefined){noForeignContext(input);if(Object.keys(input).some(key=>!['enabled','cadence','resourceVersionIds','sourcePolicy'].includes(key)))fail('Schedule timestamps and execution bounds are controlled by the local service.');if(typeof input.enabled!=='boolean'||input.cadence&&input.cadence!=='monthly'||!Array.isArray(input.resourceVersionIds)||input.resourceVersionIds.length>20||new Set(input.resourceVersionIds).size!==input.resourceVersionIds.length)fail('Choose a monthly schedule with at most 20 distinct resource versions.');input.resourceVersionIds.forEach(version);state.schedule={...state.schedule,enabled:input.enabled,enabledAt:input.enabled&&(!state.schedule.enabled||!state.schedule.enabledAt)?now():state.schedule.enabledAt,cadence:'monthly',resourceVersionIds:[...input.resourceVersionIds],expectedRequestsPerRun:input.enabled?input.resourceVersionIds.length*2:0,idleRequests:0,...(input.sourcePolicy?{sourcePolicy:policyFor(input.sourcePolicy)}:{})};save();}else if(state.schedule.enabled&&!state.schedule.enabledAt){state.schedule.enabledAt=now();save();}return{schedule:clone(state.schedule),limits:resourceVerificationLimits,notice:'This catalog service starts no timer or hosted worker. The local server may run an explicitly enabled monthly controller; disabled idle request volume is zero.'};
    },
    async runSchedule({signal,force=false}={}){
      if(!state.schedule.enabled)return{enabled:false,requests:0,results:[],idleRequests:0};if(!force&&state.schedule.lastRunAt&&Date.parse(now())-Date.parse(state.schedule.lastRunAt)<28*24*60*60*1000)return{enabled:true,due:false,requests:0,results:[],idleRequests:0};const budget=createVerificationBudget({signal}),results=[],startedAt=now();
      for(const id of state.schedule.resourceVersionIds.slice(0,20)){if(budget.requests>=100||budget.bytes>=resourceVerificationLimits.totalBytes||Date.now()-budget.startedAt>=300000||signal?.aborted)break;try{results.push({resourceVersionId:id,...await api.verify(id,{budget,sourcePolicy:state.sourcePolicies[id]||state.schedule.sourcePolicy})});}catch(error){results.push({resourceVersionId:id,status:'deferred',reason:error.message});if(budget.stopped||signal?.aborted)break;}}
      const run={id:randomUUID(),startedAt,completedAt:now(),requests:budget.requests,bytes:budget.bytes,results,stopped:budget.stopped||signal?.aborted||results.length<state.schedule.resourceVersionIds.length};state.runs.push(run);state.schedule.lastRunAt=run.completedAt;save();return clone(run);
    },
    async file(id,{audience='practitioner'}={}){const file=fileRecord(id),parent=version(file.resourceVersionId);visible(parent.id,audience);fileRight(file,'download',audience);if(['client','public'].includes(audience))fileRight(file,'redistribute',audience);return{file:safeFile(file),bytes:readObject(file)};},
    async backup(){
      const originals=[],seen=new Set();let bytes=0;for(const file of state.catalog.files){if(file.storage?.kind!=='local_sha256')continue;fileRight(file,'store');if(seen.has(file.sha256))continue;const body=readObject(file);bytes+=body.length;if(bytes>32*1024*1024)fail('A resource custody backup is limited to 32 MiB of original bodies; export a smaller catalog.',413);seen.add(file.sha256);originals.push({sha256:file.sha256,size:file.size,contentBase64:body.toString('base64')});}
      for(const proposal of state.versionProposals){const file=proposal.observedFile;if(!file?.storage)continue;right(version(proposal.previousVersionId),'store');const sourceFile=sourceFileFor(proposal.previousVersionId,file.source?.originalUrl);if(sourceFile)fileRight(sourceFile,'store');if(seen.has(file.sha256))continue;const path=join(objects,file.sha256);regular(path);const body=readFileSync(path);if(hash(body)!==file.sha256||body.length!==file.size)fail('A retained candidate original failed backup verification.',409);bytes+=body.length;if(bytes>32*1024*1024)fail('The resource custody backup exceeds its original byte limit.',413);seen.add(file.sha256);originals.push({sha256:file.sha256,size:file.size,contentBase64:body.toString('base64')});}
      const payload=clone(state);return{format:'esia-resource-library-backup',schemaVersion:1,createdAt:now(),state:payload,originals,manifestSha256:hash(Buffer.from(stable(payload))),notice:'Private custody backup containing catalog review history and permitted retained originals. Store securely; this is not a client/public export.'};
    },
    async restore(input,{pristineCatalog}={}){
      if(!input||input.format!=='esia-resource-library-backup'||input.schemaVersion!==1||!input.state||!Array.isArray(input.originals)||input.originals.length>1000||Buffer.byteLength(JSON.stringify(input))>64*1024*1024||hash(Buffer.from(stable(input.state)))!==input.manifestSha256)fail('Use a bounded exact resource custody backup and manifest digest.');
      const incoming=normalizeCatalog(input.state.catalog);normalizeCatalog({...incoming,backupReviewState:input.state});const objectsByHash=new Map();let total=0;for(const item of input.originals){if(!sha.test(item.sha256||'')||!Number.isSafeInteger(item.size)||item.size<1)fail('Backup originals require exact canonical byte identities.');const bytes=originalBase64(item.contentBase64,32*1024*1024);if(bytes.length!==item.size||hash(bytes)!==item.sha256||objectsByHash.has(item.sha256))fail('A backup original failed its exact size or SHA-256 check.',409);total+=bytes.length;if(total>32*1024*1024)fail('Backup originals exceed the aggregate limit.',413);objectsByHash.set(item.sha256,bytes);}
      for(const file of incoming.files.filter(item=>item.storage?.kind==='local_sha256')){const parent=incoming.versions.find(item=>item.id===file.resourceVersionId);fileRight(file,'store','practitioner',parent);const bytes=objectsByHash.get(file.sha256);if(!bytes||bytes.length!==file.size)fail('Every retained backup file must include its permitted exact original.',409);}
      for(const template of input.state.templates||[]){const instrument=incoming.instruments.find(item=>item.id===template.instrumentId);if(!instrument||instrument.resourceVersionId!==template.resourceVersionId||stable(instrument.source)!==stable(template.source))fail('A backup template differs from its exact source instrument.',409);validateInstrument({...instrument,...acceptedScope(instrument),fields:template.fields,approval:template.approval},incoming);derivativeRightsNotice(template.rightsNotice||{});}
      const pristine=pristineCatalog!==undefined&&stable(state.catalog)===stable(normalizeCatalog(pristineCatalog))&&!state.schedule.enabled&&state.catalog.events.length===0&&['analyses','templates','verifications','versionProposals','notifications','reviewFlags','runs'].every(name=>state[name].length===0)&&Object.keys(state.sourcePolicies).length===0&&!state.catalog.files.some(file=>file.storage?.kind==='local_sha256')&&readdirSync(objects).length===0;
      // An internal, exact public-seed comparison permits hydration after the UI
      // opened a fresh workspace. Real catalog work and retained bytes retain
      // the ordinary conflict checks, and state is not changed until preflight.
      const next=pristine?emptyCatalog():clone(state.catalog);for(const name of arrayNames){for(const item of incoming[name]){const previous=next[name].find(row=>row.id===item.id);if(previous&&stable(previous)!==stable(item))fail('Restore cannot overwrite an existing publication edition or historical record.',409);if(!previous)next[name].push(item);}}
      const restored=normalizeCatalog(next),nextState={...clone(state),catalog:restored};
      for(const name of ['analyses','templates','verifications','versionProposals','notifications','reviewFlags','runs']){const rows=input.state[name]||[];if(!Array.isArray(rows)||rows.length>20000)fail('Backup review history exceeds its structural bound.');const existing=new Map(nextState[name].map(item=>[item.id||stable(item),item]));for(const row of rows){const key=row.id||stable(row);if(existing.has(key)&&stable(existing.get(key))!==stable(row))fail('Restore cannot overwrite existing review history.',409);if(!existing.has(key))nextState[name].push(clone(row));}}
      for(const [id,policy]of Object.entries(input.state.sourcePolicies||{})){if(!restored.versions.some(row=>row.id===id))fail('Restored source policy has no exact resource version.');if(!nextState.sourcePolicies[id])nextState.sourcePolicies[id]=policyFor(policy);}
      const referenced=new Set(incoming.files.filter(item=>item.storage?.kind==='local_sha256').map(item=>item.sha256));
      for(const proposal of input.state.versionProposals||[]){const file=proposal.observedFile;if(!file?.storage)continue;const parent=restored.versions.find(row=>row.id===proposal.previousVersionId);if(!parent||!sha.test(file.sha256||'')||!objectsByHash.has(file.sha256)||file.size!==objectsByHash.get(file.sha256).length)fail('A candidate original must retain its exact permitted parent and bytes.',409);right(parent,'store');referenced.add(file.sha256);}
      for(const digest of objectsByHash.keys())if(!referenced.has(digest))fail('A backup cannot introduce an unreferenced original object.');
      // Every metadata, history, source-right and body check finishes before the
      // first object write; failed restore never partially applies a catalog.
      for(const [digest,bytes]of objectsByHash)storeBytes(bytes,digest);state=nextState;
      // Restoring custody never starts or enables a schedule.
      save();return{restored:true,resources:state.catalog.resources.length,versions:state.catalog.versions.length,originals:objectsByHash.size,scheduleEnabled:state.schedule.enabled};
    },
    async exportCatalog(){return clone(state.catalog);},
    async notifications(){return clone(state.notifications);},
    async aiKnowledge({versionIds,query='',audience='practitioner',limit=12,passagePins}={}){
      // Metadata publication approval is distinct from permission to send exact
      // original text to AI. Client text still requires its own curated flow.
      if(audience!=='practitioner')fail('Institutional AI context is available only in the practitioner workspace.',403);
      if(!Array.isArray(versionIds)||versionIds.length<1||versionIds.length>20||new Set(versionIds).size!==versionIds.length||versionIds.some(id=>typeof id!=='string')||!Number.isSafeInteger(limit)||limit<1||limit>200)fail('Select one to twenty distinct resource editions and one to 200 source passages.');
      if(typeof query!=='string'||query.length>4000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(query))fail('Use a source question of up to 4,000 characters.');
      if(passagePins!==undefined&&(!Array.isArray(passagePins)||!passagePins.length||passagePins.length>200||new Set(passagePins.map(pin=>pin?.id)).size!==passagePins.length||passagePins.some(pin=>!pin||typeof pin.id!=='string'||!pin.id||pin.id.length>200)))fail('Reauthorize a bounded set of distinct exact institutional passage IDs.');
      const approved=id=>{
        const parent=version(id);visible(id,audience);
        if(parent.curation?.status!=='approved'||!['internal','public'].includes(parent.curation.audience)||!parent.curation.reviewedBy||!parent.curation.reviewedAt||Date.parse(parent.curation.reviewedAt)>Date.parse(now()))fail('An approved editorial review is required before institutional source text can enter AI context.',403);
        for(const action of ['ai','index','excerpt'])right(parent,action,audience);
        return parent;
      };
      const selections=versionIds.map(id=>{
        const parent=approved(id),files=state.catalog.files.filter(file=>file.resourceVersionId===id&&file.storage?.kind==='local_sha256');
        if(!files.length)fail('Institutional AI context requires an exact permitted original already retained locally.',404);
        for(const file of files){for(const action of ['ai','index','excerpt'])fileRight(file,action,audience,parent);if(file.size>resourceAnalysisLimits.bytes)fail('Select institutional originals no larger than 16 MiB for local extraction.',413);}
        return{parent:clone(parent),files:files.map(clone)};
      });
      const files=selections.flatMap(selection=>selection.files);
      if(files.length>resourceAnalysisLimits.files||files.reduce((total,file)=>total+file.size,0)>resourceAnalysisLimits.totalBytes)fail('Select at most ten institutional originals and 64 MiB per explicit AI context batch.',413);
      // Re-extract the verified retained original; editable cached analysis text
      // cannot become an asserted original-source quotation. This path never
      // registers instruments, changes the catalog, acquires URLs or calls AI.
      for(const file of files)readObject(file);
      const analyses=[];
      for(const selection of selections)analyses.push(await analyzeResourceSources({version:selection.parent,files:selection.files,readFile:async id=>readObject(fileRecord(id)),ai:false,derive:false}));
      const stopWords=new Set('what which where when why how should shall must would could does do the a an and or of to for in on is are be include contain describe explain please'.split(' '));
      const terms=[...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)||[])].filter(term=>!stopWords.has(term));
      const candidates=analyses.flatMap(analysis=>analysis.passages).map((passage,order)=>({passage,order,score:terms.reduce((total,term)=>total+passage.quote.toLowerCase().split(term).length-1,0)}));
      const selected=(passagePins?candidates.filter(item=>passagePins.some(pin=>pin.id===item.passage.id)):(terms.length?candidates.filter(item=>item.score>0):candidates)).sort((a,b)=>b.score-a.score||a.order-b.order).slice(0,passagePins?passagePins.length:limit).map(item=>item.passage);
      // Rights and curation may change while a bounded Office/PDF extractor is
      // awaiting local work. Check current state again before returning text.
      for(const selection of selections){const parent=approved(selection.parent.id);for(const original of selection.files){const file=fileRecord(original.id);if(file.resourceVersionId!==parent.id||file.sha256!==original.sha256||file.size!==original.size)fail('An institutional original changed during context preparation.',409);for(const action of ['ai','index','excerpt'])fileRight(file,action,audience,parent);readObject(file);}}
      const resources=files.flatMap(original=>{
        const passages=selected.filter(passage=>passage.fileId===original.id);
        const file=fileRecord(original.id),parent=approved(file.resourceVersionId),publication=state.catalog.resources.find(item=>item.id===parent.resourceId),frameworks=parent.frameworks||[];
        const collectionIds=state.catalog.collections.filter(collection=>collection.resourceVersionIds.includes(parent.id)&&collection.curation?.status==='approved'&&['internal','public'].includes(collection.curation.audience)).map(collection=>collection.id);
        const sourceRights=[parent.rights,...(file.rights?[file.rights]:[])],unique=values=>[...new Set(values.filter(Boolean))],rightsNotice={};
        for(const key of ['attribution','adaptationNotice','license']){const values=unique(sourceRights.map(rights=>rights[key]));if(values.length)rightsNotice[key]=values.join(key==='license'?'; ':'\n');}
        const licenseUrls=unique(sourceRights.flatMap(rights=>[rights.licenseUrl,rights.licenseUri])),conditions=unique(sourceRights.flatMap(rights=>Array.isArray(rights.conditions)?rights.conditions:typeof rights.conditions==='string'?[rights.conditions]:[]));
        if(licenseUrls.length){rightsNotice.licenseUrl=licenseUrls.at(-1);rightsNotice.licenseUrls=licenseUrls;}if(conditions.length)rightsNotice.conditions=conditions;
        return[{id:file.id,versionId:file.id,fileId:file.id,resourceVersionId:parent.id,resourceId:parent.resourceId,sha256:file.sha256,title:parent.title||publication.title,publicationEdition:parent.edition,edition:parent.edition,status:parent.status,officialUrl:parent.officialUrl,sourceKind:'institutional_resource',
          rights:{actions:{ai:'permitted',index:'permitted',excerpt:'permitted'},evidenceUrl:file.rights?.evidenceUrl||parent.rights.evidenceUrl,...clone(rightsNotice)},rightsNotice,curation:{status:'approved',audience:parent.curation.audience},collectionIds,topics:clone(parent.topics||[]),frameworks:frameworks.map(item=>({frameworkId:item.frameworkId,edition:item.edition,standardIds:clone(item.standardIds||[])})),...(frameworks.length===1?{frameworkId:frameworks[0].frameworkId,edition:frameworks[0].edition,standardIds:clone(frameworks[0].standardIds||[])}:{}),
          sensitivity:parent.curation.audience==='public'?'public':'internal',aiAllowed:true,passages:passages.map(passage=>({id:passage.id,quote:passage.quote,locator:passage.locator,sha256:file.sha256,sourceSha256:file.sha256,versionId:file.id,documentVersionId:file.id,resourceVersionId:parent.id,fileId:file.id,sourceKind:'institutional_resource',page:passage.page,extraction:clone(passage.extraction),tags:clone(passage.tags||[])}))}];
      });
      return{schemaVersion:1,revision:state.revision,method:'deterministic_exact_retained_resource_context',aiUsed:false,resources,warnings:analyses.flatMap(analysis=>analysis.warnings||[])};
    },
    async authorizeAiPassages({passages}={}){
      // This check grants no access from caller-supplied metadata. Every pin is
      // compared with a fresh extraction of currently permitted local bytes.
      if(!Array.isArray(passages)||!passages.length||passages.length>200||new Set(passages.map(passage=>passage?.id)).size!==passages.length)return false;
      for(const passage of passages){
        if(!passage||passage.sourceKind!=='institutional_resource'||typeof passage.id!=='string'||!passage.id||passage.id.length>200||typeof passage.resourceVersionId!=='string'||typeof passage.fileId!=='string'||passage.versionId!==passage.fileId||passage.documentVersionId!==undefined&&passage.documentVersionId!==passage.fileId||typeof passage.quote!=='string'||!passage.quote||passage.quote.length>2000||typeof passage.locator!=='string'||!passage.locator||passage.locator.length>4000)return false;
        const digest=passage.sourceSha256||passage.sha256;
        if(!sha.test(digest||'')||passage.sha256!==undefined&&passage.sha256!==digest||passage.contextSha256!==undefined&&passage.contextSha256!==hash(passage.quote))return false;
        if(passage.masked===true&&(!sha.test(passage.originalQuoteSha256||'')||passage.citationEligible!==false||passage.contextSha256!==hash(passage.quote)))return false;
      }
      let context;
      try{context=await api.aiKnowledge({versionIds:[...new Set(passages.map(passage=>passage.resourceVersionId))],passagePins:passages.map(passage=>({id:passage.id})),limit:passages.length});}catch{return false;}
      const originals=context.resources.flatMap(resource=>resource.passages);
      return passages.every(passage=>{
        const original=originals.find(item=>item.id===passage.id),digest=passage.sourceSha256||passage.sha256;
        return original&&original.fileId===passage.fileId&&original.resourceVersionId===passage.resourceVersionId&&original.versionId===passage.versionId&&original.sourceSha256===digest&&original.locator===passage.locator&&(passage.masked===true?hash(original.quote)===passage.originalQuoteSha256:original.quote===passage.quote)&&(!passage.originalQuoteSha256||hash(original.quote)===passage.originalQuoteSha256);
      });
    },
    async answer({query,versionIds,audience='practitioner',limit=8}={}){
      if(!Array.isArray(versionIds)||versionIds.length<1||versionIds.length>20||new Set(versionIds).size!==versionIds.length||!Number.isSafeInteger(limit)||limit<1||limit>20)fail('Ask a bounded question against one to twenty selected resource versions.');for(const id of versionIds){visible(id,audience);right(version(id),'index',audience);right(version(id),'excerpt',audience);}
      const passages=sourceMatches({query,versionIds,audience,limit}).map(passage=>{const parent=version(passage.resourceVersionId),reference=bibliographyReference(state.catalog,parent.id);return{quote:passage.quote,locator:passage.locator,page:passage.page,fileId:passage.fileId,sourceSha256:passage.sourceSha256,resourceVersionId:parent.id,title:reference.title,edition:parent.edition,officialUrl:parent.officialUrl,authorityCategory:parent.authorityCategory||'published_source',citation:reference};});return{method:'deterministic_source_passage_retrieval',aiUsed:false,query,passages,warnings:['Source excerpts preserve publication and location. They do not establish applicability, binding authority, complete coverage or independently derived recommendations.',...(!passages.length?['No permitted matching passages were found. Review the exact source or narrow the question.']:[])]};
    },
    close(){}
  };
  const writes=new Set(['importCatalog','reviewVersion','ingestRetained','ingestUpload','acquire','analyze','reviewInstrument','createTemplate','verify','proposeVersion','scheduleSettings','runSchedule','restore']);let pending=Promise.resolve();
  return Object.freeze(Object.fromEntries(Object.entries(api).map(([name,method])=>[name,writes.has(name)?(...args)=>{const operation=pending.then(async()=>{const previous=clone(state);try{return await method(...args);}catch(error){state=previous;throw error;}});pending=operation.catch(()=>{});return operation;}:method])));
}
