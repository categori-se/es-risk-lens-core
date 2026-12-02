// Community app presentation sources. Account routing and persistence belong to
// the owning service; this module never fetches a stylesheet or another asset.
export const appStylesheetLimits=Object.freeze({sourceBytes:64*1024,profiles:20,versions:100,totalSourceBytes:8*1024*1024,commands:1000,selected:10});
const fail=message=>{throw Object.assign(Error(message),{status:400});};
export function appStylesheetId(value,label='App'){
 if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(value)||['__proto__','constructor','prototype'].includes(value))fail(`${label} must be an exact identifier.`);
 return value;
}
export function appStylesheetText(value,label='Name',maximum=200,{empty=false}={}){
 if(typeof value!=='string'||value.length>maximum||/[\x00-\x1f\x7f]/.test(value)||!empty&&!value.trim())fail(`${label} must be ${empty?'':'nonempty '}text of at most ${maximum} characters.`);
 return value.trim();
}
/** A deliberately local CSS subset. Escape sequences are excluded so token
 * spelling cannot conceal imports, URL functions or global resource rules. */
export function validateAppStylesheet(css){
 if(typeof css!=='string'||!css.trim()||new TextEncoder().encode(css).length>appStylesheetLimits.sourceBytes||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(css))fail('Supply a nonempty CSS source of at most 64 KiB.');
 // HTML parses style end tags before CSS comments or strings. Reject markup
 // even inside comments before this source is placed in a sandboxed preview.
 if(css.includes('<'))fail('Use literal CSS without HTML markup.');
 let text='',quote='',comment=false;const stack=[];
 for(let index=0;index<css.length;index++){
  const char=css[index],next=css[index+1];
  if(comment){if(char==='*'&&next==='/'){comment=false;index++;}continue;}
  if(!quote&&char==='/'&&next==='*'){comment=true;index++;continue;}
  if(char==='\\'||char==='<')fail('Use literal CSS without escapes or HTML markup.');
  text+=char;
  if(quote){if(char===quote)quote='';else if(char==='\n'||char==='\r')fail('CSS strings must close on the same line.');continue;}
  if(char==='"'||char==="'"){quote=char;continue;}
  if(['{','(','['].includes(char))stack.push(char);
  else if(['}',')',']'].includes(char)&&stack.pop()!==({'}':'{',')':'(',']':'['}[char]))fail('Close each CSS rule, bracket and function.');
 }
 if(comment||quote||stack.length)fail('Close each CSS comment, string and rule.');
 const code=text.replace(/"[^"\r\n]*"|'[^'\r\n]*'/g,'""');
 if(/\b(?:url|src|image|image-set|-webkit-image-set|expression|paint|element|-moz-element)\s*\(/i.test(code)||/(?:javascript|vbscript)\s*:|(?:^|[;{\s])(?:behavior|-moz-binding)\s*:/i.test(code))fail('Stylesheets must use local presentation rules without URLs, imports or executable CSS.');
 for(const match of code.matchAll(/@([A-Za-z_-][A-Za-z0-9_-]*)/g))if(!['media','supports','container'].includes(match[1].toLowerCase()))fail('Only @media, @supports and @container rules are supported inside an app stylesheet.');
 if(!text.includes('{'))fail('Supply at least one CSS rule.');
 return css;
}

const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export function appStylesheetPreviewDocument(css,{title='Stylesheet preview'}={}){
 validateAppStylesheet(css);
 return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src 'none'; img-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'"><title>${escapeHtml(title)}</title><style>@scope ([data-app-preview]) {${css}}</style></head><body><main data-app-preview><header><h1>${escapeHtml(title)}</h1><p>Example app content</p></header><nav aria-label="Example navigation"><button type="button">Documents</button> <button type="button">Reviews</button></nav><section><h2>Source register</h2><table><thead><tr><th>Document</th><th>State</th></tr></thead><tbody><tr><td>Consultation report</td><td>Ready for review</td></tr><tr><td>Project description</td><td>Reviewed</td></tr></tbody></table><label>Document title <input value="Consultation report"></label><p><a href="#example">Example link</a></p></section></main></body></html>`;
}
const applied=new WeakMap();let nextScope=0;
/** Every rule stays inside the supplied app root. The sibling style element
 * survives normal app rerenders and is removed on dispose or replacement. */
export function applyAppStylesheet(root,active){
 if(!root?.ownerDocument||!root.parentNode)throw TypeError('Choose a mounted app root for stylesheet application.');
 const sheets=active?.sheets??[];
 if(!Array.isArray(sheets)||sheets.length>appStylesheetLimits.selected)fail('Choose a bounded stack of pinned stylesheet versions.');
 for(const sheet of sheets)validateAppStylesheet(sheet.css);
 applied.get(root)?.dispose();
 if(!sheets.length)return {dispose(){}};
 const token=`app-style-${++nextScope}`,attribute='data-app-stylesheet-scope',previous=root.getAttribute(attribute),style=root.ownerDocument.createElement('style');
 root.setAttribute(attribute,token);style.dataset.appStylesheet='';style.textContent=sheets.map(sheet=>`@scope ([${attribute}="${token}"]) {\n${sheet.css}\n}`).join('\n');root.after(style);
 let disposed=false;const handle={dispose(){if(disposed)return;disposed=true;style.remove();if(root.getAttribute(attribute)===token){if(previous===null)root.removeAttribute(attribute);else root.setAttribute(attribute,previous);}if(applied.get(root)===handle)applied.delete(root);}};
 applied.set(root,handle);return handle;
}
