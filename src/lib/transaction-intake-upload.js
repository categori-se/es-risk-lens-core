import {uploadOriginal} from './original-upload.js';
import {normalizeTransactionIntakeUploadMetadata} from './original-upload-metadata.js';
import {publicIntakeRecordUrl} from './transaction-intake.js';

const safe=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(value)&&!value.includes('..');
const fail=message=>{throw Error(message);};

/** Uploads bytes through the existing native create/presign/PUT/finalize port.
 * The caller attaches its returned exact original through attach_original.
 * No capture allowlist, source permission, case boundary or entity is changed. */
export async function uploadTransactionIntakeOriginal({apiClient,file,binding,attempts=new Map(),assertCurrent,fetchImpl=globalThis.fetch,cryptoImpl=globalThis.crypto,signal,registrationId,timeoutMs=60000}={}){
 if(!binding||binding.confirmedPublicSource!==true)fail('Confirm that this file is the selected public source before uploading.');
 if(![binding.accountId,binding.projectId,binding.intakeId,binding.record?.id].every(safe)||!Number.isSafeInteger(binding.configurationRevision)||binding.configurationRevision<1)fail('Resume the exact current intake/project record before uploading.');
 if(typeof assertCurrent!=='function'||!apiClient||!['createArtifact','request','finalizeArtifact'].every(key=>typeof apiClient[key]==='function'))fail('Use the current authenticated native upload service.');
 if(!file||!Number.isSafeInteger(file.size)||file.size<1||file.size>25*1024**2||typeof file.name!=='string'||!file.name||file.name.length>180||/[\\/\x00-\x1f\x7f]/.test(file.name)||typeof file.arrayBuffer!=='function')fail('Choose a named original up to25MiB. Larger files need bounded source capture or an already retained manual original.');
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000||!(attempts instanceof Map))fail('Use a bounded manual upload with its retained attempt map.');
 if(typeof cryptoImpl?.randomUUID!=='function'||typeof cryptoImpl?.subtle?.digest!=='function'||typeof fetchImpl!=='function')fail('The current secure upload primitives are unavailable.');
 const scope={accountId:binding.accountId,projectId:binding.projectId,configurationRevision:binding.configurationRevision,intakeId:binding.intakeId,record:{id:binding.record.id,url:publicIntakeRecordUrl(binding.record.url),title:binding.record.title||file.name}},metadata=normalizeTransactionIntakeUploadMetadata({title:scope.record.title,description:'Owner-supplied public original for an observed intake record; source authority, authorship and processing rights remain unreviewed.',tags:[],sourceKind:'public_research',sourceUrl:scope.record.url,intakeId:scope.intakeId,sourceScope:'owner_reported_manual_source',manualSourceClaim:{schemaVersion:1,kind:'transaction_intake_original',accountId:scope.accountId,projectId:scope.projectId,recordId:scope.record.id,publicSourceConfirmed:true,reviewState:'unreviewed'},aiPermission:null,trainingPermission:null,redistributionPermission:null});
 const controller=new AbortController();let timer,expired=false,createdId=null,expectedSha=null;
 const abort=()=>controller.abort();if(signal?.aborted)controller.abort();else signal?.addEventListener('abort',abort,{once:true});
 const check=async()=>{if(controller.signal.aborted||expired)fail('The manual upload closed. Check the retained original before repeating the same attempt.');if(await assertCurrent(scope)===false)fail('The current intake or account changed.');if(controller.signal.aborted||expired)fail('The earlier manual upload context closed.');apiClient.assertCurrentSession?.();};
 const checkedArtifact=(artifact,{ready=false}={})=>{
  if(!artifact||artifact.project_id!==scope.projectId||artifact.account_id!==scope.accountId||!safe(artifact.artifact_id)||!Number.isSafeInteger(artifact.revision)||artifact.revision<1)fail('The upload receipt crossed its exact native project/account.');
  if(createdId&&artifact.artifact_id!==createdId)fail('The original receipt changed its registered document.');
  if(ready&&(artifact.status!=='active'||artifact.content_state!=='ready'||artifact.original?.sha256!==expectedSha||artifact.original?.size_bytes!==file.size||!artifact.original?.reference?.version_id||artifact.original.reference.version_id==='null'))fail('The upload has no exact ready native original version/hash receipt.');
  return artifact;
 };
 const wrapped={
  assertCurrentSession:()=>apiClient.assertCurrentSession?.(),
  createArtifact:async(body,options)=>{await check();if(body.project_id!==scope.projectId||body.configuration_revision!==scope.configurationRevision)fail('The manual source registration changed its project revision.');expectedSha=body.sha256;const result=await apiClient.createArtifact(body,{...options,signal:controller.signal});await check();checkedArtifact(result.artifact,{ready:result.artifact?.content_state==='ready'});createdId=result.artifact.artifact_id;return result;},
  request:async(path,options={})=>{await check();if(path!=='/api/uploads/presign'&&path!=='/api/projects/'+encodeURIComponent(scope.projectId))fail('Use only the existing scoped original upload protocol.');if(path==='/api/uploads/presign'&&options.body?.artifact_id!==createdId)fail('The private upload target changed its registered document.');const value=await apiClient.request(path,{...options,signal:controller.signal});await check();return value;},
  finalizeArtifact:async(artifactId,body,options)=>{await check();if(artifactId!==createdId)fail('Finalize only this registered original.');const result=await apiClient.finalizeArtifact(artifactId,body,{...options,signal:controller.signal});await check();checkedArtifact(result.artifact,{ready:true});return result;}
 };
 const crypto={randomUUID:()=>cryptoImpl.randomUUID(),subtle:{digest:async(...args)=>{await check();if(args[1]?.byteLength!==file.size)fail('The selected file bytes changed during upload.');const result=await cryptoImpl.subtle.digest(...args);await check();return result;}}},fetch=async(...args)=>{await check();const result=await fetchImpl(...args);await check();return result;};
 // Keep the same registration even if a final acknowledgement/context check is
 // ambiguous. A later explicit selection can reuse its already ready original.
 const retainedAttempts={get:key=>attempts.get(key),set:(key,value)=>attempts.set(key,value),delete:()=>false};
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;controller.abort();reject(Error('The manual upload timed out. Check its retained progress before repeating the same attempt.'));},timeoutMs);});
 try{return await Promise.race([(async()=>{await check();const artifact=await uploadOriginal({apiClient:wrapped,file,projectId:scope.projectId,configurationRevision:scope.configurationRevision,attempts:retainedAttempts,metadata,metadataProfile:'transaction_intake_manual_original',fetchImpl:fetch,cryptoImpl:crypto,registrationId,signal:controller.signal});await check();return checkedArtifact(artifact,{ready:true});})(),deadline]);}
 finally{clearTimeout(timer);controller.abort();signal?.removeEventListener('abort',abort);}
}
