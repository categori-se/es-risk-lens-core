import {prepareEsAiClassificationHandoff} from './es-ai-classification-handoff.mjs';
import {createEsAiCredentialVault} from './es-ai-credential-vault.mjs';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createEsAiGateway} from './es-ai-gateway.mjs';
import {createEsAiKnowledge,resolveEsAiReviewScope} from './es-ai-knowledge.mjs';
import {isProtectedMonitoringSource,monitoringProtectionClosure} from '../src/lib/monitoring-protection.js';
import {createEsAiService} from './es-ai-service.mjs';
import {createEsAiAgentSettings,createEsAiRouteSettings} from './es-ai-agent-settings.mjs';
import {indexEngagementSources} from './engagement-assistance.mjs';
import {createGatewayClientTemplateAssistant,configuredLocalEvaluationModels} from './client-template-ai-gateway.mjs';
import {createCorpusLocalEvaluationHistory} from './corpus-local-evaluation.mjs';
import {CORPUS_MODEL_TASKS} from './corpus-model-service.mjs';

const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const hash=value=>createHash('sha256').update(value).digest('hex');
const keys=(value,allowed)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail('Use the selected task controls without scope, policy or credential overrides.');};
const member=(engagement,actor,roles)=>roles.some(role=>engagement.roles[role]?.includes(actor));

/** Local-owner composition. Hosted callers must supply verified server authority to the same service. */
export function createEsAiWorkspaceApi({directory,workspace,personalSpaces,routes,adapters,resolveCredential,sourcePermissions,gateway,service,getLibrary,simulation=false,templateRouteId}={}) {
  mkdirSync(directory,{recursive:true,mode:0o700});
  const agentSettings=createEsAiAgentSettings({directory}),modelSettings=createEsAiRouteSettings({directory,initialRoutes:routes});
  let configuration=modelSettings.configuration(),configuredRoutes=configuration.routes||[],permissions=sourcePermissions||configuration.sourcePermissions||{},modelRevision=modelSettings.describe().revision;
  const vault=resolveCredential?undefined:createEsAiCredentialVault({directory:join(directory,'credential-vault')});
  const resolver=resolveCredential||(vault?.describe().available?async input=>{const route=configuredRoutes.find(route=>route.id===input.route.id&&route.revision===input.route.revision);if(!route)fail('The credential route changed.',409);return vault.resolve({...input,route});}:undefined);
  gateway ||= createEsAiGateway({directory:join(directory,'gateway'),routes:configuredRoutes,adapters,resolveCredential:resolver});
  function syncConfiguration(){
    const current=modelSettings.describe();
    if(current.revision!==modelRevision){
      if(typeof gateway.setRoutes!=='function')fail('This injected gateway cannot reload model configuration.',409);
      gateway.setRoutes(current.routes);modelRevision=current.revision;
    }
    configuration=modelSettings.configuration();configuredRoutes=configuration.routes||[];permissions=sourcePermissions||configuration.sourcePermissions||{};
    return current;
  }
  const knowledge=createEsAiKnowledge({authorize:async()=>true});
  service ||= createEsAiService({directory:join(directory,'runs'),gateway,knowledge});
  const indexes=new Map();
  const localEvaluations=createCorpusLocalEvaluationHistory({directory:join(directory,'local-evaluations')});

  async function handle({operation='',accountId,projectId,engagementId,actorId,identityId,body={}}) {
    syncConfiguration();
    const personal=identityId!==undefined;
    if(personal&&(accountId!==undefined||projectId!==undefined||engagementId!==undefined||actorId!==undefined))fail('Select the practitioner project identity without account, project, engagement or actor overrides.');
    if(personal&&(!personalSpaces||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(identityId)))fail('Choose an existing local practitioner project identity.',404);
    const privateRecord=personal?personalSpaces.get(identityId):undefined;
    if(personal&&(privateRecord.identityId!==identityId||privateRecord.originOwnership!=='practitioner_project'))fail('The practitioner source context differs from the selected identity.',409);
    const store=personal?personalSpaces.getStore(identityId):workspace.forAccount(accountId),project=personal?privateRecord.project:store.getProject(projectId),engagements=personal?undefined:store.engagements(),engagement=engagementId?engagements.get(engagementId):undefined;
    const readVersion=id=>personal?personalSpaces.readVersion(identityId,id):store.readVersion(project.id,id);
    const currentProject=()=>{
      if(!personal)return store.getProject(project.id);
      const current=personalSpaces.get(identityId);
      if(current.identityId!==identityId||current.originOwnership!=='practitioner_project'||current.project.id!==project.id||current.profile.revision!==privateRecord.profile.revision)fail('The practitioner project context changed. Reopen its current records.',409);
      return current.project;
    };
    if(engagement&&engagement.projectId!==project.id)fail('Choose an engagement belonging to this source project.',404);
    const actor=actorId||(engagement?engagement.roles.preparer[0]:'local-owner');
    if(engagement&&!member(engagement,actor,['preparer','reviewer','approver']))fail('Choose an assigned local engagement team member.',403);
    const scope={accountId:personal?`practitioner-project:${identityId}`:store.account.custodyId,projectId:project.id,...(engagement?{engagementId:engagement.id}:{}),actorId:actor};
    const custody=personal?{kind:'practitioner_project',identityId,projectRevision:project.revision,profileRevision:privateRecord.profile.revision}:undefined;
    const requestModelRevision=modelRevision;
    const sourcePolicyDigest=()=>hash(JSON.stringify({permissions,library:configuration.librarySourcePermissions||{}}));
    const requestSourcePolicy=sourcePolicyDigest();
    if(operation==='settings'||operation==='settings-reset'){
      if(engagement&&!member(engagement,actor,['preparer','reviewer']))fail('An assigned preparer or reviewer must configure this assistant.',403);
      keys(body,operation==='settings'?['expectedRevision','agent','defaultAssistantProfileId']:['expectedRevision','id']);
      return operation==='settings'?agentSettings.save(scope,body):agentSettings.reset(scope,body);
    }
    if(operation==='models'){
      if(engagement&&!member(engagement,actor,['preparer','reviewer']))fail('An assigned preparer or reviewer must configure a model route.',403);
      keys(body,['expectedRevision','route']);
      if(typeof gateway.setRoutes!=='function')fail('This injected gateway cannot reload model configuration.',409);
      const result=modelSettings.save(body);syncConfiguration();return result;
    }
    const sourceMap=new Map(project.resources.flatMap(resource=>resource.versions.map(version=>[version.id,version])));
    const protectedSources=engagement&&monitoringProtectionClosure(engagement);
    const authorize=async({stage,route,passages=[]}={})=>{
      syncConfiguration();
      if(modelRevision!==requestModelRevision||sourcePolicyDigest()!==requestSourcePolicy)return false;
      let current;try{current=currentProject();}catch{return false;}
      if(current.revision!==project.revision)return false;
      if(engagement){const currentEngagement=engagements.get(engagement.id);if(currentEngagement.revision!==engagement.revision||!member(currentEngagement,actor,['preparer','reviewer','approver']))return false;}
      const registeredRoute=route&&configuredRoutes.find(item=>item.id===route.id);
      if(route&&(!registeredRoute||registeredRoute.enabled!==true||registeredRoute.revision!==route.revision||registeredRoute.provider!==route.provider||registeredRoute.model!==route.model||registeredRoute.processingBoundary!==route.processingBoundary))return false;
      if(route?.processingBoundary==='remote'&&registeredRoute?.allowedScope?.projectId!==project.id&&!(registeredRoute?.allowedProjectIds||[]).includes(project.id))return false;
      if(passages.some(p=>Boolean(p.resourceVersionId)!==(p.sourceKind==='institutional_resource')))return false;
      const resourcePassages=passages.filter(p=>p.sourceKind==='institutional_resource');
      if(resourcePassages.length){
        if(!getLibrary||resourcePassages.some(p=>p.fileId!==p.versionId))return false;
        if(route?.processingBoundary==='remote'&&resourcePassages.some(p=>configuration.librarySourcePermissions?.[p.resourceVersionId]?.remoteAllowed!==true))return false;
        try{if(await (await getLibrary()).authorizeAiPassages({passages:resourcePassages})!==true)return false;}catch{return false;}
      }
      // Library/provider waits must not retain authority from before the await.
      syncConfiguration();if(modelRevision!==requestModelRevision||sourcePolicyDigest()!==requestSourcePolicy)return false;
      try{if(currentProject().revision!==project.revision)return false;}catch{return false;}
      if(engagement){const latest=engagements.get(engagement.id);if(latest.revision!==engagement.revision||!member(latest,actor,['preparer','reviewer','approver']))return false;}
      const checked=new Set();
      for(const passage of passages.filter(p=>!p.resourceVersionId)){
        const source=sourceMap.get(passage.versionId||passage.documentVersionId),policy=permissions[source?.id];
        if(!source||source.sha256!==(passage.sourceSha256||passage.sha256)||protectedSources&&isProtectedMonitoringSource(source,protectedSources)||policy?.aiAllowed!==true||policy.allowedActorIds&&!policy.allowedActorIds.includes(actor))return false;
        if(route?.processingBoundary==='remote'&&policy.remoteAllowed!==true)return false;
        if(personal&&!checked.has(source.id)){try{if(hash(readVersion(source.id).bytes)!==source.sha256)return false;}catch{return false;}checked.add(source.id);}
      }
      return true;
    };
    const base={scope,project:{...project,accountId:scope.accountId},engagement,requirements:engagement?.requirements||[],authorize,sensitivity:'internal'};
    const authorizeLocalEvaluation=async request=>{
      if(!await authorize(request))return false;
      for(const versionId of new Set((request.passages||[]).map(passage=>passage.versionId))){
        const source=sourceMap.get(versionId);try{if(!source||hash(readVersion(versionId).bytes)!==source.sha256)return false;}catch{return false;}
      }
      return true;
    };
    const localEvaluationRoutes=()=>configuredRoutes.filter(route=>route.provider==='local'&&route.processingBoundary==='local'&&route.enabled===true&&route.capabilities?.includes('classification')).map(route=>({id:route.id,model:route.model,revision:route.revision,approvalState:route.approvalState,processingBoundary:'local',purpose:'evaluation_only'}));
    if(['open-local-evaluation','export-local-evaluation','import-local-evaluation'].includes(operation)){
      if(engagement&&!member(engagement,actor,['preparer','reviewer']))fail('An assigned preparer or reviewer must inspect local evaluation records.',403);
      keys(body,operation==='import-local-evaluation'?['bundle']:['evaluationId']);
      if(operation==='open-local-evaluation')return localEvaluations.open({scope,id:body.evaluationId,authorize:authorizeLocalEvaluation});
      if(operation==='export-local-evaluation')return localEvaluations.exportRecord({scope,id:body.evaluationId,authorize:authorizeLocalEvaluation});
      return localEvaluations.restore({scope,bundle:body.bundle,authorize:authorizeLocalEvaluation,verifyPassages:async({passages})=>{
        if(!Array.isArray(passages)||!passages.length||passages.length>2)return false;
        const versionIds=[...new Set(passages.map(passage=>passage.versionId))];if(versionIds.some(id=>!sourceMap.has(id)))return false;
        const index=await indexEngagementSources({project,versionIds,readVersion});
        return passages.every(passage=>index.passages.some(current=>current.id===passage.id&&current.versionId===passage.versionId&&current.sha256===(passage.sourceSha256||passage.sha256)&&current.quote===passage.quote&&current.locator===passage.locator));
      }});
    }
    if(operation==='evaluate-local-model'){
      if(engagement&&!member(engagement,actor,['preparer','reviewer']))fail('An assigned preparer or reviewer must evaluate a local model.',403);
      keys(body,['routeId','question','versionIds']);
      const route=configuredRoutes.find(item=>item.id===body.routeId);
      if(!route||!localEvaluationRoutes().some(item=>item.id===route.id))fail('Select an enabled on-computer text model for evaluation. Production approval is not created.',403);
      if(typeof body.question!=='string'||!body.question.trim()||body.question.length>1600||!Array.isArray(body.versionIds)||!body.versionIds.length||body.versionIds.length>5||new Set(body.versionIds).size!==body.versionIds.length||body.versionIds.some(id=>!sourceMap.has(id)))fail('Select one to five exact project sources and a question of up to 1,600 characters.');
      const versionIds=protectedSources?body.versionIds.filter(id=>!isProtectedMonitoringSource(sourceMap.get(id),protectedSources)):body.versionIds;
      if(versionIds.length!==body.versionIds.length)fail('A selected source is protected from this evaluation.',403);
      const index=await indexEngagementSources({project,versionIds,readVersion}),permittedIndex={...index,passages:index.passages.map(passage=>({...passage,...(permissions[passage.versionId]||{aiAllowed:false,sensitivity:'restricted',pii:'withhold'})}))};
      const selected=await knowledge.search({...base,requirements:[],skill:CORPUS_MODEL_TASKS.metadata_extraction,index:permittedIndex,question:body.question,filters:{retrieval:'lexical'}}),eligible=selected.passages.filter(passage=>passage.citationEligible===true&&!passage.masked);
      const passages=[];let characters=0;
      for(const passage of eligible){if(passages.length>=2||characters+passage.quote.length>3200)continue;passages.push(passage);characters+=passage.quote.length;}
      if(!passages.length)fail('No permitted, readable exact original excerpts match this local evaluation.',403);
      const current=async request=>authorizeLocalEvaluation({...request,route});
      if(!await current({stage:'local-evaluation-selection',passages}))fail('The current project, route or source permissions changed.',403);
      return localEvaluations.run({route,scope,passages,question:body.question,authorize:current,adapters,coverage:{documents:index.documents.map(document=>({versionId:document.versionId,sha256:document.sha256,coverage:document.coverage||null})),retrieval:selected.context.retrieval,selectedPassages:passages.length,omittedRetrievedPassages:eligible.length-passages.length,wholeProjectAssessed:false}});
    }
    async function visibleRuns(){const result=[];for(const run of await service.runs(scope))if(await authorize({stage:'history-read',passages:run.passages||[]}))result.push(run);return result;}
    if(!operation){keys(body,[]);const description=await service.describe(scope),runs=await visibleRuns(),visibleIds=new Set(runs.map(run=>run.id||run.runId)),libraryVersions=getLibrary?(await (await getLibrary()).catalog({audience:'practitioner'})).versions.map(version=>({id:version.resourceVersionId||version.id,title:version.title,edition:version.edition})):[],conversations=(await service.conversations(scope)).map(conversation=>({...conversation,title:'Project AI conversation',runIds:conversation.runIds.filter(id=>visibleIds.has(id))})).filter(conversation=>conversation.runIds.length);if(!await authorize())fail('The source context changed while opening its assistant.',409);return {...description,...(custody?{custody}:{}),agentSettings:agentSettings.describe(scope),modelSettings:modelSettings.describe(),promptPolicy:{maxInstructionsCharacters:8000,layers:['platform_policy','fixed_skill_methodology','saved_agent_instructions','task_question'],fixedMethodologyEditable:false},simulation:simulation===true,routes:description.routes||description.gateway?.routes||gateway.describe()?.routes||[],localEvaluation:{routes:localEvaluationRoutes(),runs:await localEvaluations.list({scope,authorize:authorizeLocalEvaluation})},libraryVersions,runs,conversations};}
    if(operation==='open'){keys(body,['runId']);const run=(await visibleRuns()).find(item=>(item.runId||item.id)===body.runId);if(!run)fail('This AI run is outside the selected project and engagement.',404);return run;}
    if(operation==='purge'){keys(body,['conversationContent']);if(engagement&&!member(engagement,actor,['preparer','reviewer','approver']))fail('An assigned project practitioner must clear AI content.',403);return service.purge(scope,{conversationContent:true});}
    if(operation==='retention'){keys(body,['contentRetentionDays']);if(engagement&&!member(engagement,actor,['preparer','reviewer','approver']))fail('An assigned practitioner must set AI history retention.',403);return service.setRetention({scope,contentRetentionDays:body.contentRetentionDays,redactOnExport:true,authorize});}
    if(operation==='review'){
      keys(body,['runId','itemId','decision','comment','correction']);
      if(engagement&&!member(engagement,actor,['preparer','reviewer']))fail('An assigned preparer or reviewer must review AI proposals.',403);
      await service.review({scope,...body,actorId:actor,authorize});
      return (await service.runs(scope)).find(item=>(item.runId||item.id)===body.runId);
    }
    if(operation==='handoff'){
      keys(body,['runId','itemId','expectedRevision']);
      if(!engagement||!member(engagement,actor,['preparer','reviewer']))fail('Choose an engagement and an assigned preparer or reviewer to save a review draft.',403);
      if(body.expectedRevision!==engagement.revision)fail('The engagement changed. Reopen its current review context.',409);
      const run=(await service.runs(scope)).find(item=>(item.runId||item.id)===body.runId);
      const handoff=await service.handoff({scope,runId:body.runId,itemId:body.itemId,authorize}),item=handoff.item;
      if(!item||!await authorize({stage:'handoff',passages:run.passages||[]})||run.validation?.valid!==true)fail('Choose a validated proposal in this engagement.',409);
      const reviews=run.reviews||run.review||[],review=reviews.filter(entry=>entry.itemId===item.id).at(-1);
      if(!review||!['accepted','corrected'].includes(review.decision))fail('Inspect the evidence and record an acceptance or correction before saving this draft.',409);
      if(run.context?.reviewScope?.stage==='monitoring')fail('This monitoring review stays in AI history. Record any resulting judgment through its reporting period.',409);
      if(engagement.audit.some(entry=>entry.command==='finding-save'&&entry.statement?.includes(`AI run ${body.runId}`)))fail('This proposal has already been handed to the review workflow.',409);
      const text=item.text,provenance={kind:'ai',model:run.route?.model||'explicit provider',method:`E&S skill ${run.skillId||run.skill?.id}; version ${run.skill?.version||'1.0.0'}; AI run ${body.runId}; item ${item.id}; reviewed draft handoff by ${actor}`,promptHash:run.requestDigest||hash(JSON.stringify({runId:body.runId,skill:run.skill}))};
      if(['classification','document_classification'].includes(item.kind)){
        const change=await prepareEsAiClassificationHandoff({run,item,engagement,project,actorId:actor,readVersion:versionId=>store.readVersion(project.id,versionId),at:new Date().toISOString()});
        if(!await authorize({stage:'classification-handoff',passages:run.passages||[]}))fail('The source scope changed before classification handoff.',409);
        const updated=store.mutate(project.id,project.revision,{type:'document-classification',versionId:change.versionId,metadata:change.metadata},{classificationAuthority:{projectId:project.id,versionId:change.versionId,sourceSha256:change.sourceSha256,engagementId:engagement.id,classification:change.classification}});
        return {project:updated,engagement,message:'Document classification draft saved with its source evidence. Review its metadata in the engagement Evidence tab.'};
      }
      if(['finding','assessment'].includes(item.kind)){
        if(!engagement.requirements.some(requirement=>requirement.id===item.requirementId))fail('The proposal requirement is outside this engagement.',409);
        const current=engagement.findings.find(finding=>finding.requirementId===item.requirementId&&!finding.cycleId);
        if(run.context?.reviewScope&&run.context.reviewScope.engagementRevision!==engagement.revision)fail('The engagement changed after this review. Prepare a fresh draft for the current due-diligence scope.',409);
        if(current?.provenance?.method?.includes(`AI run ${body.runId}; item ${item.id}`))fail('This proposal already has a review draft. Continue reviewing that finding.',409);
        let working=engagement;const assertions={};
        const selected=[...new Set([...(item.supportingPassageIds||[]),...(item.contradictoryPassageIds||[])])];
        const passages=run.passages||run.knowledge?.passages||[];
        provenance.sources=selected.map(id=>{const p=passages.find(value=>value.id===id);return `${p?.sourceKind||'project_document'}:${p?.resourceVersionId||project.id}:${p?.versionId}:${p?.sourceSha256||p?.sha256}:${p?.locator}`.slice(0,1000);});
        for(const passageId of selected){const p=passages.find(value=>value.id===passageId);if(!p||p.masked)fail('Confirm exact original excerpts before saving this finding.',409);if(p.sourceKind==='institutional_resource')continue;const original=store.readVersion(project.id,p.versionId);if(hash(original.bytes)!==p.sha256)fail('A cited original changed before handoff.',409);}
        // Re-read every original and recheck its hash before draft persistence.
        for(const passageId of selected){
          const passage=passages.find(p=>p.id===passageId);if(!passage||passage.masked)fail('A proposed citation needs an exact original excerpt before it can be saved as source evidence.',409);
          if(passage.sourceKind==='institutional_resource')continue;
          const source=sourceMap.get(passage.versionId),bytes=store.readVersion(project.id,passage.versionId).bytes;
          if(!source||hash(bytes)!==passage.sha256)fail('The cited original differs from this proposal.',409);
          const previous=working.assertions.find(assertion=>assertion.versionId===passage.versionId&&assertion.quote===passage.quote&&assertion.locator===passage.locator);
          if(previous){assertions[passageId]=previous.id;continue;}
          working=engagements.mutate(engagement.id,working.revision,{type:'assertion-save',versionId:passage.versionId,locator:passage.locator,quote:passage.quote,note:`AI run ${body.runId}; inspect original before confirming.`,topics:[],requirementIds:[item.requirementId],classification:'ai_suggested',reviewStatus:'suggested',provenance},actor);
          assertions[passageId]=working.assertions.at(-1).id;
        }
        const coverage=['complete','partial','missing','not_determined'].includes(item.coverage)?item.coverage:'not_determined',adequacy=['adequate','deficient','insufficient_evidence','not_determined'].includes(item.adequacy)?item.adequacy:'insufficient_evidence';
        working=engagements.mutate(engagement.id,working.revision,{type:'finding-save',requirementId:item.requirementId,applicability:'uncertain',applicabilityRationale:'Confirm applicability against the engagement scope and exact framework edition.',coverage,adequacy,performance:'undetermined',supportingAssertionIds:(item.supportingPassageIds||[]).filter(id=>assertions[id]).map(id=>assertions[id]),contradictoryAssertionIds:(item.contradictoryPassageIds||[]).filter(id=>assertions[id]).map(id=>assertions[id]),rationale:text,deficiency:item.missingEvidence?'Further evidence is required.':item.fields?.deficiency||'',recommendation:item.fields?.recommendation||'Review the cited evidence and determine the appropriate professional conclusion.',uncertainty:item.uncertainty||'AI draft awaiting source confirmation and professional review.',riskSignificance:item.fields?.riskSignificance||'Requires reviewer judgment',provenance},actor);
        return {engagement:working,message:'Finding draft and its suggested source citations saved. Confirm each source and review the finding in the engagement workspace.'};
      }
      if(item.kind==='action'){
        if(engagement.actions.some(action=>action.provenance?.method?.includes(`AI run ${body.runId}; item ${item.id}`)))fail('This proposal already has an open action draft. Continue editing that action.',409);
        const fields=item.fields||{};
        const scopedPlan=run.skillId==='es.esap.plan-coverage'||run.skill?.id==='es.esap.plan-coverage';
        const retainedFindings=new Map((run.context?.findings||[]).map(row=>[row.id,row]));
        if(!Array.isArray(fields.findingIds)||!fields.findingIds.length||new Set(fields.findingIds).size!==fields.findingIds.length||fields.findingIds.some(id=>{
          const scoped=retainedFindings.get(id),current=engagement.findings.find(finding=>finding.id===id);
          return !scoped||!current||scopedPlan&&(current.cycleId||current.revision!==scoped.revision);
        }))fail('Choose the exact existing finding revisions addressed by this action draft.',409);
        const working=engagements.mutate(engagement.id,engagement.revision,{type:'action-save',findingIds:(fields.findingIds||[]).filter(id=>engagement.findings.some(finding=>finding.id===id)),description:text,owner:fields.owner||'Assign responsible owner',organization:fields.organization||engagement.client,priority:['low','medium','high','critical'].includes(fields.priority)?fields.priority:'medium',trigger:'ongoing',triggerDetail:fields.triggerDetail||'Schedule following professional review',deliverables:fields.deliverables||['Evidence of implementation and effectiveness'],verificationCriteria:fields.verificationCriteria||'An assigned reviewer inspects exact implementation and outcome evidence.',status:'open',provenance},actor);
        return {engagement:working,message:'Open action draft saved for assignment, scheduling and verification in the engagement workspace.'};
      }
      fail('This proposal can be reviewed in AI history. Findings and action proposals can also be saved as engagement drafts.');
    }
    if(!['estimate','run'].includes(operation))fail('Choose a supported project assistant operation.',404);
    keys(body,['question','skillId','routeId','executionProfile','assistantProfile','versionIds','filters','estimateDigest','resourceVersionIds','reviewCycleId','legalVersionId']);
    const savedSettings=agentSettings.describe(scope),assistantProfile=body.assistantProfile??savedSettings.defaultAssistantProfileId,agent=savedSettings.agents.find(item=>item.id===assistantProfile);
    if(!agent)fail('Choose a registered professional assistant.');
    const taskBody={routeId:agent.routeId,executionProfile:agent.executionProfile,skillId:agent.skillId,...body,assistantProfile};
    if(typeof body.question!=='string'||body.question.length>4000||!body.question.trim())fail('Enter a question or task instruction of up to 4,000 characters.');
    if(!Array.isArray(body.versionIds)||!body.versionIds.length||body.versionIds.length>100||new Set(body.versionIds).size!==body.versionIds.length||body.versionIds.some(id=>!sourceMap.has(id)))fail('Select distinct retained source versions in this project.');
    if(body.filters)keys(body.filters,['collection','period','component','topic','standard','edition','assessmentStatus','retrieval']);
    const reviewScope=resolveEsAiReviewScope({...taskBody,scope,engagement});
    const versionIds=protectedSources?body.versionIds.filter(id=>!isProtectedMonitoringSource(sourceMap.get(id),protectedSources)):body.versionIds;
    if(!versionIds.length||reviewScope?.legalVersionId&&!versionIds.includes(reviewScope.legalVersionId))fail('Select permitted documents for this review task.',403);
    const inputKey=hash(JSON.stringify({accountId:scope.accountId,projectId:project.id,revision:project.revision,versionIds}));
    let index=indexes.get(inputKey);
    if(!index){index=await indexEngagementSources({project,versionIds,readVersion});if(indexes.size>=8)indexes.delete(indexes.keys().next().value);indexes.set(inputKey,index);}
    else for(const id of versionIds){if(hash(readVersion(id).bytes)!==sourceMap.get(id).sha256)fail('An original changed after indexing. Restore the exact source before reuse.',409);}
    index={...index,passages:index.passages.map(passage=>({...passage,...(permissions[passage.versionId]||{aiAllowed:false,sensitivity:'restricted',pii:'withhold'})}))};
    let resources=[];if(body.resourceVersionIds?.length){if(!getLibrary||!Array.isArray(body.resourceVersionIds)||body.resourceVersionIds.length>20||new Set(body.resourceVersionIds).size!==body.resourceVersionIds.length)fail('Choose a bounded set of exact institutional resource editions.');resources=(await (await getLibrary()).aiKnowledge({versionIds:body.resourceVersionIds,query:body.question,limit:40})).resources;}
    const input={...base,...taskBody,index,resources,agentConfiguration:{...agent,settingsRevision:savedSettings.revision,...(custody?{custody}:{})}};
    if(!await authorize())fail('The project or engagement changed before processing.',409);
    if(operation==='run'){const estimate=await service.estimate(input);if(typeof body.estimateDigest!=='string'||body.estimateDigest!==estimate.estimateDigest)fail('Review a current estimate for this exact task and source selection before running it.',409);}
    return service[operation](input);
  }
  return {handle,gateway,service,
    templateAssistant(account){syncConfiguration();return createGatewayClientTemplateAssistant({gateway,routes:()=>{syncConfiguration();return configuredRoutes;},routeId:templateRouteId??configuration.templateRouteId,account,workspace});},
    evaluationModels(scope){syncConfiguration();return configuredLocalEvaluationModels({routes:configuredRoutes,gateway,scope});},
    close(){indexes.clear();localEvaluations.close();gateway.close?.();vault?.close();}};
}
