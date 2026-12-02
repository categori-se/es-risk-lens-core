import {workspaceNotebookTools,createWorkspaceNotebookRuntime} from './workspace-notebook-runtime.js';
import {notebookBuiltinModuleSource} from './workspace-notebook-builtin-exports.js';

const local=name=>typeof name==='string'&&/^(?:\.\.?\/|\/)/.test(name);
export function resolveFrameworkFile(from,name){
  if(typeof name!=='string'||!name||/[\\\x00-\x1f%?#]/.test(name)||/^[\w+.-]+:/.test(name)||name.startsWith('//'))throw Error('Use a source-project relative file path.');
  const parts=name.startsWith('/')?[]:from.split('/').slice(0,-1);
  for(const part of name.split('/'))if(part==='..'){if(!parts.length)throw Error('The import leaves this source project.');parts.pop();}else if(part&&part!=='.')parts.push(part);
  return parts.join('/');
}
const dataModule=source=>'data:text/javascript;charset=utf-8,'+encodeURIComponent(source);
const dataFile=(source,type)=>`data:${type};charset=utf-8,${encodeURIComponent(source)}`;
const typeFor=path=>/\.json$/i.test(path)?'application/json':/\.csv$/i.test(path)?'text/csv':/\.tsv$/i.test(path)?'text/tab-separated-values':/\.svg$/i.test(path)?'image/svg+xml':'text/plain';
const builtins={
  'npm:@observablehq/inputs':dataModule('const i=globalThis.__esiaNotebookBuiltins.Inputs;export const range=i.range,select=i.select,radio=i.radio,checkbox=i.checkbox,toggle=i.toggle,text=i.text,textarea=i.textarea,number=i.number,date=i.date,color=i.color,search=i.search,table=i.table,form=i.form,button=i.button,input=i.input;'),
  'npm:htl':dataModule('export const html=globalThis.__esiaNotebookBuiltins.html,svg=globalThis.__esiaNotebookBuiltins.svg;'),
  'observablehq:stdlib':dataModule('export const FileAttachment=globalThis.__esiaNotebookBuiltins.FileAttachment;')
};
const d3Module=dataModule(notebookBuiltinModuleSource('d3'));
const plotModule=dataModule(notebookBuiltinModuleSource('Plot'));
for(const name of ['d3','npm:d3','d3@7.9.0','npm:d3@7.9.0'])builtins[name]=d3Module;
for(const name of ['@observablehq/plot','npm:@observablehq/plot','@observablehq/plot@0.6.17','npm:@observablehq/plot@0.6.17'])builtins[name]=plotModule;
/** Framework's browser cell semantics, with project-local modules and files.
 * Configuration programs, package installation and server loaders never run. */
export async function prepareFrameworkPreview(files,entryPath,{tools}={}){
  tools??=(await workspaceNotebookTools()).tools;
  if(!Array.isArray(files)||files.length>64||files.some(file=>typeof file.path!=='string'||typeof file.content!=='string')||files.reduce((size,file)=>size+file.content.length,0)>150000)throw Error('Framework preview source exceeds the notebook limit.');
  const sources=new Map(files.map(file=>[file.path,file.content]));
  if(!/\.md$/i.test(entryPath)||!sources.has(entryPath))throw Error('Choose a Markdown page to preview.');
  const source=sources.get(entryPath).replace(/^\uFEFF/,'').replace(/^---\r?\n[\s\S]*?\r?\n---\s*\r?\n/,'');
  const markdown=new tools.MarkdownIt({html:true}),tokens=markdown.parse(source,{}),lines=source.split('\n'),cells=[];
  let cursor=0;
  const addMarkdown=end=>{const value=lines.slice(cursor,end).join('\n');if(value.trim())cells.push({id:'page-'+cells.length,type:'markdown',language:'markdown',source:value});};
  for(const token of tokens){
    if(token.type!=='fence'||!token.map)continue;
    const language=token.info.trim().match(/^(js|javascript|ts|typescript|html|svg|tex|dot)(?:\s|$)/)?.[1];
    if(!language||/\brun\s*=\s*(?:"false"|'false'|false)(?:\s|$)/i.test(token.info))continue;
    addMarkdown(token.map[0]);
    cells.push({id:'page-'+cells.length,type:'code',language:({js:'javascript',ts:'typescript',svg:'html'})[language]||language,source:token.content});
    if(/\becho\s*=\s*(?:"true"|'true'|true)(?:\s|$)/i.test(token.info))cells.push({id:'page-'+cells.length,type:'markdown',source:'```'+language+'\n'+token.content+'\n```'});
    cursor=token.map[1];
  }
  addMarkdown(lines.length);
  const modules=new Map(),stack=new Set();
  function importUrl(name,from=entryPath){
    if(Object.hasOwn(builtins,name))return builtins[name];
    if(!local(name))throw Error(`Import ${name} is not bundled in this offline preview.`);
    let path=resolveFrameworkFile(from,name);
    if(!sources.has(path)&&!path.endsWith('.js')&&sources.has(path+'.js'))path+='.js';
    if(modules.has(path))return modules.get(path);
    if(stack.has(path))throw Error(`Cyclic module import at ${path} needs the native Framework build.`);
    const source=sources.get(path);if(source===undefined)throw Error(`Source file not found: ${path}`);
    if(!/\.m?js$/i.test(path))throw Error(`Module ${path} requires the native Framework build. Browser preview accepts JavaScript modules.`);
    stack.add(path);
    try{
      const ast=tools.parse(source,{ecmaVersion:'latest',sourceType:'module'}),changes=[];
      function walk(node){
        if(!node||typeof node!=='object')return;
        if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type)&&node.source)changes.push([node.source.start,node.source.end,JSON.stringify(importUrl(node.source.value,path))]);
        if(node.type==='ImportExpression'){
          if(node.source.type!=='Literal'||typeof node.source.value!=='string')throw Error(`Use a literal module import in ${path}.`);
          changes.push([node.source.start,node.source.end,JSON.stringify(importUrl(node.source.value,path))]);
        }
        if(node.type==='MemberExpression'&&node.object?.type==='MetaProperty'&&node.object.meta.name==='import'&&node.property?.name==='url')changes.push([node.start,node.end,JSON.stringify('https://notebook.invalid/'+path)]);
        for(const[key,value]of Object.entries(node))if(!['start','end'].includes(key)){if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value);}
      }
      walk(ast);let rewritten=source;
      for(const[start,end,value]of changes.sort((a,b)=>b[0]-a[0]))rewritten=rewritten.slice(0,start)+value+rewritten.slice(end);
      const url=dataModule(rewritten);modules.set(path,url);return url;
    }finally{stack.delete(path);}
  }
  const attachments=[];
  // Register only the notebook's explicit source tree, never account files.
  for(const[path,content]of sources){
    const url=dataFile(content,typeFor(path));attachments.push({name:path,url,type:typeFor(path)});
    const parent=entryPath.split('/').slice(0,-1).join('/');
    if(path.startsWith(parent+'/'))attachments.push({name:'./'+path.slice(parent.length+1),url,type:typeFor(path)});
  }
  const dependencyFiles=attachments.filter(file=>!/[.](?:[cm]?js|ts|tsx|jsx|md|html)$/i.test(file.name)&&file.name!=='package.json').map(file=>file.name);
  return {cells,attachments,dependencyFiles,resolveImport:name=>importUrl(name),warnings:['Browser preview runs reactive Markdown and JavaScript. Configuration, loaders, npm installation and deployment use the downloaded native Framework project.']};
}
export function createWorkspaceFrameworkPreview(root,{onStatus}={}){
  let sequence=0,disposed=false;
  const runtime=createWorkspaceNotebookRuntime(root,{onStatus});
  return {async update(files,entryPath){const current=++sequence;const prepared=await prepareFrameworkPreview(files,entryPath);if(disposed||current!==sequence)return;await runtime.run(prepared.cells,prepared);return {warnings:prepared.warnings};},stop(){sequence++;runtime.stop();},dispose(){disposed=true;sequence++;runtime.dispose();}};
}
