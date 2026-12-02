import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {chmodSync,existsSync,lstatSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {privateStorageDirectory} from './private-storage-path.mjs';
import {normalizeEsAiScope,esAiScopeKey} from './es-ai-knowledge.mjs';
import {evaluateCorpusModel,CORPUS_MODEL_TASKS} from './corpus-model-service.mjs';
import {validateEsAiOutput} from '../src/lib/es-ai-contracts.js';
import {stableJson} from '../src/lib/engagement-domain.js';

const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const hash=value=>createHash('sha256').update(stableJson(value)).digest('hex');
const clone=value=>structuredClone(value),maximumBytes=512*1024;
const key=scope=>{const selected=normalizeEsAiScope(scope);return hash({scope:esAiScopeKey(selected),actorId:selected.actorId});};
const summary=record=>({id:record.id,purpose:'evaluation_only',taskId:record.taskId,status:record.status,startedAt:record.startedAt,route:record.route,origin:record.origin,qualificationCreated:false,professionalApproval:false});
async function check(authorize,scope,record,stage){
  if(typeof authorize!=='function'||await authorize({stage,scope,passages:record.passages||[]})!==true)fail('Current exact-source evaluation history authorization was denied.',403);
}
/** Owner-local proposal history; no production route or professional approval.
 * Originals stay in their existing source store. This bounded database retains
 * exact quoted passages and evaluation records, never model weights or keys. */
export function createCorpusLocalEvaluationHistory({directory}={}){
  const root=privateStorageDirectory(directory),path=join(root,'corpus-local-evaluations.sqlite');
  mkdirSync(root,{recursive:true,mode:0o700});
  if(existsSync(path)){const file=lstatSync(path);if(!file.isFile()||file.isSymbolicLink()||file.nlink!==1||file.uid!==process.getuid?.())fail('Use a privately owned regular evaluation database.',409);}
  const db=new DatabaseSync(path);chmodSync(path,0o600);
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA cache_size=-512; PRAGMA max_page_count=2048; CREATE TABLE IF NOT EXISTS evaluations(id TEXT PRIMARY KEY,scope_key TEXT NOT NULL,started_at TEXT NOT NULL,record TEXT NOT NULL)');
  function save(record){
    const serialized=JSON.stringify(record);if(Buffer.byteLength(serialized)>maximumBytes)fail('The local evaluation record exceeds its bounded history size.',413);
    const scopeKey=key(record.scope);db.exec('BEGIN IMMEDIATE');
    try{
      if(db.prepare('SELECT count(*) AS n FROM evaluations WHERE scope_key=?').get(scopeKey).n>=100||db.prepare('SELECT count(*) AS n FROM evaluations').get().n>=1000)fail('The bounded local evaluation history is full; export selected proposals before starting another evaluation.',413);
      db.prepare('INSERT INTO evaluations(id,scope_key,started_at,record) VALUES(?,?,?,?)').run(record.id,scopeKey,record.startedAt,serialized);db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return clone(record);
  }
  async function open({scope,id,authorize}={}){
    if(typeof id!=='string'||!/^eval-[0-9a-f-]{36}$/.test(id))fail('Select an exact local evaluation identifier.');
    const row=db.prepare('SELECT record FROM evaluations WHERE id=? AND scope_key=?').get(id,key(scope));if(!row)fail('This local evaluation is outside the selected source context.',404);
    const record=JSON.parse(row.record);await check(authorize,scope,record,'local-evaluation-open');return record;
  }
  return {
    async run({route,scope,passages,question,authorize,adapters,coverage}={}){
      const selectedScope=normalizeEsAiScope(scope);let retained;
      const result=await evaluateCorpusModel({route,scope:selectedScope,taskId:'metadata_extraction',passages,question,authorize,adapters,maxMilliseconds:75000,maxOutputTokens:1000,persistRun:async record=>{
        const proposal={...record,id:`eval-${randomUUID()}`,scope:selectedScope,passages:clone(passages),coverage:clone(coverage||null),origin:'observed_local_evaluation',professionalApproval:false,qualificationCreated:false};
        await check(authorize,selectedScope,proposal,'local-evaluation-save');retained=save(proposal);
      }});
      if(!retained)fail('The local evaluation did not produce a retained proposal history record.',409);return {...retained,status:result.status};
    },
    async list({scope,authorize}={}){
      const records=db.prepare('SELECT record FROM evaluations WHERE scope_key=? ORDER BY started_at DESC LIMIT 100').all(key(scope)),result=[];
      for(const row of records){const record=JSON.parse(row.record);try{await check(authorize,scope,record,'local-evaluation-list');result.push(summary(record));}catch(error){if(error.status!==403)throw error;}}
      return result;
    },
    open,
    async exportRecord({scope,id,authorize,projectPackage}={}){
      const record=await open({scope,id,authorize}),membership={format:'esia-corpus-local-evaluation',schemaVersion:1,scope:record.scope,record,projectPackage:projectPackage||null,professionalAcceptance:false,qualificationCreated:false};
      if(Buffer.byteLength(JSON.stringify(membership))>8*1024**2)fail('This portable evaluation exceeds the eight MiB export bound; use the project source backup separately.',413);
      await check(authorize,scope,record,'local-evaluation-export');return {...membership,sha256:hash(membership)};
    },
    async restore({scope,bundle,authorize,verifyPassages}={}){
      if(!bundle||bundle.format!=='esia-corpus-local-evaluation'||bundle.schemaVersion!==1||typeof bundle.sha256!=='string')fail('Import a bounded local evaluation export.');
      const {sha256,...membership}=bundle;if(Buffer.byteLength(JSON.stringify(bundle))>8*1024**2||hash(membership)!==sha256)fail('The portable local evaluation membership hash differs.',422);
      const original=bundle.record;if(!original||original.purpose!=='evaluation_only'||original.taskId!=='metadata_extraction'||original.route?.provider!=='local'||key(original.scope)!==key(scope)||!Array.isArray(original.passages)||!/^eval-[0-9a-f-]{36}$/.test(original.id||''))fail('Restore the evaluation into its exact source/actor context.',403);
      if(original.output&&!validateEsAiOutput(original.output,{skill:CORPUS_MODEL_TASKS.metadata_extraction,passages:original.passages,requirements:[]}).valid)fail('The imported proposal citations differ from their exact retained passages.',422);
      await check(authorize,scope,original,'local-evaluation-restore');
      if(typeof verifyPassages!=='function'||await verifyPassages({scope,passages:clone(original.passages)})!==true)fail('Verify imported passage identities and exact quotes against current retained original extraction before restoring.',403);
      const record={...clone(original),origin:'imported_unverified_evaluation',inference:'imported_unverified',actualInferenceAttempted:false,importedInferenceClaim:{inference:original.inference||null,actualInferenceAttempted:original.actualInferenceAttempted===true},restoredFromSha256:sha256,professionalApproval:false,qualificationCreated:false};
      const prior=db.prepare('SELECT scope_key,record FROM evaluations WHERE id=?').get(record.id);
      if(prior){const existing=JSON.parse(prior.record);if(prior.scope_key!==key(scope)||![hash(original),hash(record)].includes(hash(existing)))fail('This evaluation identifier already has different retained membership or provenance; preserve the existing record.',409);await check(authorize,scope,existing,'local-evaluation-restore-existing');return existing;}
      return save(record);
    },
    close(){db.close();}
  };
}
