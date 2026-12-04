import {createPreviewPortfolioClient} from './portfolio-context-preview.js';
import {withAccountContextConsole} from './account-context-console.js';
import {transactionIntakeAccounts,transactionRequestId} from './transaction-intake.js';
import {chooseTransactionIntakeFile} from './transaction-intake-file-picker.js';
// The local console shares this module. Load the hosted upload client only
// after a hosted user explicitly chooses the upload operation.
const uploadTransactionIntakeOriginal=async options=>(await import('./transaction-intake-upload.js')).uploadTransactionIntakeOriginal(options);
const fail=message=>{throw new Error(message);};
const unavailable=()=>fail('AI settings commands are available in the local installation. Open its Project assistant to configure model connections.');
const copy=value=>structuredClone(value);
const key=context=>JSON.stringify([context.mode,context.identityId,context.accountId,context.projectId,context.engagementId,context.actorId,context.privacyKey]);
const localTargets={projects:'/',assistant:'/assistant',engagements:'/engagements',files:'/files',library:'/library',templates:'/templates',settings:'/assistant'};
const hostedTargets={projects:'/workspaces',assistant:'/assistant',engagements:'/engagements',files:'/files',library:'/library',templates:'/templates',settings:'/account'};

// Adapters expose application operations only. Command text never becomes a URL,
// an operating-system command or a replacement for server authorization.
export function createLocalAppConsoleAdapter({window:win,request:provided,navigate:providedNavigate}={}){
  if(!win||win.location.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(win.location.hostname))fail('The local app console requires the loopback installation.');
  let pageKey='',selection;
  function pageContext(){
    const query=new URL(win.location.href).searchParams,doc=win.document;
    const selected=(selectors,fallback)=>{for(const selector of selectors){const element=doc.querySelector(selector);if(element)return element.value||'';}return fallback||'';};
    const identityId=query.get('identity')||'',personal=doc.querySelector('[data-ai-personal-context]');
    if(identityId)return {mode:'local',identityId,accountId:'',accountName:'My research · Private on this computer',projectId:personal?.dataset.aiPersonalProject||'',projectName:personal?.querySelector('strong')?.textContent||doc.querySelector('.local-workspace h1')?.textContent||'',engagementId:'',actorId:'',privacyKey:'local-owner:practitioner-project:'+identityId};
    return {mode:'local',accountId:selected(['[data-ai-context="account"]','[data-engagement-account]','[data-account-select]'],query.get('account')||'local-default'),projectId:selected(['[data-ai-context="project"]','[data-engagement-project]'],query.get('project')),engagementId:selected(['[data-ai-context="engagement"]','[data-engagement-select]'],query.get('engagement')),actorId:selected(['[data-ai-context="actor"]','[data-engagement-actor]'],query.get('actor')),privacyKey:'local-owner'};
  }
  function getContext(){const page=pageContext(),next=key(page);if(next!==pageKey){pageKey=next;selection=undefined;}return {...page,...selection,capabilities:{accounts:true,projects:true,engagements:true,aiSettings:true,navigation:true}};}
  async function request(path,{method='GET',body,context=getContext()}={}){
    const pin=key(context);let result;
    if(provided)result=await provided(path,{method,body,accountId:context.accountId});
    else{
      const response=await win.fetch(path,{method,credentials:'omit',redirect:'error',cache:'no-store',headers:{'X-ESIA-Workspace':'local','X-ESIA-Account':context.accountId,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
      let data;try{data=await response.json();}catch{fail('The application returned an unreadable response.');}
      if(!response.ok)fail(typeof data.error==='string'?data.error:typeof data.error?.message==='string'?data.error.message:'The requested app command could not be completed.');
      result=data;
    }
    if(key(getContext())!==pin)fail('The console context changed while this command was running. Run it again in the current context.');
    return result;
  }
  const query=context=>new URLSearchParams(context.identityId?{identity:context.identityId}:{account:context.accountId,...(context.projectId?{project:context.projectId}:{}),...(context.engagementId?{engagement:context.engagementId}:{}),...(context.actorId?{actor:context.actorId}:{})});
  function ai(operation='',body){const context=getContext();if(!context.projectId&&!context.identityId)fail('Choose a project first: projects, then use project PROJECT_ID.');return request(`/api/project-ai${operation?'/'+operation:''}?${query(context)}`,{context,...(body===undefined?{}:{method:'POST',body})});}
  const accounts=()=>request('/api/storage-accounts');
  const projects=()=>{const context=getContext();if(context.identityId)fail('Select an account before listing its separate projects: accounts, then use account ID.');return request('/api/projects?'+new URLSearchParams({account:context.accountId}),{context});};
  const engagements=async()=>{const context=getContext();if(context.identityId)fail('Practitioner research has no institutional engagement. Select an account project explicitly.');if(!context.projectId)fail('Choose a project before listing engagements.');const result=await request('/api/engagements?'+new URLSearchParams({account:context.accountId,projectId:context.projectId}),{context});return result.engagements;};
  return withAccountContextConsole({
    getContext,accounts,projects,engagements,
    async use(kind,id){
      const context=getContext();
      if(kind==='account'){if(!(await accounts()).some(item=>item.id===id))fail('Choose an available account identifier from accounts.');selection={identityId:'',accountId:id,projectId:'',engagementId:'',actorId:''};}
      else if(kind==='project'){if(!(await projects()).some(item=>item.id===id))fail('Choose an available project identifier from projects.');selection={...context,identityId:'',projectId:id,engagementId:'',actorId:''};}
      else if(kind==='engagement'){if(!(await engagements()).some(item=>item.id===id&&item.projectId===context.projectId))fail('Choose an engagement belonging to the selected project.');selection={...context,engagementId:id,actorId:''};}
      else fail('Choose account, project or engagement context.');
      return getContext();
    },
    describeAi:()=>ai(),saveAgent:body=>ai('settings',body),resetAgent:body=>ai('settings-reset',body),saveModel:body=>ai('models',body),
    navigate(target){let path=localTargets[target];if(!path)fail('Choose a destination listed by help open.');const context=getContext(),params=context.identityId&& !['assistant','settings','projects'].includes(target)?new URLSearchParams():query(context);if(context.identityId&&target==='projects')path='/project-space';if(target==='settings')params.set('settings','agents');const destination=path+'?'+params;if(providedNavigate)providedNavigate(destination);else win.location.assign(destination);},
  },win);
}

/** Hosted commands read the already authorized shell context. They never send
 * local-owner requests or infer permission from an account or project name. */
export function createHostedAppConsoleAdapter({getSnapshot,navigate,window:win=globalThis.window,chooseIntakeFile=chooseTransactionIntakeFile,uploadIntakeOriginal=uploadTransactionIntakeOriginal}={}){
  let pageKey='',selection,uploadPrivacyKey='';const uploadAttempts=new Map();
  function current(){
    const snapshot=getSnapshot(),next=JSON.stringify([snapshot.mode,snapshot.accountId,snapshot.projectId,snapshot.privacyKey]);
    if(uploadPrivacyKey!==snapshot.privacyKey){uploadAttempts.clear();uploadPrivacyKey=snapshot.privacyKey;}
    if(next!==pageKey){pageKey=next;selection=undefined;}
    const accounts=(snapshot.accounts||[]).map(item=>({id:item.id||item.account_id,name:item.name})),projects=(snapshot.projects||[]).map(item=>({id:item.id||item.project_id,name:item.name,accountId:item.accountId||item.account_id}));
    if(selection?.accountId&&!accounts.some(item=>item.id===selection.accountId)||selection?.projectId&&!projects.some(item=>item.id===selection.projectId))selection=undefined;
    const available=['preview','hosted'].includes(snapshot.mode);
    const context={mode:snapshot.mode,accountId:snapshot.accountId||'',projectId:snapshot.projectId||'',engagementId:'',actorId:snapshot.actorId||'',privacyKey:snapshot.privacyKey||'',projectDirectoryState:snapshot.projectDirectoryState,...selection,capabilities:{accounts:available,projects:available,engagements:false,aiSettings:false,navigation:available}};
    context.capabilities.transactionIntake=context.mode==='hosted'&&Boolean(snapshot.transactionIntakeApi)&&transactionIntakeAccounts(snapshot).some(a=>a.account_id===context.accountId);
    context.capabilities.corpusReview=context.mode==='hosted'&&Boolean(snapshot.corpusApi)&&Boolean(context.projectId);
    return {context,accounts:available?accounts:[],projects:available?projects:[]};
  }
  const getContext=()=>copy(current().context);
  const demoPersonal=context=>context.mode==='preview'&&getSnapshot().personalAccountId===context.accountId;
  const requireSession=()=>{const value=current();if(!value.context.capabilities.navigation)fail('Sign in again to use workspace commands.');return value;};
  return withAccountContextConsole({
    async corpus(action,input){
      const selected=requireSession().context,api=getSnapshot().corpusApi;
      if(!selected.capabilities.corpusReview||!api)fail('Select a current signed-in project before reviewing its corpus.');
      const pin=key(selected),guard=()=>{if(key(getContext())!==pin||getSnapshot().corpusApi!==api)fail('The review project or session changed. Its earlier response was ignored.');api.assertCurrentSession?.();};
      const methods={dossier:'corpusDossier',reviews:'listCorpusReviews',preview:'previewCorpusReview',review:'submitCorpusReview',identities:'listCorpusIdentityManifests',propose:'proposeCorpusIdentity',manifest:'retainCorpusIdentityManifest','association-preview':'previewCorpusIdentityAssociation','association-review':'reviewCorpusIdentityAssociation','association-history':'listCorpusIdentityReviews',policy:'corpusPolicy','policy-command':'commandCorpusPolicy','expert-preview':'previewCorpusExpert','expert-adopt':'adoptCorpusExpert',mapping:'reviewCorpusPolicyMapping','gap-alignment':'reviewCorpusGapAlignment','gap-graph':'corpusGapGraph'};
      if(action==='document-search'){if(typeof api.searchDocuments!=='function')fail('Document metadata search is unavailable.');guard();const result=await api.searchDocuments(input);guard();return result;}
      if(action==='source-review-context'){if(Object.keys(input).some(key=>key!=='artifact_id')||typeof input.artifact_id!=='string')fail('Choose one exact registered document.');guard();const result=await api.corpusSourceReviewContext(selected.projectId,input.artifact_id);guard();if(result.projectId!==selected.projectId)fail('The source review belongs to another project.');return result;}
      if(action==='read-review'){const {request_id,...query}=input;if(typeof request_id!=='string'||!request_id)fail('Choose one saved review request.');guard();const result=await api.readCorpusReview(selected.projectId,request_id,query);guard();if(result.review?.projectId!==selected.projectId)fail('The review belongs to another project.');return result;}
      if(action==='document-attributes'||action==='document-attribute-history'){
        const {artifact_id,...body}=input;if(typeof artifact_id!=='string'||!artifact_id||artifact_id.length>192)fail('Supply one exact document ID.');
        guard();const result=action==='document-attributes'?await api.updateDocumentAttributes(artifact_id,{...body,project_id:selected.projectId}):await api.documentAttributeHistory(artifact_id,body);guard();
        if((result.artifact?.project_id||result.projectId)!==selected.projectId)fail('The document attributes belong to another project.');return result;
      }
      if(action==='document-metadata'){
        if(Object.keys(input).some(name=>name!=='artifact_id')||typeof input.artifact_id!=='string'||!input.artifact_id||input.artifact_id.length>192||typeof api.getDocumentMetadata!=='function')fail('Supply one selected document ID for metadata inspection.');
        guard();const result=await api.getDocumentMetadata(input.artifact_id);guard();if(result.projectId!==selected.projectId)fail('The metadata belongs to another project.');return result;
      }
      if(['intake-read','intake-save','intake-history','ownership-propose','ownership-proposals'].includes(action)){
        const {artifact_id,...body}=input;
        if(typeof artifact_id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(artifact_id)||artifact_id.includes('..')||typeof api.request!=='function')fail('Choose one exact document in the selected signed-in project.');
        const write=['intake-save','ownership-propose'].includes(action);
        if(write&&(typeof body.request_id!=='string'||!Number.isSafeInteger(body.expected_revision)||body.expected_revision<1||body.project_id!==undefined&&body.project_id!==selected.projectId))fail('Use a stable request_id, explicit expected_revision and the selected project for an intake change.');
        if(action==='intake-read'&&Object.keys(body).length)fail('Read one exact intake review without extra fields.');
        const suffix=action.startsWith('ownership-')?'ownership-proposals':'intake-review'+(action==='intake-history'?'/history':'');
        const query=!write&&action!=='intake-read'&&Object.keys(body).length?'?'+new URLSearchParams(body):'';
        guard();const result=await api.request(`/api/artifacts/${encodeURIComponent(artifact_id)}/${suffix}${query}`,write?{method:action==='intake-save'?'PATCH':'POST',body:{...body,project_id:selected.projectId}}:{});guard();
        if(result.artifact?.project_id!==selected.projectId)fail('The intake response belongs to another selected project.');return result;
      }
      if(action==='custody-history'){
        const {artifact_id,...query}=input;if(typeof artifact_id!=='string'||!artifact_id||artifact_id.length>192)fail('Supply one exact document ID.');
        if(typeof api.sourceAssociationHistory!=='function')fail('Source custody history is unavailable in this application.');
        guard();const result=await api.sourceAssociationHistory(selected.projectId,artifact_id,query);guard();return result;
      }
      Object.assign(methods,{custody:'sourceAssociations','custody-preview':'previewSourceAssociation','custody-command':'commandSourceAssociation'});
      Object.assign(methods,{'institution-analysis':'getInstitutionDiscovery','institution-analysis-preview':'previewInstitutionDiscovery','institution-analysis-save':'commandInstitutionDiscovery',structure:'getProjectEntityBinding','structure-preview':'previewProjectEntityBinding','structure-save':'commandProjectEntityBinding',relationships:'getProjectEntityRelationships','relationship-preview':'previewProjectEntityRelationship','relationship-save':'commandProjectEntityRelationship',investments:'getProjectTransactionObservations','investment-preview':'previewProjectTransactionObservation','investment-save':'commandProjectTransactionObservation','public-sources':'listProjectPublicSources','public-config':'publicSourceConfiguration','sharing-preview':'previewPublicSourceSharing','sharing-save':'commandPublicSourceSharing','visibility-preview':'previewPublicSourceVisibility','visibility-save':'commandPublicSourceVisibility','public-original':'publicSourceDownload'});
      if(['structure','public-config','institution-analysis'].includes(action)&&Object.keys(input).length)fail('This current configuration read takes no extra fields.');
      const method=methods[action];if(!method||typeof api[method]!=='function')fail('This corpus operation is not configured in the current application.');
      guard();const result=await api[method](selected.projectId,input);guard();return result;
    },
    async intake(action,input){
      const selected=requireSession().context,snapshot=getSnapshot(),api=snapshot.transactionIntakeApi;
      if(!selected.capabilities.transactionIntake||!api)fail('Select an ADB or IFC account you own before using intake commands.');
      const pin=key(selected),account=transactionIntakeAccounts(snapshot).find(a=>a.account_id===selected.accountId);
      const guard=()=>{if(key(getContext())!==pin||getSnapshot().transactionIntakeApi!==api)fail('The intake account or session changed. Its earlier response was ignored.');api.assertCurrentSession?.();};
      guard();let result;
      if(action==='upload'){
        if(!input||Object.keys(input).some(name=>!['id','request_id','expected_revision','expected_project_revision','record_id','record_offset','reason','confirmed_public_source'].includes(name))||input.confirmed_public_source!==true||!Number.isSafeInteger(input.expected_revision)||input.expected_revision<1||!Number.isSafeInteger(input.expected_project_revision)||input.expected_project_revision<1||typeof input.request_id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(input.request_id)||input.request_id.includes('..')||typeof input.record_id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(input.record_id)||input.record_id.includes('..')||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>1000)fail('Use the current intake/project revisions, exact request and record IDs, a capture reason and confirmed_public_source:true.');
        const controller=new AbortController(),changed=()=>{try{guard();}catch{controller.abort();}};win?.addEventListener?.('esia-workspace-context',changed);
        try{
          // Invoke the native file picker before any remote await so the
          // initiating command's user gesture is preserved.
          const file=await chooseIntakeFile({window:win,signal:controller.signal});guard();
          const query={offset:String(input.record_offset??0),limit:'20'},loaded=await api.transactionIntake(selected.accountId,input.id,query,{signal:controller.signal});guard();
          const intake=loaded.intake,source=intake?.records?.find(row=>row.id===input.record_id);
          if(intake?.id!==input.id||intake.accountId!==selected.accountId||intake.revision!==input.expected_revision||intake.projectRevision!==input.expected_project_revision||!source)fail('The intake, project revision or selected record page changed. Read its current status before uploading.');
          const artifact=await uploadIntakeOriginal({apiClient:api,file,binding:{accountId:selected.accountId,projectId:intake.projectId,configurationRevision:intake.projectRevision,intakeId:intake.id,record:{id:source.id,url:source.url,title:source.title},confirmedPublicSource:true},attempts:uploadAttempts,assertCurrent:()=>{guard();if(controller.signal.aborted)fail('The earlier file selection closed.');return true;},signal:controller.signal});guard();
          const fresh=await api.transactionIntake(selected.accountId,input.id,query,{signal:controller.signal});guard();if(fresh.intake?.revision!==input.expected_revision||fresh.intake.projectRevision!==input.expected_project_revision)fail('The public original is retained, but its intake changed. Review current progress before attaching it.');
          result=await api.commandTransactionIntake(selected.accountId,input.id,{request_id:input.request_id,expected_revision:input.expected_revision,expected_project_revision:input.expected_project_revision,operation:'attach_original',record_id:source.id,artifact_id:artifact.artifact_id,source_version_id:artifact.original.reference.version_id,source_sha256:artifact.original.sha256,reason:input.reason.trim()},{signal:controller.signal});
        }finally{controller.abort();win?.removeEventListener?.('esia-workspace-context',changed);}
      }
      else if(action==='template')result={request_id:transactionRequestId(),institution_id:account.institution_reference_id,source_url:'',expected_account_revision:account.revision,entity:{mode:'new',name:''},consent:{link_entity:true,capture_public_records:true}};
      else if(action==='entities')result=await api.projectEntities();
      else if(action==='list')result=await api.transactionIntakes(selected.accountId,input||{limit:'20'});
      else if(action==='prepare')result=await api.prepareTransactionIntake(selected.accountId,input);
      else if(action==='status'){const {id,...query}=input;result=await api.transactionIntake(selected.accountId,id,query);}
      else if(['advance','retry','link','observe','attach'].includes(action)){const {id,...body}=input;result=await api.commandTransactionIntake(selected.accountId,id,{...body,operation:({link:'link_entity',observe:'observe_record',attach:'attach_original'})[action]||action});}
      else fail('Choose a supported intake command.');guard();return result;
    },
    portfolioApi(){const snapshot=getSnapshot(),context=getContext();if(context.mode==='preview')return createPreviewPortfolioClient({storage:win.sessionStorage,scope:context,memberships:snapshot.portfolioMemberships||{accounts:[]}});return snapshot.portfolioApi;},
    openPortfolioContext:path=>navigate(path),
    getContext,accounts:async()=>copy(requireSession().accounts),projects:async()=>{const value=requireSession();return copy(value.projects.filter(item=>demoPersonal(value.context)||!value.context.accountId||item.accountId===value.context.accountId));},
    engagements:async()=>fail('Engagement commands are available in the local installation. Use open engagements for the signed-in workflow.'),
    async use(kind,id){const value=requireSession();if(kind==='account'){if(!value.accounts.some(item=>item.id===id))fail('Choose an available account identifier from accounts.');selection={accountId:id,projectId:''};}else if(kind==='project'){const project=value.projects.find(item=>item.id===id&&(demoPersonal(value.context)||!value.context.accountId||item.accountId===value.context.accountId));if(!project)fail('Choose an available project identifier from projects.');selection={accountId:project.accountId||'',projectId:id};}else fail('Use account or project context in this shell.');return getContext();},
    describeAi:unavailable,saveAgent:unavailable,resetAgent:unavailable,saveModel:unavailable,
    navigate(target){const {context}=requireSession();let path=hostedTargets[target];if(!path)fail('Choose a destination listed by help open.');const query=new URLSearchParams();if(context.mode==='preview')query.set('preview','demo');if(target==='settings'){query.set('id',context.accountId);}if(context.accountId)query.set('workspaceAccount',context.accountId);if(target==='projects'&&context.projectId){path='/project';query.set('id',context.projectId);}if(target==='engagements'&&context.mode==='hosted')query.set('mode','authenticated');navigate(path+(query.size?'?'+query:''));},
  },win);
}
