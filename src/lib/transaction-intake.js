/** Client-side workflow helpers. The native service rechecks every authority. */
export const transactionInstitutions=Object.freeze(['adb','ifc']);
const credentialParameter=/^(?:access[_-]?token|id[_-]?token|refresh[_-]?token|oauth[_-]?token|security[_-]?token|token|auth|authorization|authorization[_-]?code|code|bearer|jwt|api[_-]?key|auth[_-]?key|key|password|passwd|secret|client[_-]?secret|session(?:id|[_-]id|[_-]token)?|sid|signature|sig|credential|credentials|x-amz-.+|x-goog-.+|awsaccesskeyid|googleaccessid|key-pair-id|policy|rlkey|resourcekey)$/i;
export function intakeUrlContainsCredentials(value){
 try{const url=new URL(value);return Boolean(url.username||url.password||[...url.searchParams.keys()].some(key=>credentialParameter.test(key.replace(/\[\d*\]$/,'').replace(/[.\s]/g,'-')))||/token|password|secret|signature|credential/i.test(url.hash));}catch{return false;}
}
export function publicIntakeRecordUrl(value){
 let url;try{url=new URL(String(value||'').trim());}catch{throw Error('Use a complete public HTTPS source URL.');}
 if(url.protocol!=='https:'||url.port||intakeUrlContainsCredentials(url.href)||url.href.length>2048)throw Error('Use a stable public HTTPS source URL without credentials or signing parameters.');
 return url.href;
}
export function transactionIntakeAccounts(context){
 const actor=context.user?.user_id||context.actorId;
 return (context.accounts||[]).filter(account=>account.status==='active'&&transactionInstitutions.includes(account.institution_reference_id)&&account.owner_user_id===actor);
}
export function transactionSourceUrl(value,institution){
 const source=String(value||'').trim();if(!transactionInstitutions.includes(institution))throw Error('Choose an ADB or IFC account.');
 const raw=source.replace(new RegExp('^'+institution+':','i'),'');
 if(institution==='adb'&&/^\d{4,8}-\d{3}$/.test(raw))return `https://www.adb.org/projects/${raw}/main`;
 if(institution==='ifc'&&/^\d{1,12}$/.test(raw))return `https://disclosures.ifc.org/project-detail/ESRS/${raw}`;
 let url;try{url=new URL(source);}catch{throw Error('Enter an official project URL or transaction identifier.');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash)throw Error('Use a public HTTPS project URL without credentials or query parameters.');
 if(institution==='adb'&&/^(?:www\.)?adb\.org$/i.test(url.hostname)&&/^\/projects\/\d{4,8}-\d{3}(?:\/(?:main|project|documents|news|tenders))?\/?$/.test(url.pathname))return url.href;
 if(institution==='ifc'&&/^disclosures\.ifc\.org$/i.test(url.hostname)&&/^\/project-detail\/(?:SII|ESRS|SPI|ED)\/\d{1,12}(?:\/[a-zA-Z0-9_%.-]+)?\/?$/.test(url.pathname))return url.href;
 throw Error('Use the official project page for the selected institution.');
}
export function transactionRequestId(cryptoImpl=globalThis.crypto){
 if(typeof cryptoImpl?.randomUUID!=='function')throw Error('A secure request identifier is unavailable. Reload this page.');
 return 'intake_'+cryptoImpl.randomUUID();
}
export function transactionIntakeSummary(value){
 const intake=value?.intake||value||{};return {id:intake.id,revision:intake.revision,status:intake.status,accountId:intake.accountId,institutionId:intake.institutionId,externalTransactionId:intake.externalTransactionId,projectId:intake.projectId,entityId:intake.entityId,coverage:intake.coverage,counts:intake.counts,records_total:intake.records_total,records_next_offset:intake.records_next_offset,...(value?.progress?{progress:value.progress}:{})};
}
