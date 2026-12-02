import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {lstatSync} from 'node:fs';
import {join} from 'node:path';
import {privateStorageDirectory} from './private-storage-path.mjs';
import {appStylesheetId,appStylesheetLimits,appStylesheetText,validateAppStylesheet} from '../src/lib/app-stylesheets.js';

const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const hash=source=>createHash('sha256').update(source).digest('hex');
const stable=value=>Array.isArray(value)?`[${value.map(stable).join(',')}]`:value&&typeof value==='object'?`{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`:JSON.stringify(value);
const keys=(value,allowed)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail(400,'Use the exact stylesheet command fields.');};
const versionView=row=>({id:row.id,revision:row.version,sha256:row.sha256,sourceBytes:row.source_bytes??Buffer.byteLength(row.css),changeNote:row.change_note,actorId:row.actor_id,createdAt:row.created_at});

/** Owner-local account custody, using the existing workspace database. This
 * service creates no identity grants or public stylesheet/download endpoints. */
export function createLocalAppStylesheetStore({directory,accountId,custodyId=accountId,now=()=>new Date(),newId=randomUUID}={}){
 appStylesheetId(accountId,'Account');appStylesheetId(custodyId,'Custody');directory=privateStorageDirectory(directory);
 const path=join(directory,'workspace.sqlite');
 for(const suffix of ['','-wal','-shm']){
  try{const stat=lstatSync(path+suffix);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)fail(409,'App styles require ordinary account workspace files without shared links.');}catch(error){if(error.code!=='ENOENT'||!suffix)throw error;}
 }
 const db=new DatabaseSync(path);let closed=false;
 try{
  const schema=db.prepare("SELECT value FROM metadata WHERE key='schema_version'").get()?.value;if(!['1','2'].includes(schema))fail(409,'Use a supported existing account workspace for app styles.');
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
   CREATE TABLE IF NOT EXISTS app_style_custody (id INTEGER PRIMARY KEY CHECK(id=1),account_id TEXT NOT NULL,custody_id TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS app_style_apps (app_id TEXT PRIMARY KEY,revision INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS app_style_profiles (id TEXT PRIMARY KEY,app_id TEXT NOT NULL,name TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(app_id,name));
   CREATE TABLE IF NOT EXISTS app_style_versions (id TEXT PRIMARY KEY,profile_id TEXT NOT NULL REFERENCES app_style_profiles(id),version INTEGER NOT NULL,css TEXT NOT NULL,sha256 TEXT NOT NULL,change_note TEXT NOT NULL,actor_id TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(profile_id,version));
   CREATE TABLE IF NOT EXISTS app_style_events (app_id TEXT NOT NULL,revision INTEGER NOT NULL,json TEXT NOT NULL,PRIMARY KEY(app_id,revision));
   CREATE TABLE IF NOT EXISTS app_style_selection (app_id TEXT PRIMARY KEY,json TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS app_style_commands (request_id TEXT PRIMARY KEY,app_id TEXT NOT NULL,command_sha256 TEXT NOT NULL,response_json TEXT NOT NULL);`);
  const custody=db.prepare('SELECT account_id,custody_id FROM app_style_custody WHERE id=1').get();
  if(custody&&(custody.account_id!==accountId||custody.custody_id!==custodyId))fail(409,'These app styles belong to another account custody.');
  if(!custody)db.prepare('INSERT INTO app_style_custody(id,account_id,custody_id) VALUES(1,?,?)').run(accountId,custodyId);
 }catch(error){db.close();throw error;}
 const check=appId=>{if(closed)fail(409,'The app stylesheet store is closed.');return appStylesheetId(appId);};
 const revision=appId=>db.prepare('SELECT revision FROM app_style_apps WHERE app_id=?').get(appId)?.revision??0;
 const profile=(appId,profileId)=>{appStylesheetId(profileId,'Profile');const row=db.prepare('SELECT * FROM app_style_profiles WHERE id=? AND app_id=?').get(profileId,appId);if(!row)fail(404,'This stylesheet is unavailable in the selected account and app.');return row;};
 const version=(appId,profileId,versionId)=>{profile(appId,profileId);appStylesheetId(versionId,'Version');const row=db.prepare('SELECT * FROM app_style_versions WHERE id=? AND profile_id=?').get(versionId,profileId);if(!row)fail(404,'Choose a retained version of this exact stylesheet.');if(hash(row.css)!==row.sha256)fail(409,'Retained stylesheet source differs from its recorded SHA256.');return row;};
 const selected=appId=>{const pins=JSON.parse(db.prepare('SELECT json FROM app_style_selection WHERE app_id=?').get(appId)?.json??'[]');return pins.map(pin=>{const row=version(appId,pin.profileId,pin.versionId);return {...pin,name:profile(appId,pin.profileId).name,sha256:row.sha256};});};
 const list=appId=>{check(appId);return {accountId,appId,revision:revision(appId),selected:selected(appId),profiles:db.prepare('SELECT * FROM app_style_profiles WHERE app_id=? ORDER BY name,id').all(appId).map(row=>{const versions=db.prepare('SELECT id,version,sha256,length(CAST(css AS BLOB)) source_bytes,change_note,actor_id,created_at FROM app_style_versions WHERE profile_id=? ORDER BY version').all(row.id);return {id:row.id,name:row.name,createdAt:row.created_at,versions:versions.map(versionView)};}),history:db.prepare('SELECT json FROM app_style_events WHERE app_id=? ORDER BY revision').all(appId).map(row=>JSON.parse(row.json))};};
 function command(appId,input){
  check(appId);keys(input,['requestId','expectedRevision','operation','name','css','changeNote','profileId','sheets']);
  if(typeof input.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(input.requestId)||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)fail(400,'Use a request UUID and the exact app styles revision.');
  const fields={create:['name','css','changeNote'],version:['profileId','css','changeNote'],select:['sheets','changeNote'],disable:['changeNote']}[input.operation];if(!fields)fail(400,'Choose a supported app stylesheet operation.');keys(input,['requestId','expectedRevision','operation',...fields]);
  const commandHash=hash(stable(input));db.exec('BEGIN IMMEDIATE');
  try{
   const prior=db.prepare('SELECT * FROM app_style_commands WHERE request_id=?').get(input.requestId);
   if(prior){if(prior.app_id!==appId||prior.command_sha256!==commandHash)fail(409,'This stylesheet request identity already belongs to different work.');const result=JSON.parse(prior.response_json);db.exec('COMMIT');return result;}
   const before=revision(appId);if(before!==input.expectedRevision)fail(409,'These app styles changed. Refresh before saving; keep your draft for review.');if(before>=appStylesheetLimits.commands)fail(413,'This app reached its retained stylesheet history limit.');
   const at=now().toISOString(),changeNote=appStylesheetText(input.changeNote??'','Change note',2000,{empty:true});let detail={};
   if(['create','version'].includes(input.operation)){
    const css=validateAppStylesheet(input.css),name=input.operation==='create'?appStylesheetText(input.name,'Stylesheet name'):profile(appId,input.profileId).name;
    const profileId=input.operation==='create'?newId():input.profileId;
    if(input.operation==='create'){
     if(db.prepare('SELECT count(*) count FROM app_style_profiles WHERE app_id=?').get(appId).count>=appStylesheetLimits.profiles)fail(413,'Use at most twenty named stylesheets per app.');
     if(db.prepare('SELECT id FROM app_style_profiles WHERE app_id=? AND lower(name)=lower(?)').get(appId,name))fail(409,'Use a distinct stylesheet name within this app.');
     db.prepare('INSERT INTO app_style_profiles(id,app_id,name,created_at) VALUES(?,?,?,?)').run(profileId,appId,name,at);
    }
    const count=db.prepare('SELECT count(*) count FROM app_style_versions WHERE profile_id=?').get(profileId).count;
    if(count>=appStylesheetLimits.versions)fail(413,'This stylesheet reached its retained version limit.');
    const sourceBytes=db.prepare('SELECT coalesce(sum(length(CAST(v.css AS BLOB))),0) bytes FROM app_style_versions v JOIN app_style_profiles p ON p.id=v.profile_id WHERE p.app_id=?').get(appId).bytes;
    if(sourceBytes+Buffer.byteLength(css)>appStylesheetLimits.totalSourceBytes)fail(413,'Retained stylesheet sources exceed this app’s 8 MiB limit.');
    const versionId=newId(),sha256=hash(css);db.prepare('INSERT INTO app_style_versions(id,profile_id,version,css,sha256,change_note,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)').run(versionId,profileId,count+1,css,sha256,changeNote,'local-owner',at);detail={profileId,versionId,name,sha256};
   }else{
    const pins=input.operation==='disable'?[]:input.sheets;
    if(!Array.isArray(pins)||pins.length>appStylesheetLimits.selected)fail(400,'Select up to ten ordered stylesheet versions.');
    const seen=new Set(),normalized=pins.map(pin=>{keys(pin,['profileId','versionId']);version(appId,pin.profileId,pin.versionId);if(seen.has(pin.profileId))fail(400,'Select each named stylesheet once in the stack.');seen.add(pin.profileId);return {profileId:pin.profileId,versionId:pin.versionId};});
    db.prepare('INSERT INTO app_style_selection(app_id,json) VALUES(?,?) ON CONFLICT(app_id) DO UPDATE SET json=excluded.json').run(appId,JSON.stringify(normalized));detail={sheets:normalized};
   }
   const next=before+1,event={revision:next,operation:input.operation,requestId:input.requestId,at,actorId:'local-owner',changeNote,...detail};
   db.prepare('INSERT INTO app_style_apps(app_id,revision) VALUES(?,?) ON CONFLICT(app_id) DO UPDATE SET revision=excluded.revision').run(appId,next);db.prepare('INSERT INTO app_style_events(app_id,revision,json) VALUES(?,?,?)').run(appId,next,JSON.stringify(event));
   const result={accountId,appId,revision:next,receipt:event};db.prepare('INSERT INTO app_style_commands(request_id,app_id,command_sha256,response_json) VALUES(?,?,?,?)').run(input.requestId,appId,commandHash,JSON.stringify(result));db.exec('COMMIT');return result;
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 const getProfile=(appId,profileId)=>{check(appId);const row=profile(appId,profileId);return {accountId,appId,profile:{id:row.id,name:row.name,createdAt:row.created_at,versions:db.prepare('SELECT * FROM app_style_versions WHERE profile_id=? ORDER BY version').all(row.id).map(item=>({...versionView(version(appId,row.id,item.id)),css:item.css}))}};};
 return {list,command,mutate:command,getProfile,export(appId){const library=list(appId);return {format:'esia-app-stylesheets-v1',...library,custodyId,profiles:library.profiles.map(item=>getProfile(appId,item.id).profile)};},getActive(appId){check(appId);return {accountId,appId,revision:revision(appId),sheets:selected(appId).map(pin=>({...pin,css:validateAppStylesheet(version(appId,pin.profileId,pin.versionId).css)}))};},close(){if(!closed){closed=true;db.close();}}};
}
