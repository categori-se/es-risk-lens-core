import {canonicalCountryName,countryAliasGroups} from './country-aliases.js';

// Discovery attributes describe a document. They confer no authorship,
// independence, source rights, policy applicability or project ownership.
export const documentAttributeVocabulary = Object.freeze({
  documentTypes: [
    ['esia','Environmental and social impact assessment','ESIA'],
    ['eia','Environmental impact assessment','EIA'],
    ['iee','Initial environmental examination','IEE'],
    ['social_assessment','Social impact assessment','SIA'],
    ['due_diligence','Environmental and social due diligence assessment','ESDD','Independent consultant due diligence assessment'],
    ['esms','Environmental and social management system','ESMS'],
    ['lender_assessment','Assessment of lender performance','lender assessment'],
    ['lender_due_diligence','Lender due diligence assessment'],
    ['esrs','Lender environmental and social review summary','ESRS'],
    ['esap','Environmental and social action plan','ESAP'],
    ['loan_agreement','Loan / facility agreement'],
    ['financing_agreement','Financing / common terms agreement'],
    ['project_agreement','Project agreement'],
    ['guarantee_agreement','Guarantee agreement'],
    ['agreement_amendment','Loan / financing agreement amendment'],
    ['esap_schedule','Contractual E&S / ESAP schedule'],
    ['management_plan','Management plan','ESMP'],
    ['management_framework','Management framework','ESMF'],
    ['monitoring_report','Monitoring report'],
    ['supervision_report','Supervision / site visit report'],
    ['audit','Audit / compliance assessment','ESCA'],
    ['nts','Non-technical summary','NTS'],
    ['corrective_action','Corrective action / implementation report'],
    ['action_tracking','Action / commitment tracking register','Action tracking register','ESAP tracker'],
    ['operational_record','Operational / implementation record','Operational record'],
    ['operational_log','Operational log'],
    ['monitoring_log','Monitoring measurement / field log','Monitoring log'],
    ['construction_record','Construction / contractor record','Construction record'],
    ['closure_record','Closure / rehabilitation record','Closure record'],
    ['inspection_record','Inspection record'],
    ['incident_log','Incident record / log','Incident log'],
    ['grievance_log','Grievance register / log','Grievance log'],
    ['training_record','Training record / attendance log','Training record'],
    ['commitment_register','E&S commitments register','Commitment register'],
    ['disclosure','Disclosure / consultation record'],
    ['other','Other document']
  ],
  workActivities: [
    ['lender_due_diligence','Lender due diligence'],
    ['lender_monitoring','Lender monitoring and supervision'],
    ['client_planning','Client / project planning'],
    ['client_implementation','Client / project implementation and operations']
  ],
  authorRoles: [
    ['client_operator','Project / client / operator'],['lender','Lender'],
    ['independent_consultant','Independent consultant'],['independent_monitor','Independent monitor'],
    ['accountability_body','Independent accountability body'],['regulator','Regulator'],
    ['civil_society','Civil society'],['other','Other author role']
  ],
  monitoringRoles: [
    ['client','Project / client monitoring'],['lender','Lender monitoring'],
    ['independent','Independent monitoring'],['other','Other monitoring role']
  ],
  managementPlans: [
    ['indigenous_plan','Indigenous Peoples development plan','IPDP','IPP'],
    ['indigenous_framework','Indigenous Peoples planning framework','IPPF'],
    ['resettlement_plan','Resettlement action plan','RAP'],
    ['resettlement_framework','Resettlement policy / planning framework','RPF'],
    ['land_acquisition_plan','Land acquisition plan','LAP'],
    ['land_acquisition_framework','Land acquisition framework','LARF'],
    ['livelihood_restoration','Livelihood restoration plan','LRP'],
    ['biodiversity','Biodiversity action / management plan','BAP','BMP'],
    ['occupational_health_safety','Workforce health and safety plan','OHS','OHS plan'],
    ['labor_management','Labor / workforce management plan','LMP'],
    ['community_health_safety','Community health, safety and security plan'],
    ['stakeholder_engagement','Community / stakeholder engagement plan','SEP'],
    ['grievance','Grievance redress mechanism','GRM'],
    ['emergency_response','Emergency preparedness and response plan'],
    ['pollution_prevention','Pollution prevention / waste management plan'],
    ['cultural_heritage','Cultural heritage management plan'],
    ['contractor_management','Contractor management plan'],
    ['closure','Closure / decommissioning plan']
  ],
  themes: [
    ['assessment','Impact assessment and cumulative impacts'],['labor','Labor and working conditions','Labour','Labour and working conditions'],
    ['land','Land acquisition, resettlement and livelihoods','Resettlement','Livelihoods'],['indigenous','Indigenous Peoples'],
    ['biodiversity','Biodiversity and critical habitat'],['health_safety','Health and safety'],
    ['engagement','Stakeholder engagement and grievances'],['pollution','Pollution and resource efficiency'],
    ['climate','Climate change'],['cultural_heritage','Cultural heritage'],
    ['gender','Gender and gender-based violence'],['human_rights','Human rights'],
    ['supply_chain','Supply chains'],['management_capacity','Management capacity and systems']
  ]
});
export const documentAttributeFields = Object.freeze({
  documentTypes:'Document purposes', authorRoles:'Author roles', monitoringRoles:'Monitoring roles',
  managementPlans:'Management plans and frameworks', themes:'Themes', countries:'Countries',
  regions:'Regions', sectors:'Sectors', lifecycleStages:'Lifecycle stages', workActivities:'Work activities'
});
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = message => {throw Object.assign(new TypeError(message),{status:400,statusCode:400});};
export const normalizeDocumentAttributeSearch = value => String(value??'').normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const folded = normalizeDocumentAttributeSearch;
export function documentAttributeLabel(field,value) {
  return documentAttributeVocabulary[field]?.find(row=>row[0]===value)?.[1] || value;
}
export function normalizeDocumentAttributes(value) {
  if(!object(value)||Object.keys(value).some(key=>key!=='schemaVersion'&&!Object.hasOwn(documentAttributeFields,key))||value.schemaVersion!==1)fail('Use version 1 document indexing attributes and supported fields.');
  const result={schemaVersion:1};
  for(const field of Object.keys(documentAttributeFields)) {
    // Keep historical v1 payloads byte-compatible: intake replay digests include
    // the normalized assignment. New activity metadata is additive and optional.
    if(field==='workActivities'&&!Object.hasOwn(value,field))continue;
    const items=value[field]??[];
    if(!Array.isArray(items)||items.length>30)fail(`${documentAttributeFields[field]} accepts at most 30 entries.`);
    result[field]=[...new Map(items.map(item=>{
      if(typeof item!=='string'||!item.trim()||item.length>160||/[\x00-\x1f\x7f]/.test(item))fail(`${documentAttributeFields[field]} must contain nonempty text of at most 160 characters.`);
      const text=item.trim(),row=documentAttributeVocabulary[field]?.find(row=>row.some(alias=>folded(alias)===folded(text)));
      const normalized=field==='countries'?canonicalCountryName(text):row?.[0]||text;
      return [folded(normalized),normalized];
    })).values()];
  }
  if(JSON.stringify(result).length>10000)fail('Keep document indexing attributes within 10,000 characters.');
  return result;
}
export function documentAttributeSearchTerms(attributes) {
  if(!attributes)return [];
  return Object.entries(documentAttributeFields).flatMap(([field])=>(attributes[field]||[]).flatMap(value=>{
    if(field==='countries')return countryAliasGroups.find(group=>group.name===canonicalCountryName(value))?.aliases||[value];
    const row=documentAttributeVocabulary[field]?.find(row=>row.some(alias=>folded(alias)===folded(value)));
    return row||[value];
  }));
}
export function readDocumentAttributeFields(read,base) {
  const result={...(base||{schemaVersion:1})};let present=false;
  for(const field of Object.keys(documentAttributeFields)) {
    const value=read(`attributes_${field}`);
    if(field==='workActivities'&&!Object.hasOwn(base||{},field)&&(value===undefined||!String(value).trim()))continue;
    if(value!==undefined){present=true;result[field]=String(value).split(/\r?\n/).map(item=>item.trim()).filter(Boolean);}
  }
  return present||base?normalizeDocumentAttributes(result):undefined;
}
