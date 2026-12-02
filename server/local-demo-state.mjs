import {readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
export const localDemoNotice='Demo simulation: fictional evidence and simulated human reviews. These records do not establish real project performance or institutional approval.';
export function readLocalDemoState(directory,accountId,projectId){
 try{const path=join(directory,'demo-pilot','manifest.json'),stat=lstatSync(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>256000)return null;const state=JSON.parse(readFileSync(path,'utf8')),entry=state.entries?.[accountId];if(state.format!=='esia-local-demo-pilot-v1'||!entry||entry.status!=='complete'||projectId&&entry.projectId!==projectId)return null;return {simulation:true,notice:localDemoNotice,accountId,projectId:entry.projectId,engagementId:entry.engagementId,variant:entry.variant,counts:entry.counts};}catch(error){if(error.code==='ENOENT')return null;throw error;}
}
