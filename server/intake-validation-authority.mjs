// Derived metadata generations at the shared store boundary, including native
// operator/direct transactions. They grant no access and move no source data.
export const intakeSecurityKey=Object.freeze({pk:'INTAKE_VALIDATION_SECURITY',sk:'PROFILE'});
export const intakeAccountKey=accountId=>({pk:'ACCOUNT#'+accountId,sk:'INTAKE_SOURCE_SET'});
const changed=operation=>Boolean(operation.put||operation.delete);
const row=(pk,sk,value,revision)=>({pk,sk,value,revision});
const projectAuthority=value=>JSON.stringify(value?Object.fromEntries(['status','account_id','workspace_id','owner_user_id','owner_id','owner_type','resource','restricted','institution_research_sharing','public_source_access'].map(key=>[key,value[key]??null])):null);
export function intakeAuthorityRevision(current,key){
 if(!current)return 0;
 const accountId=key.sk==='INTAKE_SOURCE_SET'?key.pk.slice(8):null,kind=accountId?'intake_account_source_generation':'intake_security_generation';
 if(current.pk!==key.pk||current.sk!==key.sk||!Number.isSafeInteger(current.revision)||current.revision<1||current.value?.schemaVersion!==1||current.value.generation!==current.revision||current.value.object_type!==kind||accountId&&current.value.accountId!==accountId||!accountId&&current.value.accountId!==undefined)throw Object.assign(Error('The intake validation generation needs reconciliation.'),{statusCode:409});
 return current.revision;
}

export async function prepareIntakeValidationAuthorityTransaction(input,{get}={}){
 const operations=[...input],accounts=new Set(),cache=new Map();let security=false;
 const profile=async pk=>{if(!cache.has(pk)){const pending=operations.find(operation=>operation.pk===pk&&operation.sk==='PROFILE'&&operation.put)?.put;cache.set(pk,{previous:await get(pk,'PROFILE'),pending});}return cache.get(pk);};
 const retain=value=>{if(typeof value?.account_id==='string')accounts.add(value.account_id);const association=value?.document_project_association;if(typeof association?.accountId==='string')accounts.add(association.accountId);};
 for(const operation of input.filter(changed)){
  const {pk,sk}=operation;
  if(pk===intakeSecurityKey.pk&&sk===intakeSecurityKey.sk||pk.startsWith('ACCOUNT#')&&sk==='INTAKE_SOURCE_SET')throw Object.assign(Error('Intake validation generations are derived at the transaction boundary.'),{statusCode:409});
  if(/^PROJECT#/.test(pk)&&(['PROFILE','SOURCE_AUTHORITY_SET','GRANT_SET'].includes(sk)||['GRANT#','ARTIFACT#','ASSOCIATED_ARTIFACT#'].some(prefix=>sk.startsWith(prefix)))||/^DOCUMENT#/.test(pk)&&['PROFILE','SOURCE_SCOPE','GRANT_SET'].includes(sk)||/^DOCUMENT#/.test(pk)&&sk.startsWith('GRANT#')){
   retain(operation.put?.value);const selected=await profile(pk);retain(selected.previous?.value);retain(selected.pending?.value);
   if(sk==='GRANT_SET'||sk.startsWith('GRANT#'))security=true;
   if(pk.startsWith('PROJECT#')&&sk==='PROFILE'&&projectAuthority(selected.previous?.value)!==projectAuthority(selected.pending?.value))security=true;
  }
  if(/^ENGAGEMENT#/.test(pk)||pk.startsWith('PROJECT#')&&/CASE.*SOURCE|SOURCE.*CASE/.test(sk))security=true;
  if(/^ACCOUNT#/.test(pk)&&(sk==='PROFILE'||sk.startsWith('MEMBER#'))){accounts.add(pk.slice(8));security=true;}
  if(/^WORKSPACE#/.test(pk)&&(['PROFILE','PROJECT_COUNTER','TEAM_SET','MEMBER_SET','ENTITLEMENT'].includes(sk)||['PROJECT#','MEMBER#','GUEST#','TEAM#'].some(prefix=>sk.startsWith(prefix)))){
   const selected=await profile(pk);retain(selected.previous?.value);retain(selected.pending?.value);
   if(sk!=='PROJECT_COUNTER'&&!sk.startsWith('PROJECT#'))security=true;
  }
  if(/^TEAM#/.test(pk)&&(['PROFILE','MEMBER_SET'].includes(sk)||['MEMBER#','RESOURCE#'].some(prefix=>sk.startsWith(prefix))))security=true;
  if(/^USER#/.test(pk)&&sk.startsWith('RESOURCE#project#'))security=true;
 }
 const advance=async(key,accountId)=>{
  const current=await get(key.pk,key.sk),revision=intakeAuthorityRevision(current,key)+1;
  if(!Number.isSafeInteger(revision)||revision<1)throw Object.assign(Error('The intake validation generation needs reconciliation.'),{statusCode:409});
  const existing=operations.find(operation=>operation.pk===key.pk&&operation.sk===key.sk);
  if(existing&&(existing.put||existing.delete||existing.expected!==(current?.revision??null)))throw Object.assign(Error('Intake validation generations are maintained by the transaction boundary.'),{statusCode:409});
  const put=row(key.pk,key.sk,{schemaVersion:1,generation:revision,...(accountId?{accountId}:{}),object_type:accountId?'intake_account_source_generation':'intake_security_generation'},revision);
  if(existing)existing.put=put;else operations.push({...key,expected:current?.revision??null,put});
 };
 for(const accountId of [...accounts].sort())await advance(intakeAccountKey(accountId),accountId);
 if(security)await advance(intakeSecurityKey);
 if(operations.length>100)throw Object.assign(Error('The intake authority generations exceed the transaction limit.'),{statusCode:413});
 return operations;
}
