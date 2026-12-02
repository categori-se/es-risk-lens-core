import {publicAttributionUrl} from './public-source-attribution.js';

export const accountContextFormat = 'esia-account-context-v1';
export const portfolioImportColumns = ['id','title','country','sector','status','url'];
const clean = (value,limit=500) => typeof value==='string' ? value.trim().slice(0,limit) : '';
const fail = message => {throw Error(message);};
export function demoAccountContext(accountId) {
  const defaults={acct_ifc:{account:'ifc',label:'IFC'},acct_world_bank_demo:{account:'world-bank',label:'World Bank'},acct_dfc_demo:{account:'dfc',label:'DFC'},acct_miga_demo:{account:'miga',label:'MIGA'}};
  return defaults[accountId] || null;
}
export function validateAccountContext(input,{accountId}={}) {
  if (!input || input.format!==accountContextFormat || !accountId || input.accountId!==accountId) fail('This portfolio configuration must name the selected account.');
  const source=input.source;
  if (!source || !clean(source.title) || !clean(source.publisher) || !publicAttributionUrl(source.url) || !/^\d{4}-\d{2}-\d{2}$/.test(source.asOf||'') || !Number.isFinite(Date.parse(source.asOf+'T00:00:00Z')) || new Date(source.asOf+'T00:00:00Z').toISOString().slice(0,10)!==source.asOf) fail('Record the source title, publisher, public source URL and edition date.');
  if (!Array.isArray(input.records) || !input.records.length || input.records.length>5000) fail('Import between 1 and 5,000 portfolio records.');
  const ids=new Set(),records=input.records.map((row,index)=>{
    const id=clean(row?.id,128),title=clean(row?.title,500),url=publicAttributionUrl(row?.url);
    if (!id||row.id.trim().length>128||!title||!url||ids.has(id.toLowerCase())) fail(`Row ${index+1} needs a unique ID (up to 128 characters), title and public attribution URL.`);
    ids.add(id.toLowerCase());
    const country=clean(row.country,200).toUpperCase();
    if (row.country && !/^[A-Z]{3}$/.test(country)) fail(`Row ${index+1}: use a three-letter country code or leave it blank.`);
    return {id,title,url,country,sector:clean(row.sector,160),status:clean(row.status,160),category:clean(row.category,100)};
  });
  const result={format:accountContextFormat,accountId,source:{title:clean(source.title),publisher:clean(source.publisher),url:publicAttributionUrl(source.url),asOf:source.asOf,unit:clean(source.unit,100)||'Portfolio records',coverage:clean(source.coverage,2000)||'User-imported source edition; completeness and classifications require review.'},records};
  if (JSON.stringify(result).length>2_000_000) fail('Use a smaller reviewed import (up to 2 MB).');
  return result;
}
export function accountContextTemplate(accountId) {
  return {format:accountContextFormat,accountId,source:{title:'',publisher:'',url:'',asOf:'',unit:'Portfolio records',coverage:''},records:[{id:'',title:'',country:'',sector:'',status:'',url:''}]};
}
export function accountContextStorageKey(scope) {
  if (!['preview','hosted','local'].includes(scope.mode)||!scope.actorId||!scope.accountId) fail('Select an authorized account before configuring portfolio context.');
  return 'esia.account-context.v1:'+JSON.stringify([scope.mode,scope.actorId,scope.accountId]);
}
export function loadAccountContext(storage,scope) {
  try {const raw=storage?.getItem(accountContextStorageKey(scope));return raw ? validateAccountContext(JSON.parse(raw),scope) : null;} catch {return null;}
}
export function saveAccountContext(storage,scope,input) {
  const profile=validateAccountContext(input,scope);
  if (!storage) fail('Browser session storage is unavailable. Export the reviewed configuration instead.');
  try {storage.setItem(accountContextStorageKey(scope),JSON.stringify(profile));} catch {fail('The session could not retain this import. Export it or use a smaller file.');}
  return profile;
}
export function removeAccountContext(storage,scope) {
  if (!storage) fail('Browser session storage is unavailable.');
  storage.removeItem(accountContextStorageKey(scope));
}
export function importedPortfolio(profile,id='imported') {
  return {account:{id,label:profile.source.publisher,name:profile.source.title},
    source:{id,count:profile.records.length,...profile.source},
    rows:profile.records.map(r=>[r.id,r.title,r.country,r.sector,r.status,null,null,r.url,r.category,null])};
}
