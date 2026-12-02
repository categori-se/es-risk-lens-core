import {wbgPublicEdition} from './portfolio-open-editions.js';
import {validateAccountContext} from './account-context-config.js';
export const portfolioSourceIds=Object.freeze(['ibrd','ida','world-bank','ifc','miga','icsid','dfc']);
export const openPortfolioPacks=Object.freeze([
 {id:'wbg-public',title:'World Bank Group public sources',editionId:wbgPublicEdition,sourceIds:['ibrd','ida','world-bank','ifc','miga','icsid'],endpoints:[{title:'World Bank projects',url:'https://search.worldbank.org/api/v2/projects?format=json'},{title:'IBRD',url:'https://financesone.worldbank.org/d/DS00047'},{title:'IDA',url:'https://financesone.worldbank.org/d/DS00001'},{title:'IFC',url:'https://financesone.worldbank.org/ifc-investment-services-projects/DS00499'},{title:'MIGA',url:'https://financesone.worldbank.org/miga-issued-projects/DS00988'},{title:'ICSID',url:'https://icsid.worldbank.org/cases/case-database'}]},
 {id:'adb-public',title:'Asian Development Bank public sources',editionId:'adb-source-definition-2026-11-20',sourceIds:[],endpoints:[{title:'ADB sovereign projects',url:'https://data.adb.org/dataset/adb-sovereign-projects'},{title:'ADB nonsovereign products',url:'https://data.adb.org/dataset/adb-nonsovereign-products'}],note:'Source definition only. No ADB transaction snapshot has been loaded; import reviewed records separately.'}
]);
const fail=(status,message)=>{const e=Error(message);e.statusCode=status;throw e;};
const id=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(value)?value:fail(400,'Choose an exact account or edition identifier.');
export function validatePortfolioConfiguration(input,accountId){
 if(!input||typeof input.title!=='string'||!input.title.trim()||input.title.length>200||!Array.isArray(input.sourceIds)||input.sourceIds.some(x=>!portfolioSourceIds.includes(x)))fail(400,'Record a portfolio title and known source definitions.');
 const result={title:input.title.trim(),sourceIds:[...new Set(input.sourceIds)]};
 if(input.profile)result.profile=validateAccountContext(input.profile,{accountId});
 if(!result.sourceIds.length&&!result.profile)fail(400,'Choose a source definition or provide reviewed portfolio records.');
 if(new TextEncoder().encode(JSON.stringify(result)).byteLength>150000)fail(413,'Use a smaller account edition (up to 150 KB); larger source editions need managed storage.');
 return result;
}
export const emptyPortfolioState=accountId=>({accountId,revision:0,enabled:false,editionId:null,policy:{visibility:'private',allowedAccountIds:[]},imports:[],requests:[],sent:[],grants:[]});
/** Authority and atomic commit are supplied by the owning service. Browser
 * preview adapters reuse the rules but are never hosted authorization. */
export function createPortfolioContextSharing({authorize,load,edition,commit,newId,now=()=>new Date().toISOString()}){
 const readState=async(accountId)=>structuredClone(await load(id(accountId))||emptyPortfolioState(accountId));
 const owner=async(accountId)=>{const a=await authorize(id(accountId),true);if(!a?.owner)fail(403,'Only an account owner or co-owner can change portfolio configuration or sharing.');return a;};
 const allowed=(source,target,editionId)=>source.enabled===true&&(source.policy.visibility==='open'||source.policy.visibility==='request'&&(!source.policy.allowedAccountIds.length||source.policy.allowedAccountIds.includes(target))&&source.grants.some(g=>g.targetAccountId===target&&g.editionId===editionId&&g.status==='active'));
 async function projection(state,authority){
  const own=state.editionId?await edition(state.accountId,state.editionId):null;
  const imports=[];
  for(const item of state.imports){
   if(item.kind==='public-source'){const pack=openPortfolioPacks.find(p=>p.id===item.packId&&p.editionId===item.editionId);if(pack)imports.push({...item,status:'active',configuration:{title:pack.title,sourceIds:pack.sourceIds},endpoints:pack.endpoints,note:pack.note});else imports.push({...item,status:'unavailable'});continue;}
   const source=await readState(item.sourceAccountId);
   if(!allowed(source,state.accountId,item.editionId)){imports.push({id:item.id,kind:item.kind,sourceAccountId:item.sourceAccountId,editionId:item.editionId,status:'unavailable'});continue;}
   const shared=await edition(item.sourceAccountId,item.editionId);imports.push({...item,status:shared?'active':'unavailable',...(shared?{configuration:shared.configuration}: {})});
  }
  const sent=[];
  if(authority.owner)for(const item of state.sent){const source=await readState(item.sourceAccountId),request=source.requests.find(r=>r.id===item.requestId&&r.targetAccountId===state.accountId);sent.push({...item,status:request?.status||'unavailable',canImport:!!request&&allowed(source,state.accountId,request.editionId),editionId:request?.editionId});}
  return {accountId:state.accountId,revision:state.revision,enabled:state.enabled===true,owner:authority.owner,edition:own,imports,...(authority.owner?{policy:state.policy,requests:state.requests,sent}: {})};
 }
 async function read(accountId){const a=await authorize(id(accountId),false);return projection(await readState(accountId),a);}
 async function command(accountId,input){
  const a=await owner(accountId),state=await readState(accountId),op=input?.operation;
  if(input.expectedRevision!==state.revision)fail(409,'This portfolio changed. Refresh before applying this operation.');
  const next=structuredClone(state),writes=[],editions=[];let result;
  if(op==='enable'){if(typeof input.enabled!=='boolean')fail(400,'Choose whether portfolio overview is enabled.');next.enabled=input.enabled;}else if(op==='configure'){
   const configuration=validatePortfolioConfiguration(input.configuration,accountId);if(state.editionId){const previous=await edition(accountId,state.editionId);if(JSON.stringify(previous?.configuration)===JSON.stringify(configuration)){await commit([],[]);return read(accountId);}}const editionId=id(newId());
   next.editionId=editionId;editions.push({accountId,editionId,configuration,previousEditionId:state.editionId,createdAt:now(),createdBy:a.actorId});
  }else if(op==='policy'){
   if(!['private','request','open'].includes(input.visibility)||!Array.isArray(input.allowedAccountIds)||input.allowedAccountIds.length>50)fail(400,'Choose private, request-only or open sharing, with at most 50 receiving accounts.');
   if(input.visibility!=='private'&&!state.editionId)fail(409,'Configure an edition before enabling sharing.');
   next.policy={visibility:input.visibility,allowedAccountIds:[...new Set(input.allowedAccountIds.map(id))]};
   if(input.visibility==='private')for(const grant of next.grants)grant.status='revoked';
  }else if(op==='request'){
   const source=await readState(input.sourceAccountId);
   if(source.accountId===accountId||!source.enabled||source.policy.visibility!=='request'||!source.editionId||source.policy.allowedAccountIds.length&&!source.policy.allowedAccountIds.includes(accountId))fail(404,'No requestable portfolio is available for this account.');
   if(source.requests.length>=20||next.sent.length>=8)fail(409,'Review existing portfolio requests before adding more.');
   const existing=source.requests.find(r=>r.targetAccountId===accountId&&r.editionId===source.editionId&&['pending','approved'].includes(r.status));
   if(existing)return read(accountId);
   const request={id:id(newId()),targetAccountId:accountId,editionId:source.editionId,status:'pending',requestedAt:now(),requestedBy:a.actorId};
   source.requests.push(request);writes.push({before:source.revision,state:{...source,revision:source.revision+1}});next.sent.push({requestId:request.id,sourceAccountId:source.accountId});
  }else if(op==='decide'||op==='revoke'){
   const request=next.requests.find(r=>r.id===input.requestId);if(!request)fail(404,'Portfolio request not found.');
   if(op==='revoke'){request.status='revoked';for(const g of next.grants)if(g.requestId===request.id)g.status='revoked';}
   else{if(request.status!=='pending'||typeof input.approve!=='boolean')fail(409,'Choose a pending request.');request.status=input.approve?'approved':'declined';if(input.approve){if(next.policy.visibility!=='request'||next.policy.allowedAccountIds.length&&!next.policy.allowedAccountIds.includes(request.targetAccountId))fail(403,'Current sharing rules do not allow this receiving account.');next.grants.push({requestId:request.id,targetAccountId:request.targetAccountId,editionId:request.editionId,status:'active',approvedAt:now(),approvedBy:a.actorId});}}
  }else if(op==='import'||op==='import-public'){
   if(next.imports.length>=8)fail(409,'Remove an unused comparison before adding another.');let item;
   if(op==='import-public'){const pack=openPortfolioPacks.find(p=>p.id===input.packId);if(!pack)fail(404,'Open source definition not found.');item={kind:'public-source',packId:pack.id,editionId:pack.editionId};}
   else{const source=await readState(input.sourceAccountId);if(source.accountId===accountId||!allowed(source,accountId,id(input.editionId)))fail(403,'This exact source edition is not shared with the receiving account.');if(!await edition(source.accountId,input.editionId))fail(404,'Source edition unavailable.');item={kind:'account-reference',sourceAccountId:source.accountId,editionId:input.editionId};}
   if(next.imports.some(i=>i.kind===item.kind&&i.packId===item.packId&&i.sourceAccountId===item.sourceAccountId&&i.editionId===item.editionId))return read(accountId);
   next.imports.push({...item,id:id(newId()),importedAt:now(),importedBy:a.actorId});
  }else if(op==='remove-import'){const before=next.imports.length;next.imports=next.imports.filter(i=>i.id!==input.importId);if(before===next.imports.length)fail(404,'Imported comparison not found.');}
  else fail(400,'Choose a supported portfolio operation.');
  next.revision++;writes.push({before:state.revision,state:next});await commit(writes,editions);return read(accountId);
 }
 return {read,command};
}
