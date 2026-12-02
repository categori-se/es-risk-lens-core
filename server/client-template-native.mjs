import {createHash} from 'node:crypto';
import {spawnSync, spawn} from 'node:child_process';
import {mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, extname, basename} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {isDeepStrictEqual} from 'node:util';
import {AsyncLocalStorage} from 'node:async_hooks';
import {boundedZip} from './office-preview.mjs';

export const nativeTemplateLimits = Object.freeze({sourceBytes:16*1024*1024,outputBytes:48*1024*1024,fields:1000,repeatRows:500,pages:40,dpi:72,renderMilliseconds:45000});
const worker=fileURLToPath(new URL('./client-template-native.py',import.meta.url));
const fail=(message,status=422)=>Object.assign(Error(message),{status});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const failureDiagnostics=new WeakMap();
const nativeExecutionDeadline=new AsyncLocalStorage();
export function withNativeTemplateDeadline({deadlineAt,signal}={},operation){
  const deadline=Date.parse(deadlineAt);
  if(typeof operation!=='function'||!Number.isFinite(deadline)||deadline<=Date.now()||deadline-Date.now()>150000||signal?.aborted)throw fail('The bounded native job deadline expired.',504);
  return nativeExecutionDeadline.run({deadline,signal},operation);
}
function nativeCommandTimeout(timeout){const context=nativeExecutionDeadline.getStore();if(!context)return timeout;const remaining=Math.floor(context.deadline-Date.now());if(context.signal?.aborted||remaining<1)throw fail('The bounded native job deadline expired.',504);return Math.min(timeout,remaining);}
const diagnosticCommands=new Set(['python3','libreoffice','pdfinfo','pdftoppm','pdftotext','fc-list','node']);
const renderPhases=['office_prepare','office_version','pdf_version','font_inventory','office_conversion','pdf_info','pdf_geometry','pdf_raster','pdf_text','pdf_boxes','pdf_layout'];
const diagnosticPhases=new Set(['native.command','worker.analyze','worker.populate','worker.validate-fields','worker.pdf-layout','worker.diff','capabilities.office_prepare',...['reference','populated'].flatMap(kind=>renderPhases.map(phase=>`${kind}.${phase}`))]);
const diagnosticReasons=new Set(['timeout','output_bound','unavailable','exit','invalid_result']);
const boundedMilliseconds=value=>Math.max(0,Math.min(2147483647,Math.round(Number.isFinite(value)?value:0)));
function diagnose(error,{phase,command,reason,started,timeout}){
  failureDiagnostics.set(error,Object.freeze({phase:diagnosticPhases.has(phase)?phase:'native.command',command:diagnosticCommands.has(basename(command))?basename(command):'unknown',reason:diagnosticReasons.has(reason)?reason:'exit',elapsedMs:boundedMilliseconds(performance.now()-started),timeoutMs:boundedMilliseconds(timeout)}));
  return error;
}
/** Only locally produced command diagnostics are available; caller/worker properties are ignored. */
export function nativeFailureDiagnostic(error){return failureDiagnostics.get(error);}
function privateToolEnvironment(directory){
  const home=join(directory,'home'),profileDirectory=join(directory,'profile'),userProfile=join(profileDirectory,'user');
  const env={HOME:home,TMPDIR:join(directory,'tmp'),XDG_CACHE_HOME:join(home,'.cache'),XDG_CONFIG_HOME:join(home,'.config'),XDG_RUNTIME_DIR:join(directory,'runtime'),GSETTINGS_BACKEND:'memory',SAL_USE_VCLPLUGIN:'svp',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',http_proxy:'http://127.0.0.1:9',https_proxy:'http://127.0.0.1:9',ALL_PROXY:'http://127.0.0.1:9',NO_PROXY:''};
  for(const path of [home,env.TMPDIR,env.XDG_CACHE_HOME,env.XDG_CONFIG_HOME,env.XDG_RUNTIME_DIR,profileDirectory,userProfile])mkdirSync(path,{mode:0o700});
  writeFileSync(join(userProfile,'registrymodifications.xcu'),'<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item><item oor:path="/org.openoffice.Office.Common/Load"><prop oor:name="UpdateLink" oor:op="fuse"><value>0</value></prop></item><item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>0</value></prop></item></oor:items>',{mode:0o600,flag:'wx'});
  return {env,profileUri:pathToFileURL(profileDirectory).href};
}
const officePackageDirectory='/opt/esia/office-library-package';
export const nativeOfficePackageLimits=Object.freeze({prepareMilliseconds:9000,versionMilliseconds:10000,expandedBytes:112*1024*1024,compressedBytes:40*1024*1024,scratchReserveBytes:256*1024*1024});
// Self-contained static child: no app imports, user data, network, subprocesses or tar extraction.
async function officePackageChild(){
  const fs=await import('node:fs'),f=await import('node:fs/promises'),{join,basename}=await import('node:path'),{createHash}=await import('node:crypto'),{Transform}=await import('node:stream'),{pipeline}=await import('node:stream/promises'),{createBrotliDecompress}=await import('node:zlib');
  const input=JSON.parse(process.argv[1]),uid=process.getuid?.(),digest=bytes=>createHash('sha256').update(bytes).digest('hex'),keys=(value,list)=>value&&JSON.stringify(Object.keys(value).sort())===JSON.stringify(list.split(',').sort());
  const regular=async(path,maximum)=>{const s=await f.lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>maximum)throw Error();return s;};
  const privateDirectory=async path=>{const s=await f.lstat(path);if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&511)!==448||uid!==undefined&&s.uid!==uid||await f.realpath(path)!==path)throw Error();};
  const space=async()=>{const s=await f.statfs(input.cacheRoot,{bigint:true}),n=s.bavail*s.bsize;return Number(n>BigInt(Number.MAX_SAFE_INTEGER)?BigInt(Number.MAX_SAFE_INTEGER):n);};
  try{
    let packageStat;try{packageStat=await f.lstat(input.packageDirectory);}catch(error){if(error.code==='ENOENT'&&!input.required){process.stdout.write(JSON.stringify({packaged:false}));return;}throw error;}
    if(!packageStat.isDirectory()||packageStat.isSymbolicLink()||await f.realpath(input.packageDirectory)!==input.packageDirectory)throw Error();
    await regular(join(input.packageDirectory,'manifest.json'),8192);await regular(join(input.packageDirectory,'manifest.sha256'),65);
    const raw=await f.readFile(join(input.packageDirectory,'manifest.json')),manifestSha256=digest(raw),pin=(await f.readFile(join(input.packageDirectory,'manifest.sha256'),'utf8')).trim();if(pin!==manifestSha256)throw Error();
    const m=JSON.parse(raw),names=['libmergedlo.so','libicudata.so.72'],sources=['/usr/lib/libreoffice/program/libmergedlo.so','/usr/lib/x86_64-linux-gnu/libicudata.so.72.1'];
    if(!keys(m,'format,schemaVersion,compression,quality,window,totalBytes,compressedBytes,files')||m.format!=='esia-native-office-library-package'||m.schemaVersion!==1||m.compression!=='brotli'||m.quality!==11||m.window!==22||!Array.isArray(m.files)||m.files.length!==2||!m.files.every((v,i)=>keys(v,'name,blob,sourcePath,size,sha256,compressedSize,compressedSha256')&&v.name===names[i]&&v.blob===names[i]+'.br'&&v.sourcePath===sources[i]&&Number.isSafeInteger(v.size)&&v.size>0&&v.size<=(i?40:80)*1048576&&Number.isSafeInteger(v.compressedSize)&&v.compressedSize>0&&v.compressedSize<=40*1048576&&/^[a-f0-9]{64}$/.test(v.sha256)&&/^[a-f0-9]{64}$/.test(v.compressedSha256))||m.totalBytes!==m.files.reduce((n,v)=>n+v.size,0)||m.compressedBytes!==m.files.reduce((n,v)=>n+v.compressedSize,0)||m.totalBytes>112*1048576||m.compressedBytes>40*1048576)throw Error();
    const base=join(input.cacheRoot,'esia-native-office-library-cache');try{await f.mkdir(base,{mode:448});}catch(error){if(error.code!=='EEXIST')throw error;}await privateDirectory(base);await privateDirectory(input.staging);
    const target=join(base,manifestSha256),reserve=256*1048576;
    async function verifiedCache(){
      await privateDirectory(target);if(JSON.stringify((await f.readdir(target)).sort())!==JSON.stringify([...names].sort()))throw Error();
      for(const v of m.files){const path=join(target,v.name),s=await regular(path,v.size);if(s.size!==v.size||(s.mode&511)!==320||uid!==undefined&&s.uid!==uid)throw Error();const h=createHash('sha256');let bytes=0;for await(const chunk of fs.createReadStream(path,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW,highWaterMark:1048576})){bytes+=chunk.length;if(bytes>v.size)throw Error();h.update(chunk);}if(bytes!==v.size||h.digest('hex')!==v.sha256)throw Error();}
    }
    const response=(cacheHit,available)=>({packaged:true,directory:target,manifestSha256,totalBytes:m.totalBytes,compressedBytes:m.compressedBytes,cacheHit,scratchBytesAvailable:available,scratchReserveBytes:reserve});
    let exists=true;try{await f.lstat(target);}catch(error){if(error.code!=='ENOENT')throw error;exists=false;}
    if(exists){await verifiedCache();const available=await space();if(available<reserve)throw Error();process.stdout.write(JSON.stringify(response(true,available)));return;}
    const available=await space();if(available<m.totalBytes+reserve)throw Error();
    const payload=join(input.staging,'libraries');await f.mkdir(payload,{mode:448});
    for(const v of m.files){
      const path=join(input.packageDirectory,v.blob),s=await regular(path,v.compressedSize);if(s.size!==v.compressedSize)throw Error();
      let compressed=0,expanded=0,header=Buffer.alloc(0);const compressedHash=createHash('sha256'),expandedHash=createHash('sha256');
      const before=new Transform({transform(chunk,encoding,done){compressed+=chunk.length;if(compressed>v.compressedSize){done(Error());return;}compressedHash.update(chunk);done(null,chunk);}});
      const after=new Transform({transform(chunk,encoding,done){expanded+=chunk.length;if(expanded>v.size){done(Error());return;}if(header.length<4)header=Buffer.concat([header,chunk.subarray(0,4-header.length)]);expandedHash.update(chunk);done(null,chunk);}});
      await pipeline(fs.createReadStream(path,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW,highWaterMark:1048576}),before,createBrotliDecompress({chunkSize:1048576}),after,fs.createWriteStream(join(payload,v.name),{flags:fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,mode:384}));
      if(compressed!==v.compressedSize||expanded!==v.size||compressedHash.digest('hex')!==v.compressedSha256||expandedHash.digest('hex')!==v.sha256||header.toString('hex')!=='7f454c46')throw Error();await f.chmod(join(payload,v.name),320);
    }
    let cacheHit=false;try{await f.rename(payload,target);}catch(error){if(!['EEXIST','ENOTEMPTY'].includes(error.code))throw error;await verifiedCache();cacheHit=true;}const remaining=await space();if(remaining<reserve)throw Error();process.stdout.write(JSON.stringify(response(cacheHit,remaining)));
  }catch{process.stdout.write(JSON.stringify({error:'NATIVE_OFFICE_PACKAGE_UNAVAILABLE'}));process.exitCode=1;}
}
function officePreparationContext({packageDirectory=officePackageDirectory,cacheRoot=tmpdir(),required=process.env.ESIA_NATIVE_OFFICE_PACKAGE==='required',timeout=nativeOfficePackageLimits.prepareMilliseconds,phase='native.command'}={}){
  if(!Number.isFinite(timeout)||timeout<1)throw fail('The native renderer package could not be prepared.',503);
  const started=performance.now(),staging=mkdtempSync(join(cacheRoot,'esia-native-office-prepare-'));
  return {cacheRoot,required,phase,started,staging,timeout:Math.min(nativeOfficePackageLimits.prepareMilliseconds,Math.floor(timeout)),args:['--input-type=module','-e',`(${officePackageChild.toString()})()`,JSON.stringify({packageDirectory,cacheRoot,required,staging})]};
}
function officePreparationFailure(context,reason){return diagnose(fail('The native renderer package could not be prepared.',503),{phase:context.phase,command:'node',reason,started:context.started,timeout:context.timeout});}
function acceptedOfficePreparation(context,text){
  const {required,cacheRoot}=context;let value;try{value=JSON.parse(text);}catch{throw officePreparationFailure(context,'invalid_result');}
  if(value?.packaged===false&&!required&&Object.keys(value).length===1)return {packaged:false,elapsedMs:boundedMilliseconds(performance.now()-context.started)};
  if(value?.packaged!==true||JSON.stringify(Object.keys(value).sort())!==JSON.stringify('packaged,directory,manifestSha256,totalBytes,compressedBytes,cacheHit,scratchBytesAvailable,scratchReserveBytes'.split(',').sort())||!/^[a-f0-9]{64}$/.test(value.manifestSha256)||value.directory!==join(cacheRoot,'esia-native-office-library-cache',value.manifestSha256)||!Number.isSafeInteger(value.totalBytes)||value.totalBytes<1||value.totalBytes>nativeOfficePackageLimits.expandedBytes||!Number.isSafeInteger(value.compressedBytes)||value.compressedBytes<1||value.compressedBytes>nativeOfficePackageLimits.compressedBytes||typeof value.cacheHit!=='boolean'||!Number.isSafeInteger(value.scratchBytesAvailable)||value.scratchBytesAvailable<nativeOfficePackageLimits.scratchReserveBytes||value.scratchReserveBytes!==nativeOfficePackageLimits.scratchReserveBytes)throw officePreparationFailure(context,'invalid_result');
  return {...value,elapsedMs:boundedMilliseconds(performance.now()-context.started)};
}
function cleanupOfficePreparation({staging}){rmSync(staging,{recursive:true,force:true});}
/** Fixed image assets only; overrides support isolated qualification and are never read from request inputs. */
export function prepareNativeOfficeLibraries(options={}){
  const context=officePreparationContext(options);
  try{const result=(options.run||spawnSync)(process.execPath,context.args,{encoding:'utf8',timeout:context.timeout,maxBuffer:8192,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'},stdio:['ignore','pipe','pipe'],killSignal:'SIGKILL'});if(result.error)throw officePreparationFailure(context,result.error.code==='ETIMEDOUT'?'timeout':'unavailable');if(result.status!==0)throw officePreparationFailure(context,'invalid_result');return acceptedOfficePreparation(context,result.stdout);}
  finally{cleanupOfficePreparation(context);}
}
/** Rendering uses an asynchronous timer and process-group kill; it never waits for a blocked child's exit. */
export async function prepareNativeOfficeLibrariesAsync(options={}){
  const context=officePreparationContext(options);
  try{let result;try{result=await (options.runCommand||executeNativeCommand)(process.execPath,context.args,{env:{PYTHONDONTWRITEBYTECODE:'1'},timeout:context.timeout,maximum:8192,phase:context.phase});}catch(error){throw officePreparationFailure(context,nativeFailureDiagnostic(error)?.reason||'unavailable');}return acceptedOfficePreparation(context,result.stdout);}
  finally{cleanupOfficePreparation(context);}
}
// Load merged through its immutable original-path alias so module-relative resources keep their installed origin.
function officeLibraryEnvironment(env,libraries){return libraries.packaged?{...env,LD_LIBRARY_PATH:['/usr/lib/libreoffice/program',libraries.directory,...(process.env.LD_LIBRARY_PATH||'').split(':').filter(Boolean)].join(':')}:env;}
function officeLibraryEvidence(libraries){if(!libraries)return{packaged:null,status:'unavailable'};return libraries.packaged?{packaged:true,manifestSha256:libraries.manifestSha256,expandedBytes:libraries.totalBytes,compressedBytes:libraries.compressedBytes,scratchReserveBytes:libraries.scratchReserveBytes}: {packaged:false};}

export function nativeTemplateCapabilities({prepareOffice=prepareNativeOfficeLibraries,runProbe=spawnSync}={}){
  const directory=mkdtempSync(join(tmpdir(),'esia-native-capabilities-'));
  try{
  const {env,profileUri}=privateToolEnvironment(directory),toolEnv={...process.env,...env},pythonEnv={...process.env,PYTHONDONTWRITEBYTECODE:'1'};
  // Python keeps the configured interpreter's package/user-site environment, as the worker does.
  const probe=(command,args,{timeout=10000,env=command==='python3'?pythonEnv:toolEnv}={})=>{const result=runProbe(command,args,{encoding:'utf8',timeout,maxBuffer:1024*1024,env,stdio:['ignore','pipe','pipe']});return {available:!result.error&&result.status===0,version:(result.stdout||result.stderr||'').split('\n').find(line=>line.trim())?.trim()||null,error:result.error?.code||null};};
  const python=probe('python3',['--version']),officeStarted=performance.now();let libraries,libreoffice;
  try{libraries=prepareOffice({phase:'capabilities.office_prepare'});const remaining=Math.floor(10000-(performance.now()-officeStarted));if(remaining<1)throw fail('The native renderer package could not be prepared.',503);libreoffice=probe('libreoffice',[`-env:UserInstallation=${profileUri}`,'--version'],{timeout:remaining,env:{...process.env,...officeLibraryEnvironment(env,libraries)}});}catch{libreoffice={available:false,version:null,error:'NATIVE_OFFICE_PACKAGE_UNAVAILABLE'};}
  const tools={python,libreoffice,pdfinfo:probe('pdfinfo',['-v']),pdftoppm:probe('pdftoppm',['-v']),pdftotext:probe('pdftotext',['-v']),fontconfig:probe('fc-list',['--version'])};
  const result=runProbe('python3',['-c','import json,importlib.metadata; import lxml,pypdf,PIL; print(json.dumps({name:importlib.metadata.version(name) for name in ["lxml","pypdf","Pillow"]}))'],{encoding:'utf8',timeout:10000,maxBuffer:1024*1024,env:pythonEnv,stdio:['ignore','pipe','pipe']});
  let pythonModules;try{pythonModules={available:result.status===0,versions:JSON.parse(result.stdout)};}catch{pythonModules={available:false,versions:{},error:'Install the documented lxml, pypdf and Pillow runtime modules before native template processing.'};}
  const missing=[...Object.entries(tools).filter(([,tool])=>!tool.available).map(([name])=>name),...(!pythonModules.available?['python_modules']:[])];
  return {format:'esia-native-template-capabilities',schemaVersion:1,available:!missing.length,tools,pythonModules,officeLibraries:officeLibraryEvidence(libraries),missing,limits:nativeTemplateLimits,formats:{docx:['split_run_placeholders','paragraph_bookmarks','content_controls','styled_repeated_rows','reviewed_plain_paragraph_or_table_cell','reviewed_untagged_repeated_row'],xlsx:['input_cells','named_inputs','fixed_capacity_tables','preserved_formulas_and_print_configuration','reviewed_untagged_cells_and_fixed_ranges'],pdf:['AcroForm','reviewed_static_or_scanned_text_overlay_regions']},limitations:['No macro, embedded executable, external relationship, XFA or digital-signature round trip.','No arbitrary scanned-PDF reconstruction; static overlays require explicit reviewed page rectangles.','Native references pin the local renderer and font fingerprint. Microsoft Word/Excel rendering equivalence is not asserted.','Conversion needs local IPC; a managed sandbox may deny conversion even when executable version checks succeed.'],malwareScanning:{available:false,meaning:'No antivirus engine is assumed. Deterministic package/PDF active-content checks run before native parsing and conversion.'}};
  }finally{rmSync(directory,{recursive:true,force:true});}
}
function formatOf({bytes,filename='',mediaType='',format}={}){
  if(format&& !['docx','xlsx','pdf'].includes(format))throw fail('Choose DOCX, XLSX or PDF native template content.');
  const detected=bytes?.subarray(0,5).toString()==='%PDF-'?'pdf':/\.xlsx$/i.test(filename)||/spreadsheetml/.test(mediaType)?'xlsx':/\.docx$/i.test(filename)||/wordprocessingml/.test(mediaType)?'docx':format;
  if(!detected)throw fail('A native DOCX, XLSX or PDF filename and matching source content are required.');
  if(format&&format!==detected)throw fail('The source format differs from the selected template format.');
  return detected;
}
function checkBytes(bytes){if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>nativeTemplateLimits.sourceBytes)throw fail('Native template sources must contain between 1 byte and 16 MiB.',413);return Buffer.from(bytes);}
function runWorker(input,{timeout=20000,maxBuffer=96*1024*1024,phase=`worker.${input.operation}`}={}){
  timeout=nativeCommandTimeout(timeout);
  // File input avoids platform pipe stalls with bounded Office/PDF payloads.
  const directory=mkdtempSync(join(tmpdir(),'esia-native-input-')),path=join(directory,'input.json'),started=performance.now();let result;
  try{writeFileSync(path,JSON.stringify(input),{mode:0o600,flag:'wx'});result=spawnSync('python3',[worker,path],{encoding:'utf8',timeout,maxBuffer,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'},stdio:['ignore','pipe','pipe']});}finally{rmSync(directory,{recursive:true,force:true});}
  const failure=(error,reason)=>diagnose(error,{phase,command:'python3',reason,started,timeout});
  if(result.error)throw failure(fail(`Native template processing did not complete: ${result.error.code||'execution failure'}.`,503),result.error.code==='ETIMEDOUT'?'timeout':result.error.code==='ENOBUFS'?'output_bound':'unavailable');
  let output;try{output=JSON.parse(result.stdout);}catch{throw failure(fail('The native template adapter did not return a bounded result.',503),'invalid_result');}
  if(result.status!==0||output.error)throw failure(fail(output.error||'The native template source cannot be processed.',output.status||422),'exit');
  return output;
}
function inspectSafety(bytes,format){
  if(format==='pdf')return;
  const entries=boundedZip(bytes);
  if(!entries.has(format==='docx'?'word/document.xml':'xl/workbook.xml'))throw fail('The source package does not match its DOCX/XLSX extension.');
  for(const [name,entry]of entries){
    if(/(?:^|\/)(?:vbaproject|activex|embeddings|externallinks|connections|querytables|customui)|\.(?:bin|exe|dll|js|vbs)$/i.test(name))throw fail('Active content, embedded executable objects and external data are unsupported in native templates.');
    if(/\.(?:svgz?|html?|mhtml?|eps|ps|wmf|emf)$/i.test(name))throw fail('SVG, HTML, PostScript and metafile media need a separate sanitized native adapter.');
    if(/\.(?:xml|rels|vml)$/i.test(name)&&/macroEnabled|vbaProject|activeX|oleObject|altChunk|<\w*:?(?:script|object)(?:\s|>)/i.test(entry.bytes.toString()))throw fail('This template contains unsupported active or embedded content.');
  }
}

/** Native structure and anchor candidates only; no instructions or mappings are executed. */
export function analyzeClientTemplate({bytes,filename='',mediaType=''}={}){
  bytes=checkBytes(bytes);const format=formatOf({bytes,filename,mediaType});inspectSafety(bytes,format);
  return runWorker({operation:'analyze',format,bytes:bytes.toString('base64'),limits:nativeTemplateLimits});
}

/** Manual native inputs retain exact source text/locations and require the
 * ordinary mapping/reference approval workflow. No source original is edited. */
export function validateManualNativeTemplateFields({bytes,definition,filename='',mediaType=''}={}){
  bytes=checkBytes(bytes);const format=formatOf({bytes,filename,mediaType,format:definition?.format});inspectSafety(bytes,format);
  if(!definition||definition.sourceSha256!==hash(bytes))throw fail('Manual input targets require the exact retained original source.',409);
  return runWorker({operation:'validate-fields',format,bytes:bytes.toString('base64'),definition,limits:nativeTemplateLimits},{maxBuffer:1024*1024});
}

/** Receives already-resolved typed values, never binding expressions or canonical writes. */
export function populateNativeTemplate(bytes,{definition,resolvedValues={},filename=''}={}){
  bytes=checkBytes(bytes);const format=formatOf({bytes,filename,format:definition?.format});inspectSafety(bytes,format);
  if(!definition||definition.sourceSha256!==hash(bytes))throw fail('The native definition does not identify this exact retained source.',409);
  const output=runWorker({operation:'populate',format,bytes:bytes.toString('base64'),definition,resolvedValues,limits:nativeTemplateLimits});
  const resultBytes=Buffer.from(output.bytes,'base64');delete output.bytes;
  if(!resultBytes.length||resultBytes.length>nativeTemplateLimits.outputBytes)throw fail('The populated native output exceeds its 48 MiB bound.',413);
  return {...output,bytes:resultBytes,format,mediaType:{docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pdf:'application/pdf'}[format]};
}

/** Bounded foreground tool runner; diagnostics never retain arguments or tool output. */
export function executeNativeCommand(command,args,{timeout=nativeTemplateLimits.renderMilliseconds,cwd,env={},maximum=2*1024*1024,phase='native.command'}={}){
  timeout=nativeCommandTimeout(timeout);const signal=nativeExecutionDeadline.getStore()?.signal;
  return new Promise((resolve,reject)=>{
    const started=performance.now(),child=spawn(command,args,{cwd,env:{...process.env,...env},detached:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='',size=0,settled=false;
    const failure=(error,reason)=>diagnose(error,{phase,command,reason,started,timeout});
    const stop=()=>{try{process.kill(-child.pid,'SIGKILL');}catch{try{child.kill('SIGKILL');}catch{}}};
    const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',aborted);error?reject(error):resolve(value);};
    const consume=(chunk,kind)=>{if(settled)return;size+=chunk.length;if(size>maximum){stop();finish(failure(fail('The native renderer exceeded its diagnostic output bound.',413),'output_bound'));return;}if(kind==='out')stdout+=chunk.toString();else stderr+=chunk.toString();};
    child.stdout.on('data',chunk=>consume(chunk,'out'));child.stderr.on('data',chunk=>consume(chunk,'err'));
    const timer=setTimeout(()=>{stop();finish(failure(fail('The native renderer exceeded its bounded stop time.',503),'timeout'));},timeout);
    const aborted=()=>{stop();finish(failure(fail('The bounded native job deadline expired.',504),'timeout'));};signal?.addEventListener('abort',aborted,{once:true});if(signal?.aborted)aborted();
    child.once('error',error=>finish(failure(fail(`Native rendering tool unavailable: ${error.code||command}.`,503),'unavailable')));
    child.once('close',code=>{stop();finish(code===0?null:failure(fail(`Native rendering failed in ${basename(command)} (${code}).`,503),'exit'),{stdout,stderr});});
  });
}
/** Office preparation and version detection share the original ten-second phase. */
export async function nativeOfficeVersion({env={},profileUri,renderKind='reference',prepare=prepareNativeOfficeLibrariesAsync,runCommand=executeNativeCommand}={}){
  const started=performance.now(),phase=name=>`${renderKind}.${name}`,libraries=await prepare({phase:phase('office_prepare')}),officeEnv=officeLibraryEnvironment(env,libraries),remaining=Math.floor(nativeOfficePackageLimits.versionMilliseconds-(performance.now()-started));
  if(remaining<1)throw diagnose(fail('The native renderer exceeded its bounded stop time.',503),{phase:phase('office_prepare'),command:'node',reason:'timeout',started,timeout:nativeOfficePackageLimits.versionMilliseconds});
  const result=await runCommand('libreoffice',[`-env:UserInstallation=${profileUri}`,'--version'],{env:officeEnv,timeout:remaining,phase:phase('office_version')});
  return {version:result.stdout.trim(),libraries,env:officeEnv};
}
let activeRenders=0;
async function renderOne(bytes,{filename='',format,expectedEngine,prepareOffice=prepareNativeOfficeLibrariesAsync}={},renderKind='reference'){
  bytes=checkBytes(bytes);format=formatOf({bytes,filename,format});inspectSafety(bytes,format);
  // Re-run semantic package/PDF checks immediately before invoking converters.
  analyzeClientTemplate({bytes,filename:filename||`template.${format}`});
  const directory=mkdtempSync(join(tmpdir(),'esia-native-render-'));
  try{
    const {env,profileUri}=privateToolEnvironment(directory),phase=name=>`${renderKind}.${name}`;
    const {version:office,libraries,env:officeEnv}=await nativeOfficeVersion({env,profileUri,renderKind,prepare:prepareOffice});
    const poppler=(await executeNativeCommand('pdfinfo',['-v'],{env,timeout:10000,phase:phase('pdf_version')})).stderr.split('\n')[0].trim();
    const fonts=(await executeNativeCommand('fc-list',['--format','%{family}|%{style}|%{file}\n'],{env,timeout:10000,phase:phase('font_inventory')})).stdout.split('\n').filter(Boolean).sort();
    const adapter={id:'esia-native-ooxml-pdf',version:'1',javascriptSha256:hash(readFileSync(fileURLToPath(import.meta.url))),pythonSha256:hash(readFileSync(worker)),officeLibraries:officeLibraryEvidence(libraries)};
    const engine={id:'libreoffice-poppler',version:office,poppler,adapter,settings:{dpi:nativeTemplateLimits.dpi,color:'RGB',headless:true,locale:'C.UTF-8',fontsSha256:hash(Buffer.from(fonts.join('\n'))),fontCount:fonts.length,pdfExport:'LibreOffice native PDF export; no template scripts',spreadsheetCalculation:'OOXMLRecalcMode=0 (RECALC_ALWAYS); isolated user/registrymodifications.xcu',network:'External relationships, data connections and active content rejected; proxy denies outbound renderer requests.'}};
    if(expectedEngine&&(expectedEngine.version!==engine.version||expectedEngine.poppler!==engine.poppler||expectedEngine.settings?.fontsSha256!==engine.settings.fontsSha256||expectedEngine.adapter?.javascriptSha256!==adapter.javascriptSha256||expectedEngine.adapter?.pythonSha256!==adapter.pythonSha256||!isDeepStrictEqual(expectedEngine.adapter?.officeLibraries,adapter.officeLibraries)))throw fail('The rendering engine, native adapter or installed font set differs from the pinned reference environment.',409);
    const source=join(directory,`source.${format}`);writeFileSync(source,bytes,{mode:0o600,flag:'wx'});
    const output=join(directory,'source.pdf');
    if(format!=='pdf'){
      await executeNativeCommand('libreoffice',[`-env:UserInstallation=${profileUri}`,'--headless','--nologo','--nodefault','--nofirststartwizard','--convert-to',format==='docx'?'pdf:writer_pdf_Export':'pdf:calc_pdf_Export','--outdir',directory,source],{env:officeEnv,cwd:directory,phase:phase('office_conversion')});
    }
    if(statSync(output).size>nativeTemplateLimits.outputBytes)throw fail('The rendered PDF exceeds its bounded size.',413);
    const pdf=readFileSync(output),info=(await executeNativeCommand('pdfinfo',[output],{env,timeout:10000,phase:phase('pdf_info')})).stdout;
    const pageCount=Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]);
    if(!Number.isInteger(pageCount)||pageCount<1||pageCount>nativeTemplateLimits.pages)throw fail('The rendered PDF must contain between 1 and 40 pages.',413);
    // Validate every page's geometry before asking Poppler to allocate pixel buffers.
    runWorker({operation:'pdf-layout',path:output},{timeout:15000,phase:phase('pdf_geometry')});
    await executeNativeCommand('pdftoppm',['-png','-r',String(nativeTemplateLimits.dpi),'-f','1','-l',String(pageCount),output,join(directory,'page')],{env,phase:phase('pdf_raster')});
    const text=(await executeNativeCommand('pdftotext',['-layout',output,'-'],{env,maximum:4*1024*1024,phase:phase('pdf_text')})).stdout;
    const boundingBoxes=(await executeNativeCommand('pdftotext',['-bbox',output,'-'],{env,maximum:8*1024*1024,phase:phase('pdf_boxes')})).stdout;
    const layout=runWorker({operation:'pdf-layout',path:output,boundingBoxes},{timeout:15000,phase:phase('pdf_layout')});
    const pagePaths=readdirSync(directory).filter(name=>/^page-\d+\.png$/.test(name)).sort((a,b)=>Number(a.match(/\d+/)[0])-Number(b.match(/\d+/)[0]));
    const pages=pagePaths.map((name,index)=>{const png=readFileSync(join(directory,name));if(png.length>8*1024*1024)throw fail('A rendered reference page exceeds its 8 MiB bound.',413);return {page:index+1,png,width:png.readUInt32BE(16),height:png.readUInt32BE(20),sha256:hash(png)};});
    if(pages.length!==pageCount)throw fail('The renderer did not return every expected PDF page.',503);
    return {pdf,pages,engine,text,layout,pdfSha256:hash(pdf)};
  }finally{rmSync(directory,{recursive:true,force:true});}
}
export async function renderNativeTemplate(bytes,options={}){
  if(activeRenders)throw fail('A bounded native rendering job is already running. Retry when it finishes.',429);
  activeRenders++;try{return await renderOne(bytes,options);}finally{activeRenders--;}
}

export async function renderClientTemplate({bytes,filename='',definition,resolvedValues={},referenceRender}={}){
  if(activeRenders)throw fail('A bounded native rendering job is already running. Retry when it finishes.',429);
  activeRenders++;
  try{
    const populated=populateNativeTemplate(bytes,{definition,resolvedValues,filename});
    const original=referenceRender||await renderOne(bytes,{filename,format:populated.format});
    const generated=await renderOne(populated.bytes,{filename:filename||`populated.${populated.format}`,format:populated.format,expectedEngine:original.engine},'populated');
    const directory=mkdtempSync(join(tmpdir(),'esia-native-diff-'));
    let differences;
    try{
      for(const [prefix,render]of [['original',original],['generated',generated]])for(const page of render.pages)writeFileSync(join(directory,`${prefix}-${page.page}.png`),page.png,{mode:0o600});
      differences=runWorker({operation:'diff',directory,originalLayout:original.layout,generatedLayout:generated.layout,changes:populated.changes,structure:populated.structuralValidation,limits:nativeTemplateLimits},{timeout:20000});
      for(const item of differences.pages){item.png=readFileSync(join(directory,item.file));delete item.file;}
    }finally{rmSync(directory,{recursive:true,force:true});}
    const normalize=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim(),renderedText=normalize(generated.text),renderedWords=renderedText.split(' '),missingFields=[];let checkedValues=0;
    const orderedWords=value=>{let position=0;for(const word of normalize(value).split(' ')){const found=renderedWords.indexOf(word,position);if(found<0)return false;position=found+1;}return true;};
    for(const change of populated.changes){const values=change.kind==='repeat_table'?(change.rows||[]).flatMap(row=>Object.values(row)):[change.value];for(const value of values){if(value===null||value===undefined||String(value).trim()==='')continue;checkedValues++;if(!renderedText.includes(normalize(value))&&!(change.kind==='repeat_table'&&orderedWords(value)))missingFields.push(change.fieldId);}}
    const formulaErrors=populated.format==='xlsx'?[...new Set(generated.text.match(/#(?:REF!|VALUE!|DIV\/0!|NAME\?|NUM!|N\/A\b|SPILL!)/g)||[])]:[];
    const calculations={passed:!formulaErrors.length,formulaErrors,sourceExpressionsPreserved:true,mode:populated.format==='xlsx'?'forced_hard_recalculation':'not_applicable',editableCachePolicy:populated.calculationPolicy||null};
    const semantic={passed:!missingFields.length&&!formulaErrors.length,checkedValueCount:checkedValues,missingFieldIds:[...new Set(missingFields)],method:'Normalized exact scalar text; ordered token subsequences for repeated table cells whose PDF extraction interleaves neighboring columns.',meaning:'Checks inserted values in the actual rendered PDF text alongside native anchor population. Visual overflow, source interpretation and professional conclusions require the independent human review.'};
    const validation={format:'esia-native-template-validation',schemaVersion:1,sourceSha256:populated.sourceSha256,outputSha256:hash(populated.bytes),structural:populated.structuralValidation,semantic,calculations,visual:{...differences,pages:differences.pages.map(({png,...page})=>page)},renderer:generated.engine,originalPdfSha256:original.pdfSha256,outputPdfSha256:generated.pdfSha256,expectedExpansion:populated.expectedExpansion,requiresHumanReview:true,status:'pending_human_review'};
    return {...populated,filename:`${basename(filename||'report',extname(filename||'report'))}-completed.${populated.format}`,renderer:generated.engine,validation,originalPdf:original.pdf,populatedPdf:generated.pdf,populatedText:generated.text,originalPages:original.pages,populatedPages:generated.pages,visualDiffs:differences.pages};
  }finally{activeRenders--;}
}
