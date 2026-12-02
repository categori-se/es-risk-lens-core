// The editor never evaluates source. Execution is owned by the isolated runtime.
const assetRoot='/notebook-editor-assets/';
const extensions={md:'markdown',markdown:'markdown',html:'html',htm:'html',css:'css',scss:'scss',less:'less',json:'json',jsonc:'json',ipynb:'json',geojson:'json',js:'javascript',mjs:'javascript',cjs:'javascript',jsx:'javascript',ts:'typescript',tsx:'typescript',yaml:'yaml',yml:'yaml',xml:'xml',svg:'xml',py:'python',r:'r',sh:'shell',bash:'shell',sql:'sql',ini:'ini',toml:'ini'};
export const workspaceEditorLanguage=path=>extensions[String(path||'').split('.').pop().toLowerCase()]||'plaintext';
const languageFor=(path,language)=>({ojs:'javascript',js:'javascript',ts:'typescript',md:'markdown'}[language]||language||workspaceEditorLanguage(path));
let loading;
const models=new Map();
export function releaseWorkspaceCodeEditorModels(prefix){
  if(typeof prefix!=='string'||!prefix)return;
  for(const[key,entry]of models)if((key===prefix||key.startsWith(prefix+':'))&&!entry.users){entry.model.dispose();models.delete(key);}
}
const safeFile=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/.test(value);

export async function loadWorkspaceCodeEditor(view=globalThis){
  if(!loading)loading=(async()=>{
    const response=await view.fetch(assetRoot+'manifest.json',{credentials:'same-origin',cache:'no-cache'});
    if(!response.ok)throw Error('The syntax editor is unavailable. Source editing remains available.');
    const manifest=await response.json(),url=key=>{if(!safeFile(manifest[key]))throw Error('Invalid syntax editor asset.');return new URL(assetRoot+manifest[key],view.location.origin).href;};
    const doc=view.document;let css=doc.querySelector('link[data-workspace-editor-css]');
    if(!css){css=doc.createElement('link');css.rel='stylesheet';css.href=url('css');css.dataset.workspaceEditorCss='';doc.head.append(css);}
    const workers={json:'json.worker',css:'css.worker',scss:'css.worker',less:'css.worker',html:'html.worker',javascript:'ts.worker',typescript:'ts.worker'};
    view.MonacoEnvironment={getWorker:(_,label)=>new view.Worker(url(workers[label]||'editor.worker'),{type:'module',name:'esia-source-'+label})};
    // Variable module URL is the retained manifest closure, never notebook input.
    const kit=await import(url('editor'));
    for(const defaults of [kit.javascriptDefaults,kit.typescriptDefaults].filter(Boolean)){
      defaults.setCompilerOptions({...defaults.getCompilerOptions(),types:[],typeRoots:[],allowNonTsExtensions:true});
      defaults.setEagerModelSync(false);
      defaults.setWorkerOptions({...defaults.getWorkerOptions?.(),customWorkerPath:undefined});
    }
    return kit;
  })().catch(error=>{loading=null;throw error;});
  return loading;
}

/** Stable canonical model keys retain per-file undo and cursor across open tabs.
 * At most 64 detached models remain in memory; no drafts enter browser storage. */
export function mountWorkspaceCodeEditor(host,{path='',content='',readOnly=false,onChange,onSave,modelKey,language,ariaLabel='Source Editor',compact=false,onRun,completions=[],loadKit}={}){
  if(!host)throw Error('Choose a source editor container.');
  const doc=host.ownerDocument,view=doc.defaultView;
  let value=String(content),locked=Boolean(readOnly),mode=languageFor(path,language),editor,record,listener,completionProvider,disposed=false,syncing=false,monaco;
  const completionNames=value=>[...new Set(Array.isArray(value)?value:[])].filter(name=>typeof name==='string'&&/^[A-Za-z_$][\w$]{0,127}$/.test(name)).slice(0,300);
  let names=completionNames(completions);
  const identity=String(modelKey||'editor-'+view.crypto.randomUUID());
  host.classList.add('workspace-code-editor');host.classList.toggle('workspace-code-editor-compact',Boolean(compact));
  const fallback=doc.createElement('textarea');fallback.className='workspace-code-fallback';fallback.value=value;fallback.readOnly=locked;fallback.spellcheck=false;fallback.setAttribute('aria-label',ariaLabel);fallback.setAttribute('autocapitalize','off');fallback.setAttribute('autocomplete','off');
  fallback.addEventListener('input',()=>{if(locked)return;value=fallback.value;onChange?.(value);});
  fallback.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();onSave?.();}
    if(event.shiftKey&&event.key==='Enter'&&onRun){event.preventDefault();onRun();}
    if(event.key==='Tab'&&!event.shiftKey&&!locked){event.preventDefault();const from=fallback.selectionStart,to=fallback.selectionEnd;fallback.setRangeText('  ',from,to,'end');value=fallback.value;onChange?.(value);}
  });
  host.replaceChildren(fallback);
  const media=view.matchMedia?.('(prefers-color-scheme: dark)');
  function color(variable,fallbackColor){
    const probe=doc.createElement('span');probe.style.color=`var(${variable},${fallbackColor})`;host.append(probe);const value=view.getComputedStyle(probe).color;probe.remove();
    const match=/rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(value);return match?'#'+match.slice(1,4).map(v=>Number(v).toString(16).padStart(2,'0')).join(''):fallbackColor;
  }
  function theme(){
    if(!monaco||disposed)return;
    const background=color('--surface','#ffffff'),ink=color('--ink','#17252a'),muted=color('--muted','#647077'),border=color('--line','#d2dcdf'),accent=color('--green','#165c3a'),raised=color('--surface-2','#edf3f0');
    const rgb=background.slice(1).match(/../g)?.map(x=>parseInt(x,16))||[255,255,255],dark=(rgb[0]*299+rgb[1]*587+rgb[2]*114)/1000<128;
    monaco.editor.defineTheme('esia-workspace',{base:dark?'vs-dark':'vs',inherit:true,rules:[],colors:{'editor.background':background,'editor.foreground':ink,'editorGutter.background':background,'editorLineNumber.foreground':muted,'editorLineNumber.activeForeground':ink,'editorCursor.foreground':accent,'editor.selectionBackground':accent+'40','editor.inactiveSelectionBackground':raised,'editor.lineHighlightBackground':raised,'editorIndentGuide.background1':border,'editorWidget.background':background,'editorWidget.foreground':ink,'editorWidget.border':border,'input.background':background,'input.foreground':ink,'input.border':border,'focusBorder':accent,'dropdown.background':background,'dropdown.foreground':ink,'dropdown.border':border}});
    monaco.editor.setTheme('esia-workspace');
  }
  media?.addEventListener('change',theme);
  function suggest(){
    completionProvider?.dispose();completionProvider=undefined;
    if(!monaco||!record||!['javascript','typescript'].includes(mode))return;
    completionProvider=monaco.languages.registerCompletionItemProvider(mode,{provideCompletionItems(model,position){
      if(model!==record.model)return {suggestions:[]};
      const word=model.getWordUntilPosition(position),range={startLineNumber:position.lineNumber,endLineNumber:position.lineNumber,startColumn:word.startColumn,endColumn:word.endColumn};
      return {suggestions:names.filter(name=>name.toLowerCase().startsWith(word.word.toLowerCase())).map(name=>({label:name,kind:monaco.languages.CompletionItemKind.Variable,insertText:name,range,detail:'Notebook',sortText:'000-'+name}))};
    }});
  }
  const observer=new view.MutationObserver(()=>theme());observer.observe(doc.documentElement,{attributes:true,attributeFilter:['data-app-theme','data-theme','class','style']});
  void (loadKit?Promise.resolve(loadKit(view)):loadWorkspaceCodeEditor(view)).then(kit=>{
    if(disposed||!host.isConnected)return;monaco=kit.monaco;theme();
    record=models.get(identity);
    if(!record){const model=monaco.editor.createModel(value,mode,monaco.Uri.from({scheme:'esia-notebook',authority:'source',path:'/'+encodeURIComponent(identity)}));record={model,users:0,viewState:null};models.set(identity,record);}
    if(record.model.getValue()!==value)record.model.setValue(value);
    if(record.model.getLanguageId()!==mode)monaco.editor.setModelLanguage(record.model,mode);
    record.users++;record.touched=Date.now();
    const wasFocused=doc.activeElement===fallback;host.replaceChildren();
    editor=monaco.editor.create(host,{model:record.model,theme:'esia-workspace',automaticLayout:true,readOnly:locked,fontSize:13,lineHeight:21,fontFamily:'Menlo, Consolas, monospace',minimap:{enabled:false},lineNumbers:compact?'off':'on',lineNumbersMinChars:3,glyphMargin:false,folding:!compact,scrollBeyondLastLine:false,wordWrap:'on',tabSize:2,insertSpaces:true,autoIndent:'full',autoClosingBrackets:'languageDefined',bracketPairColorization:{enabled:true},padding:{top:compact?6:10,bottom:compact?6:10},overviewRulerLanes:0,renderLineHighlight:'gutter',stickyScroll:{enabled:false},ariaLabel,accessibilitySupport:'auto',fixedOverflowWidgets:true});
    if(record.viewState)editor.restoreViewState(record.viewState);
    listener=record.model.onDidChangeContent(()=>{if(syncing||locked||disposed)return;value=record.model.getValue();onChange?.(value);});
    suggest();
    editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.KeyS,()=>onSave?.());
    if(onRun)editor.addCommand(monaco.KeyMod.Shift|monaco.KeyCode.Enter,()=>onRun());
    if(compact){const fit=()=>{host.style.height=Math.min(420,Math.max(42,editor.getContentHeight()))+'px';editor.layout();};editor.onDidContentSizeChange(fit);fit();}
    if(wasFocused)editor.focus();
  }).catch(error=>{if(disposed)return;host.dataset.editorFallback='true';host.title=error.message;});
  return {
    update(next={}){
      if(disposed)return;
      if(next.content!==undefined){value=String(next.content);fallback.value=value;if(editor&&record.model.getValue()!==value){syncing=true;try{record.model.pushEditOperations([],[{range:record.model.getFullModelRange(),text:value}],()=>null);}finally{syncing=false;}}}
      if(next.readOnly!==undefined){locked=Boolean(next.readOnly);fallback.readOnly=locked;editor?.updateOptions({readOnly:locked});}
      if(next.language!==undefined||next.path!==undefined){path=next.path??path;language=next.language??language;mode=languageFor(path,language);if(record&&record.model.getLanguageId()!==mode)monaco.editor.setModelLanguage(record.model,mode);suggest();}
      if(next.completions!==undefined){names=completionNames(next.completions);suggest();}
      theme();
    },
    getValue:()=>editor?record.model.getValue():value,
    focus(){if(editor)editor.focus();else fallback.focus();},
    dispose(){if(disposed)return;disposed=true;observer.disconnect();media?.removeEventListener('change',theme);completionProvider?.dispose();if(record){record.viewState=editor?.saveViewState();listener?.dispose();record.users=Math.max(0,record.users-1);record.touched=Date.now();}editor?.dispose();host.replaceChildren();
      const inactive=[...models].filter(([,entry])=>!entry.users).sort((a,b)=>a[1].touched-b[1].touched);while(inactive.length>64){const [key,entry]=inactive.shift();entry.model.dispose();models.delete(key);}
    }
  };
}
