// Host-side compilation only. Submitted code executes in an opaque frame.
let assets;
const base='/notebook-editor-assets/';
const safeAsset=value=>typeof value==='string'&&/^[A-Za-z0-9_.-]+\.(?:js|css|html)$/.test(value);
export async function workspaceNotebookTools(){
  assets??=(async()=>{
    const response=await fetch(base+'manifest.json',{credentials:'same-origin',cache:'no-cache'});
    if(!response.ok)throw Error('Notebook editor assets are unavailable.');
    const manifest=await response.json();
    for(const key of ['notebookCompiler','browserTools','sandbox'])if(!safeAsset(manifest[key]))throw Error('Notebook editor assets are incomplete.');
    const [compiler,tools]=await Promise.all([import(base+manifest.notebookCompiler),import(base+manifest.browserTools)]);
    return {compiler,tools,sandbox:base+manifest.sandbox};
  })().catch(error=>{assets=null;throw error;});
  return assets;
}
export function notebookRuntimeMode(cell){
  if(['js','ojs','md','html','ts','tex','dot','sql'].includes(cell.mode))return cell.mode;
  if(cell.mode)throw Error(`The ${cell.mode} cell needs its native interpreter or build; it cannot run as browser JavaScript.`);
  if(cell.type==='markdown')return 'md';
  if(cell.language&&!['javascript','observable','ojs','typescript','html','tex','dot','sql'].includes(cell.language))throw Error(`The ${cell.language} cell needs its native interpreter or build.`);
  return ({javascript:cell.nativeType==='application/vnd.observable.javascript'?'ojs':'js',observable:'ojs',ojs:'ojs',typescript:'ts',html:'html',tex:'tex',dot:'dot',sql:'sql'})[cell.language]||'js';
}
export function compileNotebookCells(cells,compiler,{resolveImport}={}){
  if(!Array.isArray(cells)||cells.length>1000)throw Error('Notebook preview supports at most 1,000 cells.');
  return cells.map((cell,index)=>{
    const identity={id:index+1,key:String(cell.id)};
    try{
      const mode=notebookRuntimeMode(cell);
      if(mode==='sql')throw Error('SQL cells need a configured database; browser preview does not connect to account data.');
      const compiled=compiler.transpile({id:index+1,value:cell.source,mode,pinned:cell.pinned!==false,hidden:cell.hidden===true},{resolveImport:name=>{
        if(resolveImport)return resolveImport(name);
        throw Error(`Import ${name} is unavailable in the offline preview.`);
      }});
      return {...compiled,...identity,files:compiled.files instanceof Set?[...compiled.files]:Object.keys(compiled.files||{}),databases:undefined,secrets:undefined};
    }catch(error){return {...identity,error:String(error.message||error).slice(0,1000),files:[]};}
  });
}
function theme(doc){
  const explicit=doc.documentElement.dataset.theme;
  if(explicit==='light'||explicit==='dark')return explicit;
  const color=doc.defaultView.getComputedStyle(doc.body).backgroundColor.match(/[\d.]+/g)?.map(Number);
  return color?.length>=3&&color[0]*.2126+color[1]*.7152+color[2]*.0722<128?'dark':'light';
}
/** No project API, cookies, credentials or storage handles enter the frame. */
export function createWorkspaceNotebookRuntime(root,{onCell,onStatus}={}){
  const doc=root.ownerDocument,view=doc.defaultView;
  let active,disposed=false,generation=0;
  function stop(){generation++;if(active){active.finish?.();active.port.close();active.frame.remove();active=null;}root.replaceChildren();}
  async function execute(cells,{attachments=[],resolveImport,dependencyFiles=[]}={}){
    if(disposed)return;
    const current=++generation;
    onStatus?.('Loading Runtime');
    const {compiler,sandbox}=await workspaceNotebookTools();
    if(disposed||current!==generation)return;
    const compiled=compileNotebookCells(cells,compiler,{resolveImport});
    if(dependencyFiles.length)for(const cell of compiled)cell.files=[...new Set([...cell.files,...dependencyFiles])];
    let session=active;
    if(!session){
      const frame=doc.createElement('iframe');frame.title='Live Notebook — Isolated Browser Runtime';
      frame.setAttribute('sandbox','allow-scripts');frame.referrerPolicy='no-referrer';frame.className='wn-runtime-frame';
      const channel=new view.MessageChannel();session=active={frame,port:channel.port1,revision:0};
      session.ready=new Promise(resolve=>{
        const timer=view.setTimeout(()=>{session.error='Notebook runtime did not start. Stop and run again.';resolve();},12000);
        session.finish=()=>{view.clearTimeout(timer);resolve();};
        session.port.onmessage=event=>{
          if(event.data==='ready'){session.finish();return;}
          const data=event.data;
          if(active!==session||data?.type!=='notebook-state'||data.revision!==session.revision||!Array.isArray(data.cells)||data.cells.length>1000)return;
          for(const row of data.cells)if(row&&typeof row.key==='string'&&['pending','fulfilled','error'].includes(row.status))onCell?.({id:row.key.slice(0,192),status:row.status,text:String(row.status==='error'?row.error:row.text||'').slice(0,4000)});
          onStatus?.(data.cells.some(row=>row.status==='error')?'Cell Error':data.cells.some(row=>row.status==='pending')?'Running':'Live');
        };
      });
      frame.addEventListener('load',()=>{if(active===session)frame.contentWindow.postMessage('esia-notebook-connect','*',[channel.port2]);},{once:true});
      frame.src=sandbox;root.replaceChildren(frame);
    }
    await session.ready;
    if(disposed||active!==session||current!==generation)return;
    if(session.error){stop();throw Error(session.error);}
    session.port.postMessage({cells:compiled,attachments,base:'https://notebook.invalid/index.html',theme:theme(doc),revision:++session.revision});
    onStatus?.('Running');
  }
  return {run:execute,stop,dispose(){disposed=true;stop();}};
}
