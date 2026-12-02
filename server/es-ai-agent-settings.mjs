import {createHash,randomUUID} from 'node:crypto';
import {chmodSync,closeSync,constants,existsSync,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {dirname,join,parse,resolve,sep} from 'node:path';
import {ES_AI_ASSISTANT_PROFILES,ES_AI_EXECUTION_PROFILES} from '../src/lib/es-ai-contracts.js';
import {ES_AI_SKILLS} from '../src/lib/es-ai-skills.js';
import {normalizeEsAiRoute} from './es-ai-gateway.mjs';
import {esAiProviderConfiguration} from './es-ai-providers.mjs';
import {privateStorageDirectory} from './private-storage-path.mjs';

const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const clone=value=>structuredClone(value);
const canonical=value=>Array.isArray(value)?`[${value.map(item=>canonical(item)??'null').join(',')}]`:plain(value)?`{${Object.keys(value).filter(key=>value[key]!==undefined).sort().map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`:JSON.stringify(value);
const hash=value=>createHash('sha256').update(canonical(value)).digest('hex');
const identity=(value,label,{empty=false}={})=>{if(typeof value!=='string'||!(empty&&value==='')&&!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(value))fail(`${label} must be an exact identifier.`);return value;};
const keys=(value,allowed,label)=>{if(!plain(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail(`${label} contains unsupported fields. Store credentials only in the private credential vault.`);};
const safeText=(value,label,max=8000)=>{if(typeof value!=='string'||value.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))fail(`${label} must be plain text of at most ${max} characters.`);if(/\b(?:sk-[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|Bearer\s+[A-Za-z0-9_.~+\/-]{20,})\b/.test(value))fail('Settings cannot contain provider credentials. Use the private credential vault.');return value;};
const scopeOf=value=>{if(!plain(value))fail('Choose an exact settings scope.');return {accountId:identity(value.accountId,'Account'),projectId:identity(value.projectId,'Project')};};
const agentIds=ES_AI_ASSISTANT_PROFILES.map(profile=>profile.id),skillIds=['conversation',...ES_AI_SKILLS.map(skill=>skill.id)],executionIds=ES_AI_EXECUTION_PROFILES.map(profile=>profile.id);
const agentId=id=>{if(!agentIds.includes(id))fail('Choose a registered assistant profile.');return id;};
export const esAiAgentSettingsLimits=Object.freeze({bytes:1024*1024,projects:1000,instructions:8000,routes:100});

// These are owner-local settings. They confer no source, provider or approval authority.
function defaults(id){return {id,routeId:'',executionProfile:'local-only',skillId:'conversation',instructions:''};}
function agent(value,{partial=false}={}){
  keys(value,['id','routeId','executionProfile','skillId','instructions'],'Agent settings');agentId(value.id);
  const result=partial?{id:value.id}:defaults(value.id);
  if(value.routeId!==undefined)result.routeId=identity(value.routeId,'Route',{empty:true});
  if(value.executionProfile!==undefined){if(!executionIds.includes(value.executionProfile))fail('Choose a supported execution profile.');result.executionProfile=value.executionProfile;}
  if(value.skillId!==undefined){if(!skillIds.includes(value.skillId))fail('Choose a registered task skill.');result.skillId=value.skillId;}
  if(value.instructions!==undefined)result.instructions=safeText(value.instructions,'Additional instructions');
  return result;
}
function safeDirectory(value){
  if(typeof value!=='string'||!value||value.includes('\0'))fail('A private AI settings directory is required.');
  const path=resolve(value),root=parse(path).root;let cursor=root;
  for(const component of path.slice(root.length).split(sep).filter(Boolean)){
    cursor=join(cursor,component);
    if(existsSync(cursor)){const stat=lstatSync(cursor);if(stat.isSymbolicLink()||!stat.isDirectory())fail('AI settings require ordinary directories without symbolic links.',409);}
  }
  if(privateStorageDirectory(path)!==path)fail('AI settings require an exact private storage path.',409);
  mkdirSync(path,{recursive:true,mode:0o700});chmodSync(path,0o700);return path;
}
function readJson(path,fallback,maxBytes,{legacyPermissions=false}={}){
  if(!existsSync(path))return clone(fallback);
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const stat=fstatSync(fd);if(!stat.isFile()||stat.nlink!==1||!legacyPermissions&&(stat.mode&0o077)!==0||stat.size>maxBytes)fail('AI settings must be bounded private regular files without shared links.',409);let result;try{result=JSON.parse(readFileSync(fd,'utf8'));}catch{fail('AI settings contain invalid JSON; preserve the file for recovery.',409);}if(!plain(result))fail('AI settings require a JSON object.',409);return result;}finally{closeSync(fd);}
}
function commit(path,payload,maxBytes){
  const bytes=Buffer.from(JSON.stringify(payload,null,2)+'\n');if(bytes.length>maxBytes)fail('AI settings exceed their storage bound.',413);
  const pending=join(dirname(path),`.settings-${randomUUID()}.json`);let fd;
  try{fd=openSync(pending,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);writeFileSync(fd,bytes);fsyncSync(fd);closeSync(fd);fd=undefined;renameSync(pending,path);const directoryFd=openSync(dirname(path),constants.O_RDONLY);try{fsyncSync(directoryFd);}finally{closeSync(directoryFd);}}
  finally{if(fd!==undefined)closeSync(fd);if(existsSync(pending))unlinkSync(pending);}
}
function locked(path,work){let fd;try{fd=openSync(path+'.lock',constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);}catch(error){if(error.code==='EEXIST')fail('AI settings are being changed by another process. Reload and retry.',409);throw error;}try{return work();}finally{closeSync(fd);unlinkSync(path+'.lock');}}
function revision(expected,current){if(expected!==current)fail('AI settings changed. Reload the current revision before saving.',409);}

export function createEsAiAgentSettings({directory}={}){
  const root=safeDirectory(directory),path=join(root,'agent-settings.json');
  function load(){
    const state=readJson(path,{schemaVersion:1,projects:[]},esAiAgentSettingsLimits.bytes);keys(state,['schemaVersion','projects'],'Agent settings file');
    if(state.schemaVersion!==1||!Array.isArray(state.projects)||state.projects.length>esAiAgentSettingsLimits.projects)fail('The agent settings schema or project bound is invalid.',409);
    const seen=new Set();for(const record of state.projects){keys(record,['accountId','projectId','revision','defaultAssistantProfileId','agents'],'Project agent settings');const scope=scopeOf(record),key=hash(scope);if(seen.has(key)||!Number.isSafeInteger(record.revision)||record.revision<0||!Array.isArray(record.agents)||record.agents.length>agentIds.length)fail('Project agent settings have invalid identities or revisions.',409);seen.add(key);agentId(record.defaultAssistantProfileId);const ids=new Set();for(const value of record.agents){agent(value);if(ids.has(value.id))fail('Agent settings contain duplicate profiles.',409);ids.add(value.id);}}
    return state;
  }
  const find=(state,scope)=>state.projects.find(record=>record.accountId===scope.accountId&&record.projectId===scope.projectId);
  function view(scope,record){return {...scope,revision:record?.revision||0,defaultAssistantProfileId:record?.defaultAssistantProfileId||'project-assistant',agents:agentIds.map(id=>({...defaults(id),...record?.agents.find(value=>value.id===id)})),limits:{instructions:esAiAgentSettingsLimits.instructions},authority:'preferences_only'};}
  function mutate(scopeValue,body,reset=false,dryRun=false){
    const scope=scopeOf(scopeValue);keys(body,reset?['expectedRevision','id']:['expectedRevision','agent','defaultAssistantProfileId'],'Agent settings update');
    const patch=reset?defaults(agentId(body.id)):agent(body.agent,{partial:true});if(body.defaultAssistantProfileId!==undefined)agentId(body.defaultAssistantProfileId);
    const work=()=>{const state=load();let record=find(state,scope);revision(body.expectedRevision,record?.revision||0);if(!record){if(state.projects.length>=esAiAgentSettingsLimits.projects)fail('The project agent settings limit is reached.',413);record={...scope,revision:0,defaultAssistantProfileId:'project-assistant',agents:[]};state.projects.push(record);}const existing=record.agents.find(value=>value.id===patch.id),updated={...defaults(patch.id),...existing,...patch};record.agents=record.agents.filter(value=>value.id!==patch.id);record.agents.push(updated);record.revision++;if(body.defaultAssistantProfileId!==undefined)record.defaultAssistantProfileId=body.defaultAssistantProfileId;if(!dryRun)commit(path,state,esAiAgentSettingsLimits.bytes);return {...view(scope,record),...(dryRun?{dryRun:true}:{})};};return dryRun?work():locked(path,work);
  }
  return Object.freeze({describe(scope){const selected=scopeOf(scope);return view(selected,find(load(),selected));},save:(scope,body)=>mutate(scope,body),reset:(scope,body)=>mutate(scope,body,true),validate:(scope,body,{reset=false}={})=>mutate(scope,body,reset,true)});
}

const routeKeys=['id','revision','provider','model','name','description','modelDigest','modelRevision','weightSha256','tokenizerRevision','chatTemplateRevision','quantization','endpoint','protocol','approvedHosts','networkPolicy','enabled','processingBoundary','processingZone','billing','allowedSensitivities','capabilities','evaluation','limits','budgets','credentialRef','allowedScope','allowedProjectIds','pricing','enterpriseId','retention','accountId','region','profile'];
function noSecrets(value,depth=0){if(depth>24)fail('Route settings exceed the JSON depth bound.',413);if(plain(value)){for(const [key,item]of Object.entries(value)){if(/^(?:api[_-]?key|secret|token|password|headers|authorization|credentials?|__proto__|prototype|constructor)$/i.test(key))fail('Route settings cannot contain credentials or executable fields.');noSecrets(item,depth+1);}}else if(Array.isArray(value))value.forEach(item=>noSecrets(item,depth+1));else if(typeof value==='string')safeText(value,'Route text',40000);}
function validateRoute(value,{transport=true}={}){keys(value,routeKeys,'Model route');noSecrets(value);const route=normalizeEsAiRoute(value),configuration=esAiProviderConfiguration(route);if(transport&&!configuration.configured)fail(configuration.reason);return clone(route);}
const routeIdentity=value=>Object.fromEntries(Object.entries(value).filter(([key])=>!['revision','evaluation','name','description'].includes(key)));
export function createEsAiRouteSettings({directory,initialRoutes}={}){
  const root=safeDirectory(directory),path=join(root,'routes.json');let owned=false;
  if(initialRoutes!==undefined&&(!Array.isArray(initialRoutes)||initialRoutes.length>esAiAgentSettingsLimits.routes))fail('Supply a bounded model route registry.');
  function load(){
    const config=readJson(path,{routes:[]},128*1024,{legacyPermissions:true});noSecrets(config);
    if(initialRoutes!==undefined&&!owned)config.routes=clone(initialRoutes);
    if(!Array.isArray(config.routes)||config.routes.length>esAiAgentSettingsLimits.routes)fail('Supply a bounded model route registry.',409);
    const ids=new Set();for(const value of config.routes){validateRoute(value,{transport:false});if(ids.has(value.id))fail('Model route identities must be unique.',409);ids.add(value.id);}return config;
  }
  function description(config){return {revision:hash(config),routes:clone(config.routes)};}
  function change(input,{dryRun=false}={}){
    keys(input,['expectedRevision','route','routes'],'Model route update');if((input.route===undefined)===(input.routes===undefined))fail('Supply one route or a bounded route list.');const selected=input.routes||[input.route];if(!Array.isArray(selected)||!selected.length||selected.length>esAiAgentSettingsLimits.routes)fail('Supply a bounded nonempty route list.');
    const proposed=selected.map(value=>{if(!plain(value))fail('Each model route must be a JSON object.');return validateRoute({...value,revision:value.revision||'pending'});});if(new Set(proposed.map(value=>value.id)).size!==proposed.length)fail('Imported model route identities must be unique.');
    const work=()=>{const config=load();revision(input.expectedRevision,hash(config));for(const [index,value]of proposed.entries()){const at=config.routes.findIndex(route=>route.id===value.id),previous=at<0?undefined:config.routes[at];const changed=!previous||selected[index].revision!==undefined&&selected[index].revision!==previous.revision||hash(routeIdentity(validateRoute(previous,{transport:false})))!==hash(routeIdentity(value));const updated={...value,revision:changed?randomUUID():previous.revision,evaluation:changed?{id:'pending-local-review',status:'pending'}:clone(previous.evaluation||{id:'pending-local-review',status:'pending'})};if(at<0)config.routes.push(updated);else config.routes[at]=updated;}if(config.routes.length>esAiAgentSettingsLimits.routes)fail('The model route registry is full.',413);if(!dryRun){commit(path,config,128*1024);owned=true;}return {...description(config),...(dryRun?{dryRun:true}:{})};};
    return dryRun?work():locked(path,work);
  }
  return Object.freeze({describe(){return description(load());},read(){return description(load());},configuration(){return clone(load());},save:input=>change(input),validate:input=>change(input,{dryRun:true})});
}
