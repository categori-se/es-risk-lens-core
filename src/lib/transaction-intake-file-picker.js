const maximumBytes=25*1024**2;
const selectionError=(message,code)=>Object.assign(Error(message),{code});

/** A browser user selection only. No filesystem paths or persistent file handles
 * are accepted, and no bytes are read or uploaded by this picker. Call directly
 * from the user's command gesture before awaiting remote status. */
export function chooseTransactionIntakeFile({window,signal,timeoutMs=120000}={}){
 if(!window?.document?.body||typeof window.document.createElement!=='function'||typeof window.setTimeout!=='function')return Promise.reject(selectionError('Choose the original from the current browser window.','file_picker_unavailable'));
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000)return Promise.reject(selectionError('Use a bounded file selection deadline.','file_picker_invalid_deadline'));
 if(signal?.aborted)return Promise.reject(selectionError('File selection was cancelled. No upload was started.','file_selection_cancelled'));
 return new Promise((resolve,reject)=>{
  const input=window.document.createElement('input');input.type='file';input.multiple=false;input.accept='.pdf,.txt,.csv,.html,.htm,.json,.docx,.xlsx';input.tabIndex=-1;input.setAttribute('aria-hidden','true');input.setAttribute('data-transaction-intake-file-picker','');Object.assign(input.style,{position:'fixed',width:'1px',height:'1px',opacity:'0',pointerEvents:'none'});
  const started=Date.now();let settled=false,timer,focusTimer,wasBlurred=false;
  const cleanup=()=>{window.clearTimeout(timer);window.clearTimeout(focusTimer);signal?.removeEventListener('abort',abort);window.removeEventListener('blur',blur);window.removeEventListener('focus',focus);input.removeEventListener('change',change);input.removeEventListener('cancel',cancel);input.value='';input.remove();};
  const finish=(error,file)=>{if(settled)return;settled=true;cleanup();error?reject(error):resolve(file);};
  const cancel=()=>finish(selectionError('File selection was cancelled. No upload was started.','file_selection_cancelled'));
  const abort=()=>cancel();
  const change=()=>{
   if(signal?.aborted){cancel();return;}if(Date.now()-started>=timeoutMs){finish(selectionError('File selection timed out. No upload was started.','file_selection_timeout'));return;}
   const files=input.files;if(!files||files.length!==1){cancel();return;}const file=files[0];
   if(!Number.isSafeInteger(file.size)||file.size<1||file.size>maximumBytes||typeof file.name!=='string'||!file.name||file.name.length>180||/[\\/\x00-\x1f\x7f]/.test(file.name)){finish(selectionError('Choose one named original up to25MiB. Larger files need bounded capture or an already retained original.','file_selection_invalid'));return;}
   finish(null,file);
  };
  const blur=()=>{wasBlurred=true;};
  const focus=()=>{if(wasBlurred)focusTimer=window.setTimeout(()=>{if(!input.files?.length)cancel();},200);};
  signal?.addEventListener('abort',abort,{once:true});window.addEventListener('blur',blur);window.addEventListener('focus',focus);input.addEventListener('change',change);input.addEventListener('cancel',cancel);window.document.body.append(input);
  timer=window.setTimeout(()=>finish(selectionError('File selection timed out. No upload was started.','file_selection_timeout')),timeoutMs);
  try{input.click();}catch{finish(selectionError('Open file selection from a current user action. No upload was started.','file_picker_unavailable'));}
 });
}
