// Filing changes project navigation, while native IDs continue to identify
// the original custody record for every command and exact-original read.
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,192}$/.test(value)&&!value.includes('..');
export function documentProjectScope(document){
  if(!document||!['project_id','account_id'].every(key=>id(document[key]))||document.workspace_id!==undefined&&!id(document.workspace_id))return null;
  const native={projectId:document.project_id,accountId:document.account_id,workspaceId:document.workspace_id};
  const fields=['effective_project_id','effective_account_id','effective_workspace_id'];
  if(!fields.some(key=>Object.hasOwn(document,key)))return document.document_project_association?null:native;
  if(!fields.every(key=>id(document[key])))return null;
  const scope={projectId:document.effective_project_id,accountId:document.effective_account_id,workspaceId:document.effective_workspace_id};
  const changed=Object.keys(native).some(key=>native[key]!==scope[key]);
  if(changed){
    const head=document.document_project_association;
    if(!head||head.schemaVersion!==1||!Number.isSafeInteger(head.associationRevision)||head.associationRevision<1||head.projectId!==scope.projectId||head.accountId!==scope.accountId||head.workspaceId!==scope.workspaceId)return null;
    if(document.custody_project_id!==native.projectId||document.custody_account_id!==native.accountId||document.custody_workspace_id!==native.workspaceId)return null;
  }
  return scope;
}
export function documentBelongsToProject(document,project){
  const scope=documentProjectScope(document);
  return Boolean(scope&&project&&scope.projectId===project.project_id&&scope.accountId===project.account_id&&(!project.workspace_id||scope.workspaceId===project.workspace_id));
}
