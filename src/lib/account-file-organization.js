// Virtual folders for records the caller is already authorized to list. Folder
// membership never changes source identity, custody, sharing or review findings.
import {accountUsageRole,accountUsageRoles} from './account-policy.js';
import {documentAttributeVocabulary,normalizeDocumentAttributeSearch} from './document-attributes.js';

const descriptors = rows => Object.freeze(rows.map(([id,label,description])=>Object.freeze({id,label,description})));
const workflowGroups = descriptors([
  ['due_diligence','Due diligence','Assessment, appraisal and financing preparation, with plans and commitment baselines.'],
  ['monitoring_supervision','Monitoring and supervision','Construction, operations and closure oversight, with reference plans, agreements and implementation evidence.'],
  ['planning','Planning','Impact assessment, project design, management plans, action plans and agreements.'],
  ['implementation_operations','Implementation and operations','Construction, operations and closure work, including plans, commitments, action tracking and operational records.'],
  ['unclassified','Unclassified activity','Work activity has not been identified from the available document metadata.']
]);
export const filePurposeFolders = descriptors([
  ['impact_assessments','Impact assessments','Impact assessments, due diligence assessments and their summaries.'],
  ['management_plans','Management plans and frameworks','Management systems, plans, frameworks and procedures used across project stages.'],
  ['lender_commitments','Agreements and E&S commitments','Loan, financing and project agreements, amendments, schedules and ongoing commitments.'],
  ['action_plans_tracking','Action plans and tracking','E&S action plans, corrective actions and implementation tracking.'],
  ['monitoring_reports','Monitoring reports and audits','Periodic client, lender or independent monitoring, supervision reports and audits.'],
  ['operational_records','Operational records and logs','Implementation records, inspections, incidents, grievances, training and operational logs.'],
  ['other','Other files','Document purpose has not been identified in these folders.']
]);
const roleWorkflows = Object.freeze({
  lender:['due_diligence','monitoring_supervision','unclassified'],
  client_project:['planning','implementation_operations','unclassified'],
  practitioner:['due_diligence','monitoring_supervision','planning','implementation_operations','unclassified']
});
const activityWorkflows = Object.freeze({
  lender_due_diligence:'due_diligence',lender_monitoring:'monitoring_supervision',
  client_planning:'planning',client_implementation:'implementation_operations'
});
const relatedWorkflows = Object.freeze({due_diligence:'planning',monitoring_supervision:'implementation_operations',planning:'due_diligence',implementation_operations:'monitoring_supervision'});
const object = value => value!==null&&typeof value==='object'&&!Array.isArray(value);
const strings = value => (Array.isArray(value)?value:[value]).slice(0,50).filter(item=>typeof item==='string'&&item.trim()).map(item=>item.trim());
const fold = normalizeDocumentAttributeSearch;
const vocabularyIds = Object.fromEntries(Object.entries(documentAttributeVocabulary).map(([field,rows])=>
  [field,new Map(rows.flatMap(row=>row.map(alias=>[fold(alias),row[0]])))]));
const canonical = (field,value) => vocabularyIds[field]?.get(fold(value))||value;
const roleOf = value => {
  if(typeof value==='string')return accountUsageRoles.includes(value)?value:null;
  if(object(value)&&!Object.hasOwn(value,'account_usage_role')&&Object.hasOwn(value,'accountUsageRole'))return accountUsageRoles.includes(value.accountUsageRole)?value.accountUsageRole:null;
  return accountUsageRole(value);
};

export function accountFileWorkflowGroups(accountOrRole) {
  const allowed=roleWorkflows[roleOf(accountOrRole)]||['unclassified'];
  return workflowGroups.filter(group=>allowed.includes(group.id));
}

// These aliases identify existing registered document types, never filenames or
// free-form titles. Unreviewed classifier proposals are deliberately excluded.
const legacyTypes = new Map([
  ['impact_assessment','esia'],['assessment_summary','nts'],['assessment_appendix','esia'],
  ['environmental_social_review_summary','esrs'],['action_plan','esap'],
  ['management_system','esms'],['resettlement_plan','management_plan'],
  ['agreement_other','project_agreement'],['assessment_main_report','esia'],
  ['assessment_executive_summary','nts'],['original esia','esia'],['core esia','esia'],
  ['original esia annexes','esia'],['esia annexes','esia'],['original executive summary','nts'],
  ['original management plans','management_plan'],['independent e&s monitoring','monitoring_report'],
  ['client e&s monitoring','monitoring_report']
].map(([alias,id])=>[fold(alias),id]));
const purposeTypes = Object.freeze({
  impact_assessments:new Set(['esia','eia','iee','social_assessment','due_diligence','lender_due_diligence','esrs','nts']),
  management_plans:new Set(['esms','management_plan','management_framework']),
  lender_commitments:new Set(['loan_agreement','financing_agreement','project_agreement','guarantee_agreement','agreement_amendment','esap_schedule','commitment_register']),
  action_plans_tracking:new Set(['esap','corrective_action','action_tracking','commitment_register']),
  monitoring_reports:new Set(['monitoring_report','supervision_report','audit','lender_assessment']),
  operational_records:new Set(['operational_record','operational_log','monitoring_log','construction_record','closure_record','inspection_record','incident_log','grievance_log','training_record','disclosure'])
});
const baselineTypes = new Set([...purposeTypes.management_plans,...purposeTypes.lender_commitments,'esap']);
const laterTypes = new Set([...purposeTypes.monitoring_reports,...purposeTypes.operational_records,'corrective_action','action_tracking']);
const earlyStages = new Set(['origination','screening','planning','preparation','pre construction','design','assessment','due diligence','appraisal','commitment','financial close']);
const laterStages = new Set(['implementation','construction','commissioning','operation','operations','operational','restructuring','decommissioning','closure','post closure','exit']);
const sourceKindTypes = new Map([
  ...documentAttributeVocabulary.documentTypes.filter(row=>Object.values(purposeTypes).some(types=>types.has(row[0]))).flatMap(row=>row.map(alias=>[fold(alias),row[0]])),
  ...documentAttributeVocabulary.managementPlans.flatMap(row=>row.map(alias=>[fold(alias),'management_plan'])),
  ['indigenous peoples plan','management_plan'],['resettlement policy framework','management_plan'],
  ['resettlement planning framework','management_plan'],['land acquisition framework','management_plan']
]);

function documentMetadata(document) {
  const record=object(document?.record)?document.record:object(document)?document:{};
  const metadata={...(object(record.metadata)?record.metadata:{}),...(object(record.original_metadata)?record.original_metadata:{}),...(object(record.source_metadata)?record.source_metadata:{})};
  const attributes=record.document_attributes||record.documentAttributes||metadata.documentAttributes||{};
  const classification=record.classification||metadata.classification;
  const reviewed=object(classification)&&['human_confirmed','human_modified'].includes(classification.status)?classification.reviewedProfile:null;
  const assignedTypes=strings(attributes.documentTypes);
  const rawTypes=assignedTypes.length?assignedTypes:strings(reviewed?.documentType||metadata.documentType||record.documentType);
  const types=new Set(rawTypes.map(value=>legacyTypes.get(fold(value))||canonical('documentTypes',value)));
  const kind=metadata.documentMetadata?.document_kind||record.documentMetadata?.document_kind;
  // A bounded, typed source observation can help find a file before intake
  // review. It remains an unreviewed hint and never replaces assigned metadata.
  const sourceKind=rawTypes.length===0&&kind?.status==='observed_unreviewed'&&typeof kind.value==='string'
    ?sourceKindTypes.get(fold(kind.value).replace(/^(?:draft|final) /,'')):null;
  if(sourceKind)types.add(sourceKind);
  const activities=strings(attributes.workActivities).map(value=>canonical('workActivities',value));
  const stages=strings(attributes.lifecycleStages).concat(strings(metadata.lifecycleStages??metadata.lifecycleStage),strings(record.lifecycleStages??record.lifecycleStage));
  for(const tag of strings(metadata.tags)) {
    const match=/^(?:lifecycle|stage)\s*:\s*(.+)$/i.exec(tag);
    if(match)stages.push(match[1]);
  }
  return {types,activities,stages:stages.map(fold),hasPlans:strings(attributes.managementPlans).length>0,hasMonitoring:strings(attributes.monitoringRoles).length>0,sourceKind:!!sourceKind};
}
function purposesFromMetadata({types,hasPlans}) {
  const ids=filePurposeFolders.filter(folder=>folder.id!=='other'&&(folder.id==='management_plans'&&hasPlans||[...types].some(type=>purposeTypes[folder.id]?.has(type)))).map(folder=>folder.id);
  return ids.length?ids:['other'];
}
function workflowsFromMetadata(metadata,accountOrRole) {
  const allowed=accountFileWorkflowGroups(accountOrRole).map(group=>group.id);
  let candidates,related=false;
  if(metadata.activities.length) {
    candidates=metadata.activities.map(activity=>activityWorkflows[activity]).filter(Boolean);
    // A shared client implementation record can be inspected in lender
    // monitoring, and a lender baseline can support client implementation.
    // Prefer the recorded viewpoint's activities whenever they are present.
    if(!candidates.some(id=>allowed.includes(id))&&['lender','client_project'].includes(roleOf(accountOrRole))) {
      candidates=candidates.map(id=>relatedWorkflows[id]);
      related=candidates.some(id=>allowed.includes(id));
    }
  } else {
    const {types,stages,hasPlans,hasMonitoring}=metadata;
    // Plans, action plans and agreements remain working baselines after approval.
    // Lifecycle metadata can add another stage without hiding those references.
    const baseline=hasPlans||[...types].some(type=>baselineTypes.has(type));
    const early=baseline||[...types].some(type=>purposeTypes.impact_assessments.has(type))||stages.some(stage=>earlyStages.has(stage));
    const later=baseline||hasMonitoring||[...types].some(type=>laterTypes.has(type))||stages.some(stage=>laterStages.has(stage));
    candidates=[...(early?['due_diligence','planning']:[]),...(later?['monitoring_supervision','implementation_operations']:[])];
  }
  const ids=allowed.filter(id=>candidates.includes(id));
  return {ids:ids.length?ids:['unclassified'],related};
}
export function documentFileWorkflowMemberships(document,accountOrRole) {
  return workflowsFromMetadata(documentMetadata(document),accountOrRole).ids;
}
export function documentFilePurposeMemberships(document) {
  return purposesFromMetadata(documentMetadata(document));
}
// The basis describes a virtual navigation choice. It is not an intake decision,
// accepted professional classification, compliance finding or fulfillment status.
export function documentFileOrganization(document,accountOrRole) {
  const metadata=documentMetadata(document),selection=workflowsFromMetadata(metadata,accountOrRole),workflowIds=selection.ids,purposeIds=purposesFromMetadata(metadata);
  return {workflowIds,purposeIds,classificationBasis:selection.related?'related_work_activity_view':metadata.activities.length?'explicit_work_activities':metadata.sourceKind?'source_kind_observation':workflowIds[0]==='unclassified'&&purposeIds[0]==='other'?'unclassified':'document_metadata'};
}
