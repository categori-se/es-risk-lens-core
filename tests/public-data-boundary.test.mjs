import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('deployed Core starts without institutional criteria, project, transaction or maintained form catalogues',async()=>{
 for(const [path,key] of [["src/lib/framework-register.js","frameworks"],["src/lib/framework-records-wb-adb.js","wbAdbFrameworks"],["src/lib/framework-records-ifc-other.js","ifcOtherFrameworks"],["src/lib/framework-current-afdb-ebrd.js","currentAfdbEbrdFrameworks"],["src/lib/framework-afdb-2013.js","afdb2013Framework"],["src/lib/institution-records.js","institutionDirectory"],["src/lib/project-identity-catalogue.js","projectIdentityCatalogue"],["src/lib/monitoring-template-library.js","monitoringTemplateFamilies"]]){
  const value=(await import('../'+path))[key];
  assert.ok(value===null||typeof value==='object'&&Object.keys(value).length===0,path+' must be an empty separately configured input');
 }
 for(const path of ["src/data/account-portfolio-world.json","src/data/account-portfolio.json","src/data/account-risk-context.json","src/data/portfolio-benchmark.json","src/data/project-lifecycle-template-views.json","src/data/resource-library-catalog.json"]){
  const value=JSON.parse(await readFile(new URL('../'+path,import.meta.url),'utf8'));
  const inspect=(item,location)=>{if(Array.isArray(item))assert.equal(item.length,0,location+' must not bundle a record collection');else if(item&&typeof item==='object')for(const [key,child]of Object.entries(item))inspect(child,location+'.'+key);};
  inspect(value,path);
 }
});
