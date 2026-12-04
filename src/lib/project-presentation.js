import {getDemoProjectGroup} from './demo-project-groups.js';

export const reservedAccountHandles=Object.freeze(['api','admin','auth','login','logout','me','settings','account','accounts','institution','institutions','workspace','workspaces','project','projects','public','demo']);
export function normalizeAccountHandle(value){
  if(typeof value!=='string')throw TypeError('Choose a readable account handle.');const handle=value.trim().replace(/^@/,'').toLowerCase();
  if(!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(handle)||handle.includes('..')||reservedAccountHandles.includes(handle)||/^(?:acct|project|ws|user)_/.test(handle))throw TypeError('Use 1–63 letters/digits with dot, underscore or hyphen; reserved names and identifier prefixes are unavailable.');return handle;
}
export function normalizeProjectSlug(value){if(typeof value!=='string'||!/^[a-z0-9][a-z0-9-]{0,119}$/.test(value))throw TypeError('Use a readable lowercase project slug of at most 120 letters/digits/hyphens.');return value;}
export function projectSlugFromName(name){return normalizeProjectSlug(String(name).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,120).replace(/-$/,''));}
export function commonDemoProjectName(project){if(['project_isdb_bisri','project_bic_bisri'].includes(project.project_id))return 'Bisri Dam';return (getDemoProjectGroup(project.project_id)?.name||project.name).trim().slice(0,200);}
export function presentationOriginKey(origin){if(!origin)return null;const keys=origin.kind==='demo_import'?['kind','collectionId','fixtureProjectId','institutionId']:origin.kind==='corpus_seed'?['kind','collectionId','candidateId']:['kind','collectionId','candidateId','institutionId','sourceAccountId','sourceProjectId'];return JSON.stringify(keys.map(key=>origin[key]??null));}
export function validateProjectOrigin(origin){
  if(!origin||typeof origin!=='object'||Array.isArray(origin)||Object.keys(origin).some(key=>!['kind','collectionId','candidateId','fixtureProjectId','institutionId','sourceAccountId','sourceProjectId'].includes(key))||!['demo_import','corpus_seed','institution_corpus_copy'].includes(origin.kind)||typeof origin.collectionId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(origin.collectionId)||origin.collectionId.includes('..'))throw TypeError('Use a bounded explicit imported-project origin.');
  if(origin.kind==='demo_import'&&(!/^project_[A-Za-z0-9_:-]+$/.test(origin.fixtureProjectId||'')||!(/^[a-z][a-z0-9_]{0,63}$/).test(origin.institutionId||'')))throw TypeError('A demo import needs its exact fixture/institution context.');
  if(origin.kind!=='demo_import'&&!/^esap-seed-\d{3}$/.test(origin.candidateId||''))throw TypeError('A corpus origin needs its exact candidate ID.');
  if(origin.kind==='institution_corpus_copy'&&(!origin.institutionId||!origin.sourceAccountId||!origin.sourceProjectId))throw TypeError('An institutional copy needs its exact source/institution origin.');return origin;
}
export function defaultProjectSlug(name,origin){const base=projectSlugFromName(name);return origin?.kind==='demo_import'?normalizeProjectSlug(`${base.slice(0,88)}-${origin.institutionId.replaceAll('_','-')}-review`):base;}
