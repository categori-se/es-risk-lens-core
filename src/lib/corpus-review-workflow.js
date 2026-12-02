// Human decisions remain independent: identical bytes do not establish legal
// incorporation, lender reliance, source rights or project identity.
export const sourceRelationshipTypes=Object.freeze([
 ['same_document_different_endpoints','Same document, different publication endpoints'],
 ['same_content_different_files','Same substantive document / edition, different files'],
 ['intentional_account_duplicate','Intentional copies in separate owning accounts'],
 ['shared_record_reference','One shared record, referenced by several accounts'],
 ['client_evidence_used_by_lender','Client evidence used in lender due diligence / ESAP'],
 ['agreement_contains_esap','Loan agreement contains or incorporates the ESAP'],
 ['shared_esap_agreement','Common ESAP expressly incorporated in lender agreements'],
 ['distinct_esap_agreements','Different ESAPs or lender-specific ESAP terms'],
 ['amends_esap_agreement','Later agreement amends or replaces an ESAP']
]);
export const sourceUseRights=Object.freeze([
 ['extraction','Text extraction'],['ai','AI analysis'],['training','Model training'],
 ['redistribution','Redistribution'],['remoteAllowed','External AI processing'],
 ['customerNetworkAllowed','Customer-network AI processing']
]);
export function sourceCopyComparison(left,right){
 const a=left?.original,b=right?.original;
 if(!a||!b||!left.artifact_id||!right.artifact_id||![a.sha256,b.sha256].every(value=>/^[a-f0-9]{64}$/.test(value||''))||![a.size_bytes,b.size_bytes].every(value=>Number.isSafeInteger(value)&&value>0))return {status:'unresolved',label:'Exact originals not established'};
 if(left.artifact_id===right.artifact_id)return a.sha256===b.sha256&&a.size_bytes===b.size_bytes&&left.account_id===right.account_id&&left.project_id===right.project_id?{status:'shared_reference',label:'One native record; shared references do not require another copy'}:{status:'unresolved',label:'Conflicting identity or custody for one native record; refresh before comparing'};
 const same=a.sha256===b.sha256&&a.size_bytes===b.size_bytes;
 return same?{status:'identical_bytes',label:left.account_id===right.account_id?'Identical bytes in separate records':'Identical bytes in separate owning accounts; retention intent requires review'}:{status:'different_bytes',label:'Different bytes; compare content, edition and scope'};
}
