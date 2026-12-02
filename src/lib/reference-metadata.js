// Descriptive source matching. Source category is separate from confidentiality,
// permission to use originals and a practitioner's applicability decision.
export const referenceSourceGroups=Object.freeze([
  ['lender_policy_standard','Lender policies and standards'],
  ['country_law','Country laws and regulations'],
  ['international_law_jurisprudence','International law and jurisprudence'],
  ['good_practice','Good practice handbooks'],
  ['private_guidance_standard','Privately issued guidance and standards'],
  ['academic','Academic writing'],
  ['other','Other reference materials']
].map(Object.freeze));
const sourceCategories=new Set(referenceSourceGroups.map(([id])=>id));
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=message=>{throw Object.assign(new TypeError(message),{status:400,statusCode:400});};
const text=(value,label,max=500)=>{
  if(typeof value!=='string'||value.length>max||/[\x00-\x1f\x7f]/.test(value))fail(`${label} must be bounded text.`);
  return value.trim();
};
const words=(value,label,max=30,length=192)=>{
  if(!Array.isArray(value)||value.length>max)fail(`${label} must be a bounded list.`);
  const result=value.map(item=>text(item,label,length));
  if(result.some(item=>!item)||new Set(result).size!==result.length)fail(`${label} must contain distinct nonempty values.`);
  return result;
};
const date=(value,label)=>{
  value=text(value,label,10);
  if(value&&(!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value))fail(`${label} must be an actual ISO date or empty.`);
  return value;
};
export function normalizeReferenceFrameworks(value=[]){
  if(!Array.isArray(value)||value.length>100)fail('Framework references must be a bounded list.');
  const seen=new Set();
  return value.map(item=>{
    if(!object(item)||Object.keys(item).some(key=>!['frameworkId','edition','standardIds'].includes(key)))fail('A framework reference requires an exact ID and edition.');
    const frameworkId=text(item.frameworkId,'Framework ID',192),edition=text(item.edition||'','Framework edition',500),standardIds=words(item.standardIds||[],'Standard IDs',100);
    if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(frameworkId)||standardIds.some(id=>!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(id)))fail('Use exact framework and standard identifiers.');
    const key=JSON.stringify([frameworkId,edition]);if(seen.has(key))fail('Framework edition references must be distinct.');seen.add(key);
    return {frameworkId,edition,standardIds};
  });
}
export function normalizeReferenceMetadata(value={}, {frameworkReferences}={}){
  if(!object(value)||Object.keys(value).some(key=>!['schemaVersion','sourceCategory','jurisdictions','geographicScope','frameworkReferences','effectiveFrom','effectiveTo','classificationBasis','publisherKind'].includes(key)))fail('Reference metadata contains unsupported fields.');
  if(value.schemaVersion!==undefined&&value.schemaVersion!==1)fail('Reference metadata schemaVersion must be 1.');
  const sourceCategory=value.sourceCategory||'other',geographicScope=value.geographicScope||'not_recorded',classificationBasis=value.classificationBasis||'not_recorded',publisherKind=value.publisherKind||'not_recorded';
  if(!sourceCategories.has(sourceCategory)||!['global','jurisdiction_specific','not_recorded'].includes(geographicScope)||
      !['catalogue_metadata','human_recorded','not_recorded'].includes(classificationBasis)||
      !['lender','government','intergovernmental','court','standards_body','academic','other','not_recorded'].includes(publisherKind))fail('Choose a supported source category and recorded matching context.');
  const jurisdictions=words(value.jurisdictions||[],'Jurisdictions',30,100);
  if(jurisdictions.some(item=>/[@<>:/\\?=]/.test(item)))fail('Jurisdictions must be country/region names or codes, not addresses or access URLs.');
  const effectiveFrom=date(value.effectiveFrom||'','Effective from'),effectiveTo=date(value.effectiveTo||'','Effective to');
  if(effectiveFrom&&effectiveTo&&effectiveFrom>effectiveTo)fail('The reference effective period is reversed.');
  return {schemaVersion:1,sourceCategory,jurisdictions,geographicScope,frameworkReferences:normalizeReferenceFrameworks(frameworkReferences??value.frameworkReferences??[]),effectiveFrom,effectiveTo,classificationBasis,publisherKind};
}
export const referenceSourceLabel=category=>referenceSourceGroups.find(([id])=>id===category)?.[1]||'Other reference materials';
export const referenceText=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase().trim().replace(/\s+/g,' ');

export function projectReferenceMatch(resource,project){
  if(!project)return {matches:false,reasons:[],score:0};
  const metadata=normalizeReferenceMetadata(resource.referenceMetadata||{});
  const countries=[project.country,project.countryCode,...(project.countries||[])].filter(Boolean).map(referenceText);
  const jurisdictions=metadata.jurisdictions.map(referenceText),countryMatch=jurisdictions.some(country=>countries.includes(country));
  const frameworks=normalizeReferenceFrameworks(project.frameworkReferences||[]),reasons=[];let score=0;
  if(metadata.sourceCategory==='country_law'&&!countryMatch)return {matches:false,reasons:[],score:0};
  if(metadata.geographicScope==='jurisdiction_specific'&&jurisdictions.length&&!countryMatch)return {matches:false,reasons:[],score:0};
  for(const selected of frameworks){
    const candidates=metadata.frameworkReferences.filter(item=>item.frameworkId===selected.frameworkId);
    if(selected.edition&&candidates.length&&candidates.every(item=>item.edition&&item.edition!==selected.edition))return {matches:false,reasons:[],score:0};
    const match=candidates.find(item=>(!selected.edition||item.edition===selected.edition)&&(!selected.standardIds.length||!item.standardIds.length||item.standardIds.some(id=>selected.standardIds.includes(id))));
    if(match){score+=100;reasons.push(selected.edition?`Recorded framework edition: ${selected.frameworkId} · ${selected.edition}`:`Recorded framework family: ${selected.frameworkId}; confirm the edition`);}
  }
  if(countryMatch){score+=50;reasons.push(`Recorded jurisdiction: ${metadata.jurisdictions.filter(country=>countries.includes(referenceText(country))).join(', ')}`);}
  if((project.institutionIds||[]).includes(resource.institutionId)){score+=30;reasons.push('Publication from a participating institution');}
  const topics=(resource.topics||[]).filter(topic=>(project.topics||[]).includes(topic)&&topic!=='assessment');
  if(topics.length){score+=20;reasons.push(`Related issues: ${topics.map(topic=>topic.replaceAll('_',' ')).join(', ')}`);}
  const sectors=(resource.sectors||[]).filter(sector=>(project.sectors||[project.sector]).filter(Boolean).map(referenceText).includes(referenceText(sector)));
  if(sectors.length){score+=20;reasons.push(`Recorded sector: ${sectors.join(', ')}`);}
  return {matches:score>0,reasons,score,applicability:'requires_review'};
}
