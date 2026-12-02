// Professional titles describe responsibility; resource permissions remain in
// the existing account/project/engagement authorization system.
export const professionalRoleDefaults=Object.freeze([
 {id:'managing_director',label:'Managing Director',rank:100},
 {id:'partner_in_charge',label:'Partner in Charge',rank:90},
 {id:'project_manager',label:'Project Manager',rank:70},
 {id:'team_lead',label:'Team Lead',rank:60},
 {id:'expert',label:'Expert',rank:40},
 {id:'specialist',label:'Specialist',rank:30}
].map(Object.freeze));
const copy=value=>structuredClone(value),object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value)&&!value.split('.').some(part=>['__proto__','prototype','constructor'].includes(part));
const bounded=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max&&!/[\x00-\x1f\x7f]/.test(value);
const assert=(value,message)=>{if(!value)throw Object.assign(Error(message),{status:422});};
const exact=(value,keys,label)=>assert(object(value)&&Object.keys(value).every(key=>keys.includes(key)),`${label} has unsupported properties.`);
export const reviewRelationshipKinds=Object.freeze([['reports_to','Line management'],['technical_reporting','Technical reporting'],['contract_control','Contract control'],['client_counterpart','Institutional counterpart'],['collaborates_with','Collaboration']].map(Object.freeze));
export function defaultConnectedReviewPolicy({id='connected_professional_review',name='Connected professional review',scope={type:'account',id:'default'}}={}){
 const policy=defaultReviewSignoffPolicy({id,name,scope});
 return {...policy,schemaVersion:2,organizations:[{id:'practice',name:'Consulting organization',kind:'consultancy'},{id:'commissioning',name:'Commissioning institution',kind:'institution'}],
  roles:[...policy.roles.map(role=>({...role,organizationId:'practice'})),{id:'institution_analyst',label:'Analyst',organizationId:'commissioning'},{id:'institution_specialist',label:'Specialist',organizationId:'commissioning'},{id:'institution_director',label:'Director',organizationId:'commissioning'}],
  relationships:[{id:'specialist_manager',fromRoleId:'specialist',toRoleId:'project_manager',kind:'reports_to'},{id:'specialist_expert',fromRoleId:'specialist',toRoleId:'expert',kind:'technical_reporting'},{id:'manager_partner',fromRoleId:'project_manager',toRoleId:'partner_in_charge',kind:'reports_to'},{id:'manager_analyst',fromRoleId:'project_manager',toRoleId:'institution_analyst',kind:'contract_control'},{id:'expert_counterpart',fromRoleId:'expert',toRoleId:'institution_specialist',kind:'client_counterpart'},{id:'analyst_director',fromRoleId:'institution_analyst',toRoleId:'institution_director',kind:'reports_to'},{id:'institution_specialist_director',fromRoleId:'institution_specialist',toRoleId:'institution_director',kind:'reports_to'}],
  stages:[{...policy.stages[0],dependsOn:[]},{...policy.stages[1],id:'contract_review',label:'Contract review',dependsOn:[]},{...policy.stages[2],label:'Institutional approval',roleIds:['institution_director'],dependsOn:['technical_review','contract_review']}]};
}
export function defaultDocumentReviewPolicy({id='document_review',name='Document review',scope={type:'account',id:'default'},assignments=[],reviewersByStage={}}={}){
 const policy=defaultConnectedReviewPolicy({id,name,scope});
 // This is a configuration draft. Saving requires an explicitly assigned,
 // nonempty reviewer roster for every stage; identities are never invented.
 return {...policy,schemaVersion:3,assignments:copy(assignments),stages:policy.stages.map(stage=>({...stage,reviewerIds:copy(reviewersByStage[stage.id]||[]),approvalMode:'all',rejectionRule:'any'}))};
}
export function reviewStageDependencies(policy){return new Map(policy.stages.map((stage,index)=>[stage.id,[2,3].includes(policy.schemaVersion)?[...(stage.dependsOn||[])]:policy.stages.slice(0,index).filter(row=>row.required).map(row=>row.id)]));}
function acyclic(ids,edges,label){const pending=new Set(),done=new Set(),visit=id=>{assert(!pending.has(id),`${label} cannot contain a cycle.`);if(done.has(id))return;pending.add(id);for(const next of edges.get(id)||[])visit(next);pending.delete(id);done.add(id);};for(const id of ids)visit(id);}
export function defaultReviewSignoffPolicy({id='standard_professional_review',name='Professional review',scope={type:'account',id:'default'}}={}){
 return {format:'esia-review-signoff-policy',schemaVersion:1,id,name,scope:copy(scope),roles:copy(professionalRoleDefaults),assignments:[],stages:[
  {id:'technical_review',label:'Technical review',roleIds:['expert','specialist'],domainRole:'reviewer',required:true,minApprovals:1,distinctFromAuthor:true,distinctFromEarlierStages:false},
  {id:'project_review',label:'Project review',roleIds:['project_manager','team_lead'],domainRole:'reviewer',required:true,minApprovals:1,distinctFromAuthor:true,distinctFromEarlierStages:true},
  {id:'final_approval',label:'Final approval',roleIds:['partner_in_charge','managing_director'],domainRole:'approver',required:true,minApprovals:1,distinctFromAuthor:true,distinctFromEarlierStages:true}
 ]};
}
export function validateReviewSignoffPolicy(policy){
 const errors=[];try{
  const connected=[2,3].includes(policy?.schemaVersion),routed=policy?.schemaVersion===3;
  exact(policy,['format','schemaVersion','id','name','scope','roles','assignments','stages',...(connected?['organizations','relationships']:[])],'Sign-off policy');assert(policy.format==='esia-review-signoff-policy'&&[1,2,3].includes(policy.schemaVersion),'Unsupported sign-off policy format.');assert(validId(policy.id)&&bounded(policy.name,200),'Use a stable policy identifier and descriptive name.');
  exact(policy.scope,['type','id'],'Policy scope');assert(['account','team','institution','engagement'].includes(policy.scope.type)&&validId(policy.scope.id),'Choose the exact account, team, institution or engagement scope.');
  const organizations=new Set();if(connected){assert(Array.isArray(policy.organizations)&&policy.organizations.length>0&&policy.organizations.length<=20,'Configure from 1 to 20 organizations.');for(const org of policy.organizations){exact(org,['id','name','kind'],'Organization');assert(validId(org.id)&&!organizations.has(org.id)&&bounded(org.name,200)&&['consultancy','institution','client','other'].includes(org.kind),'Each organization needs its own stable identifier and name.');organizations.add(org.id);}}
  assert(Array.isArray(policy.roles)&&policy.roles.length>0&&policy.roles.length<=30,'Configure from 1 to 30 professional roles.');const ids=new Set();for(const role of policy.roles){exact(role,['id','label','rank','description',...(connected?['organizationId']:[])],'Professional role');assert(validId(role.id)&&!ids.has(role.id)&&bounded(role.label,100)&&(connected&&role.rank===undefined||Number.isSafeInteger(role.rank)&&role.rank>=0&&role.rank<=1000),'Each role needs a unique stable identifier and title; any hierarchy level is local to its organization.');if(connected)assert(organizations.has(role.organizationId),'Assign each professional role to a configured organization.');if(role.description!==undefined)assert(typeof role.description==='string'&&role.description.length<=1000,'Role description is too long.');ids.add(role.id);}
  if(connected){assert(Array.isArray(policy.relationships)&&policy.relationships.length<=200,'Configure at most 200 explicit relationships.');const seen=new Set(),reporting=new Map();for(const edge of policy.relationships){exact(edge,['id','fromRoleId','toRoleId','kind'],'Role relationship');assert(validId(edge.id)&&!seen.has(edge.id)&&ids.has(edge.fromRoleId)&&ids.has(edge.toRoleId)&&edge.fromRoleId!==edge.toRoleId&&reviewRelationshipKinds.some(([id])=>id===edge.kind),'Connect existing roles using a distinct relationship identifier and supported type.');seen.add(edge.id);if(['reports_to','technical_reporting'].includes(edge.kind))reporting.set(edge.fromRoleId,[...(reporting.get(edge.fromRoleId)||[]),edge.toRoleId]);}acyclic(ids,reporting,'Reporting relationships');}
  assert(Array.isArray(policy.assignments)&&policy.assignments.length<=500,'Use a bounded list of named team assignments.');const people=new Set();for(const row of policy.assignments){exact(row,['userId','name','roleIds'],'Role assignment');assert(validId(row.userId)&&!people.has(row.userId)&&(!row.name||bounded(row.name,200))&&Array.isArray(row.roleIds)&&row.roleIds.length>0&&row.roleIds.length<=30&&new Set(row.roleIds).size===row.roleIds.length&&row.roleIds.every(id=>ids.has(id)),'Assign existing professional roles to each exact user once.');people.add(row.userId);}
  assert(Array.isArray(policy.stages)&&policy.stages.length>0&&policy.stages.length<=20&&policy.stages.some(stage=>stage.required),'Configure a bounded review process with at least one required stage.');const stages=new Set();for(const stage of policy.stages){exact(stage,['id','label','roleIds','domainRole','required','minApprovals','distinctFromAuthor','distinctFromEarlierStages',...(connected?['dependsOn']:[]),...(routed?['reviewerIds','approvalMode','rejectionRule']:[])],'Review stage');assert(validId(stage.id)&&!stages.has(stage.id)&&bounded(stage.label,120)&&Array.isArray(stage.roleIds)&&stage.roleIds.length>0&&new Set(stage.roleIds).size===stage.roleIds.length&&stage.roleIds.every(id=>ids.has(id)),'Each stage needs a unique identifier, title and existing eligible roles.');assert(['reviewer','approver'].includes(stage.domainRole)&&['required','distinctFromAuthor','distinctFromEarlierStages'].every(key=>typeof stage[key]==='boolean')&&Number.isSafeInteger(stage.minApprovals)&&stage.minApprovals>=1&&stage.minApprovals<=10,'Review stages require explicit responsibility, quorum and independence rules.');if(connected)assert(Array.isArray(stage.dependsOn)&&stage.dependsOn.length<=20&&new Set(stage.dependsOn).size===stage.dependsOn.length,'Declare the distinct prerequisite stages explicitly.');if(routed){assert(Array.isArray(stage.reviewerIds)&&stage.reviewerIds.length>0&&stage.reviewerIds.length<=500&&new Set(stage.reviewerIds).size===stage.reviewerIds.length&&stage.reviewerIds.every(id=>validId(id)&&policy.assignments.some(row=>row.userId===id&&row.roleIds.some(role=>stage.roleIds.includes(role)))),'Select distinct assigned reviewers with eligible roles for every stage.');assert(['all','any','quorum'].includes(stage.approvalMode)&&['any','impossible'].includes(stage.rejectionRule),'Choose explicit approval and rejection rules.');assert(stage.approvalMode!=='quorum'||stage.minApprovals<=stage.reviewerIds.length,'The approval quorum cannot exceed the named reviewer roster.');}stages.add(stage.id);}
  if(connected){const dependencies=reviewStageDependencies(policy);for(const [id,parents]of dependencies)assert(parents.every(parent=>parent!==id&&stages.has(parent)),'Review dependencies must identify other configured stages.');acyclic(stages,dependencies,'Review dependencies');}
 }catch(error){errors.push(error.message);}return {valid:!errors.length,errors};
}
const matches=(row,subject)=>row.subjectId===subject.id&&row.subjectSha256===subject.sha256;
function evaluateConnected({policy,policyRevision,subject,eligible,authorId}){
 const dependencies=reviewStageDependencies(policy),results=new Map();
 function evaluate(stage){
  if(results.has(stage.id))return results.get(stage.id);
  const parents=dependencies.get(stage.id).map(id=>evaluate(policy.stages.find(row=>row.id===id))),blocked=parents.some(row=>!row.complete),ancestors=new Set();
  const collect=id=>{for(const parent of dependencies.get(id)){if(ancestors.has(parent))continue;ancestors.add(parent);collect(parent);}};collect(stage.id);
  const priorPeople=new Set([...ancestors].flatMap(id=>results.get(id)?.acceptedApprovals.map(row=>row.actorId)||[])),seen=new Set(),accepted=[];
  if(!blocked)for(const row of eligible.filter(row=>row.stageId===stage.id)){
   const assignment=policy.assignments.find(item=>item.userId===row.actorId);
   if(!assignment?.roleIds.includes(row.roleId)||!stage.roleIds.includes(row.roleId)||seen.has(row.actorId)||stage.distinctFromAuthor&&row.actorId===authorId||stage.distinctFromEarlierStages&&priorPeople.has(row.actorId)||!bounded(row.statement,4000)||!Number.isFinite(Date.parse(row.at)))continue;
   seen.add(row.actorId);accepted.push(row);
  }
  const result={id:stage.id,label:stage.label,required:stage.required,domainRole:stage.domainRole,minApprovals:stage.minApprovals,dependsOn:[...dependencies.get(stage.id)],acceptedApprovals:accepted,complete:!blocked&&accepted.length>=stage.minApprovals,blockedByEarlierStage:blocked,blockedByDependencies:blocked};results.set(stage.id,result);return result;
 }
 const stages=policy.stages.map(evaluate),availableStages=stages.filter(stage=>!stage.complete&&!stage.blockedByDependencies).map(stage=>stage.id);
 return {policyId:policy.id,policyRevision,subject:copy(subject),complete:stages.every(stage=>!stage.required||stage.complete),stages,availableStages,nextStage:stages.find(stage=>stage.required&&availableStages.includes(stage.id))?.id||null,authority:'Configured organizational relationships and professional responsibility only; current resource permissions are required independently.'};
}
function evaluateDocumentReview({policy,policyRevision,subject,eligible,authorId,submissionId}){
 const dependencies=reviewStageDependencies(policy),ancestors=new Map(),gates=new Set(),acceptedIds=new Set();
 const collect=id=>{if(ancestors.has(id))return ancestors.get(id);const result=new Set();for(const parent of dependencies.get(id)){result.add(parent);for(const prior of collect(parent))result.add(prior);}ancestors.set(id,result);return result;};
 for(const stage of policy.stages){collect(stage.id);if(stage.required){gates.add(stage.id);for(const prior of ancestors.get(stage.id))gates.add(prior);}}
 const results=new Map(policy.stages.map(stage=>[stage.id,{id:stage.id,label:stage.label,required:stage.required,domainRole:stage.domainRole,minApprovals:stage.minApprovals,dependsOn:[...dependencies.get(stage.id)],reviewerIds:[...stage.reviewerIds],approvalMode:stage.approvalMode,rejectionRule:stage.rejectionRule,requiredApprovals:stage.approvalMode==='all'?stage.reviewerIds.length:stage.approvalMode==='any'?1:stage.minApprovals,acceptedDecisions:[],acceptedApprovals:[],status:'pending',complete:false}]));
 const blocked=id=>dependencies.get(id).some(parent=>!results.get(parent).complete);
 const overall=()=>{const required=[...gates].map(id=>results.get(id));return required.some(row=>row.status==='changes_requested')?'changes_requested':required.some(row=>row.status==='rejected')?'rejected':policy.stages.every(stage=>!stage.required||results.get(stage.id).complete)?'approved':'pending';};
 // The array is authoritative commit order, not display/time order. Replaying
 // it prevents a later receipt from satisfying an earlier blocked decision.
 // Equal timestamps and arbitrary receipt identifiers cannot reorder history.
 for(const row of eligible){
  if(overall()!=='pending')break;
  const stage=policy.stages.find(stage=>stage.id===row.stageId),result=results.get(row.stageId);
  if(!stage||result.status!=='pending'||blocked(stage.id)||acceptedIds.has(row.id))continue;
  const assignment=policy.assignments.find(item=>item.userId===row.actorId),priorPeople=new Set([...ancestors.get(stage.id)].flatMap(id=>results.get(id).acceptedDecisions.map(receipt=>receipt.actorId)));
  if(!stage.reviewerIds.includes(row.actorId)||!assignment?.roleIds.includes(row.roleId)||!stage.roleIds.includes(row.roleId)||result.acceptedDecisions.some(receipt=>receipt.actorId===row.actorId)||stage.distinctFromAuthor&&row.actorId===authorId||stage.distinctFromEarlierStages&&priorPeople.has(row.actorId)||!bounded(row.statement,4000)||!bounded(row.at,80)||!Number.isFinite(Date.parse(row.at)))continue;
  result.acceptedDecisions.push(row);acceptedIds.add(row.id);
  if(row.decision==='approved')result.acceptedApprovals.push(row);
  const approved=result.acceptedApprovals.length,remaining=stage.reviewerIds.length-result.acceptedDecisions.length;
  if(row.decision==='changes_requested')result.status='changes_requested';
  else if(row.decision==='rejected'&&stage.rejectionRule==='any')result.status='rejected';
  else if(approved>=result.requiredApprovals)result.status='approved';
  else if(stage.rejectionRule==='impossible'&&approved+remaining<result.requiredApprovals)result.status='rejected';
  result.complete=result.status==='approved';
 }
 const status=overall(),stages=policy.stages.map(stage=>({...results.get(stage.id),blockedByEarlierStage:blocked(stage.id),blockedByDependencies:blocked(stage.id)}));
 const availableStages=status==='pending'?stages.filter(stage=>stage.status==='pending'&&!stage.blockedByDependencies).map(stage=>stage.id):[];
 return {policyId:policy.id,policyRevision,submissionId:submissionId||null,subject:copy(subject),status,complete:status==='approved',stages,availableStages,nextStage:stages.find(stage=>stage.required&&availableStages.includes(stage.id))?.id||availableStages[0]||null,authority:'Named professional assignments and submitted review policy only; current resource permissions and identity are required independently.'};
}
export function evaluateReviewSignoffs({policy,policyRevision,subject,approvals=[],authorId,submissionId}={}){
 const checked=validateReviewSignoffPolicy(policy);assert(checked.valid,checked.errors[0]);assert(object(subject)&&validId(subject.id)&&/^[a-f0-9]{64}$/.test(subject.sha256||'')&&Number.isSafeInteger(policyRevision)&&policyRevision>=1,'Evaluate an exact subject digest and policy revision.');assert(Array.isArray(approvals)&&approvals.length<=10000,'Review receipts exceed the bounded limit.');
 assert(authorId===undefined||authorId===null||validId(authorId),'Identify the exact retained author.');assert(!policy.stages.some(stage=>stage.distinctFromAuthor)||validId(authorId),'This review sequence requires the exact retained author identity.');
 const routed=policy.schemaVersion===3;
 if(routed){assert(submissionId===undefined||submissionId===null||validId(submissionId),'Identify the exact current review submission.');assert(validId(submissionId)||approvals.length===0,'Document review decisions require an exact current submission identifier.');}
 const eligible=approvals.filter(row=>object(row)&&validId(row.id)&&row.policyId===policy.id&&row.policyRevision===policyRevision&&matches(row,subject)&&(row.decision==='approved'||routed&&['changes_requested','rejected'].includes(row.decision))&&(!routed||row.submissionId===submissionId)&&row.authorId===(authorId||null)&&row.authorship==='human_attestation'),earlier=new Set(),stages=[];let requiredEarlierComplete=true;
 if(routed)return evaluateDocumentReview({policy,policyRevision,subject,eligible,authorId,submissionId});
 if(policy.schemaVersion===2)return evaluateConnected({policy,policyRevision,subject,eligible,authorId});
 for(const stage of policy.stages){const accepted=[],seen=new Set();for(const row of eligible.filter(row=>row.stageId===stage.id)){
   const assignment=policy.assignments.find(item=>item.userId===row.actorId);if(!assignment||!assignment.roleIds.includes(row.roleId)||!stage.roleIds.includes(row.roleId)||seen.has(row.actorId)||stage.distinctFromAuthor&&row.actorId===authorId||stage.distinctFromEarlierStages&&earlier.has(row.actorId)||!bounded(row.statement,4000)||!Number.isFinite(Date.parse(row.at)))continue;seen.add(row.actorId);accepted.push(row);
  }const complete=requiredEarlierComplete&&accepted.length>=stage.minApprovals;stages.push({id:stage.id,label:stage.label,required:stage.required,domainRole:stage.domainRole,minApprovals:stage.minApprovals,acceptedApprovals:requiredEarlierComplete?accepted:[],complete,blockedByEarlierStage:!requiredEarlierComplete});if(complete)for(const row of accepted)earlier.add(row.actorId);if(stage.required&&!complete)requiredEarlierComplete=false;
 }
 return {policyId:policy.id,policyRevision,subject:copy(subject),complete:stages.every(stage=>!stage.required||stage.complete),stages,nextStage:stages.find(stage=>stage.required&&!stage.complete)?.id||null,authority:'Configured professional responsibility only; existing resource permissions are required independently.'};
}
export function validateReviewSignoff({policy,policyRevision,subject,approvals=[],authorId,actorId,roleId,stageId,statement,attested,domainRoles,decision='approved',submissionId}={}){
 const routed=policy?.schemaVersion===3;assert(routed?['approved','changes_requested','rejected'].includes(decision):decision==='approved','This policy does not support that review decision.');if(routed)assert(validId(submissionId),'Document review decisions require an exact current submission identifier.');
 const state=evaluateReviewSignoffs({policy,policyRevision,subject,approvals,authorId,submissionId}),stage=policy.stages.find(row=>row.id===stageId),result=state.stages.find(row=>row.id===stageId);assert(stage&&result&&!result.blockedByEarlierStage,'Complete required earlier review stages first.');if(routed){assert(state.status==='pending'&&result.status==='pending','This review submission or stage already has a terminal decision.');assert(stage.reviewerIds.includes(actorId),'The identified user is not a named reviewer for this submitted stage.');assert(!result.acceptedDecisions.some(row=>row.actorId===actorId),'This reviewer has already decided this stage.');}assert(attested===true&&bounded(statement,4000),'An explicit substantive sign-off statement is required.');assert(validId(actorId)&&policy.assignments.some(row=>row.userId===actorId&&row.roleIds.includes(roleId))&&stage.roleIds.includes(roleId),'The identified user is not assigned an eligible professional role for this stage.');assert(!stage.distinctFromAuthor||actorId!==authorId,'This stage requires someone other than the author.');
 const predecessorIds=new Set();if([2,3].includes(policy.schemaVersion)){const dependencies=reviewStageDependencies(policy),collect=id=>{for(const parent of dependencies.get(id)){if(predecessorIds.has(parent))continue;predecessorIds.add(parent);collect(parent);}};collect(stage.id);}else for(const row of policy.stages.slice(0,policy.stages.indexOf(stage)))predecessorIds.add(row.id);
 const earlierIds=state.stages.filter(row=>predecessorIds.has(row.id)).flatMap(row=>(routed?row.acceptedDecisions:row.acceptedApprovals).map(receipt=>receipt.actorId));assert(!stage.distinctFromEarlierStages||!earlierIds.includes(actorId),'This stage requires an independent person from earlier sign-offs.');if(domainRoles!==undefined)assert(Array.isArray(domainRoles)&&domainRoles.includes(stage.domainRole),'A professional title does not grant the existing reviewer or approver access responsibility.');return {valid:true,stage:copy(stage),state};
}
