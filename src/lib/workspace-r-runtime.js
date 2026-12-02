/** Shiny executes at a separate static origin, without an R server process. */
export async function resolveWorkspaceRRuntime({mode='hosted',accountId='',view=window}={}){
  const response=mode==='local'?await view.fetch('/api/notebook-r-runtime',{method:'POST',headers:{'X-ESIA-Workspace':'local','X-ESIA-Account':accountId}}):await view.fetch('/notebook-r-runtime.json',{credentials:'omit',cache:'no-cache'});
  if(!response.ok)throw Error('The browser R runtime has not been configured for this installation. Download app.R to run it with local R.');
  const config=await response.json();
  // Hosted deployments may use a wildcard static hostname. A fresh origin
  // prevents executable apps from inspecting another notebook's runtime DOM.
  const template=typeof config.originTemplate==='string'&&/^https?:\/\/\{session\}\.[A-Za-z0-9.-]+(?::\d+)?\/?$/.test(config.originTemplate)?config.originTemplate:null;
  const configured=mode==='local'?config.origin:template?.replace('{session}',view.crypto.randomUUID().replaceAll('-',''));
  if(!configured)throw Error('Configure an isolated R runtime hostname template for this installation.');
  const url=new URL(configured);
  const loopback=['127.0.0.1','localhost','[::1]'].includes(url.hostname)||/^[a-f0-9]{32}\.localhost$/.test(url.hostname);
  if(url.origin===view.location.origin||url.username||url.password||url.search||url.hash||url.pathname!=='/'||url.protocol!=='https:'&&!(url.protocol==='http:'&&loopback))throw Error('R execution needs a separate HTTPS static origin, or a separate local loopback port.');
  return {origin:url.origin,release:mode==='local'&&typeof config.leaseId==='string'?()=>view.fetch('/api/notebook-r-runtime/'+encodeURIComponent(config.leaseId),{method:'DELETE',headers:{'X-ESIA-Workspace':'local','X-ESIA-Account':accountId},keepalive:true}).catch(()=>{}):undefined};
}
export function createWorkspaceRRuntime(root,{getOrigin,onStatus}={}){
  const doc=root.ownerDocument,view=doc.defaultView;let active,disposed=false,generation=0;
  function stop(){generation++;if(active){active.finish?.();active.port?.close();active.frame.remove();active.release?.();active=null;}root.replaceChildren();}
  view.addEventListener('pagehide',stop);
  return {async run(code){
    if(disposed)return;stop();const sequence=++generation;
    if(typeof code!=='string'||!code.trim()||new TextEncoder().encode(code).length>150000)throw Error('Choose a nonempty R app smaller than 150,000 bytes.');
    onStatus?.({status:'loading',text:'Loading browser R and Shiny. The first run downloads runtime assets; no hosted R server starts.'});
    const configuration=await getOrigin(),origin=typeof configuration==='string'?configuration:configuration.origin;
    if(disposed||sequence!==generation){configuration.release?.();return;}
    const url=new URL(origin);if(url.origin===view.location.origin)throw Error('The R runtime must be isolated from the account application origin.');
    const frame=doc.createElement('iframe');frame.title='R Shiny App — Browser Runtime';frame.referrerPolicy='no-referrer';frame.setAttribute('sandbox','allow-scripts allow-same-origin');frame.className='wn-r-frame';
    const channel=new view.MessageChannel(),session=active={frame,port:channel.port1,revision:1,release:configuration.release};
    const ready=new Promise((resolve,reject)=>{
      const timer=view.setTimeout(()=>reject(Error('Browser R did not become ready. Stop and retry, or download the app for local R.')),120000);
      session.finish=()=>{view.clearTimeout(timer);resolve(false);};
      session.port.onmessage=event=>{
        if(active!==session)return;
        const data=event.data;
        if(data==='ready'){view.clearTimeout(timer);resolve(true);return;}
        if(data?.type==='r-state'&&data.revision===session.revision&&['loading','running','error'].includes(data.status))onStatus?.({status:data.status,text:String(data.text||'').slice(0,1500)});
      };
    });
    frame.addEventListener('load',()=>{if(active===session)frame.contentWindow.postMessage('esia-r-connect',url.origin,[channel.port2]);},{once:true});
    frame.src=url.origin+'/';root.replaceChildren(frame);
    const connected=await ready;
    if(!connected||disposed||active!==session||sequence!==generation)return;
    const palette=view.getComputedStyle(doc.body),dark=palette.color.match(/[\d.]+/g)?.slice(0,3).map(Number).reduce((sum,n)=>sum+n,0)>384;
    session.port.postMessage({code,revision:session.revision,theme:dark?'dark':'light'});
  },stop,dispose(){disposed=true;stop();view.removeEventListener('pagehide',stop);}};
}
