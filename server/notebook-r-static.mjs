// Static, credential-free code/assets only. Never serves account APIs or files.
import {createServer} from 'node:http';
import {readFileSync,statSync,lstatSync,createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const defaultRoot=fileURLToPath(new URL('../src/assets/r-runtime',import.meta.url));
const media={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.wasm':'application/wasm','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.png':'image/png','.jpg':'image/jpeg','.gz':'application/gzip','.txt':'text/plain; charset=utf-8'};
export function createNotebookRStaticServer({assetRoot=defaultRoot,allowedParentOrigin}={}){
 const root=resolve(assetRoot),manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
 if(manifest.schemaVersion!==1||manifest.format!=='esia-browser-r-runtime'||!Array.isArray(manifest.files)||manifest.files.length>2000)throw Error('Prepare the pinned R browser runtime before starting it.');
 const files=new Map();let retainedBytes=0;
 for(const file of manifest.files){
  if(typeof file.path!=='string'||file.path.split('/').some(part=>!part||part==='.'||part==='..')||/[\\\x00-\x1f]/.test(file.path)||!Number.isSafeInteger(file.bytes)||file.bytes<0||file.bytes>120*1024**2||!/^[a-f0-9]{64}$/.test(file.sha256)||files.has('/'+file.path))throw Error('Invalid R runtime asset manifest.');
  retainedBytes+=file.bytes;if(retainedBytes>200*1024**2)throw Error('The selected R runtime exceeds its retained byte bound.');
  const absolute=join(root,file.path),info=lstatSync(absolute);if(!info.isFile()||info.size!==file.bytes||createHash('sha256').update(readFileSync(absolute)).digest('hex')!==file.sha256)throw Error('The R runtime assets differ from the retained release.');
  files.set('/'+file.path,file);
 }
 const ancestor=allowedParentOrigin?new URL(allowedParentOrigin).origin:"http://127.0.0.1:* http://localhost:*";
 const csp="default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors "+ancestor;
 const server=createServer((request,response)=>{
  const headers={'content-security-policy':csp,'x-content-type-options':'nosniff','referrer-policy':'no-referrer','cross-origin-resource-policy':'cross-origin','cross-origin-opener-policy':'same-origin','cross-origin-embedder-policy':'require-corp'};
  const fail=(code,message)=>{response.writeHead(code,{...headers,'content-type':'text/plain; charset=utf-8','cache-control':'no-store'});response.end(message);};
  try{
   const port=server.address()?.port,host=String(request.headers.host||'');if(!new Set(['127.0.0.1:'+port,'localhost:'+port]).has(host)&&!new RegExp('^[a-f0-9]{32}\\.localhost:'+port+'$').test(host))return fail(403,'Open the browser runtime on localhost.');
   if(!['GET','HEAD'].includes(request.method))return fail(405,'The browser runtime serves static assets only.');
   const path=new URL(request.url,'http://127.0.0.1').pathname,normalized=path==='/'?'/'+manifest.entry:path;
   if(normalized.includes('%')||normalized.includes('\\'))return fail(404,'Runtime asset not found.');
   const file=files.get(normalized);if(!file)return fail(404,'Runtime asset not found.');
   const absolute=join(root,file.path),info=statSync(absolute);if(!info.isFile()||info.size!==file.bytes)return fail(409,'The runtime asset differs from the retained release.');
   const range=request.headers.range;let start=0,end=file.bytes-1,status=200;
   if(range){const match=/^bytes=(\d*)-(\d*)$/.exec(range);if(!match||!match[1]&&!match[2])return fail(416,'Choose one valid byte range.');if(!match[1])start=Math.max(0,file.bytes-Number(match[2]));else start=Number(match[1]);if(match[2]&&match[1])end=Math.min(end,Number(match[2]));if(start>end||start>=file.bytes||!Number.isSafeInteger(start)||!Number.isSafeInteger(end))return fail(416,'Byte range is unavailable.');status=206;headers['content-range']='bytes '+start+'-'+end+'/'+file.bytes;}
   const mime=media[extname(file.path)]||'application/octet-stream';
   response.writeHead(status,{...headers,'content-type':mime,'content-length':end-start+1,'accept-ranges':'bytes','cache-control':file.path==='index.html'||file.path==='runtime.js'||file.path==='shinylive-sw.js'?'no-cache':'public, max-age=31536000, immutable',...(file.path==='shinylive-sw.js'?{'service-worker-allowed':'/'}:{})});
   if(request.method==='HEAD'||file.bytes===0)return response.end();
   createReadStream(absolute,{start,end}).on('error',()=>response.destroy()).pipe(response);
  }catch{fail(404,'Runtime asset not found.');}
 });
 return server;
}
