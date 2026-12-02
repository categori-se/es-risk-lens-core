import {publicAttributionUrl} from './public-source-attribution.js';
import {normalizeReferenceMetadata,projectReferenceMatch,referenceSourceGroups,referenceText} from './reference-metadata.js';
export const publicReferenceFields=Object.freeze(['id','resourceId','resourceVersionId','title','type','institutionId','institution','publisher','publicationDate','edition','status','language','summary','officialUrl','topics','frameworks','lifecycleStages','sectors','geographies','referenceMetadata']);

export function publicResourceCatalog(input,{query='',filters={},project=null,matchProject=false}={}){
  if(input?.format!=='esia-public-resource-library-v1'||!Array.isArray(input.resources)||input.resources.length>5000)throw Error('Choose a reviewed public resource catalogue.');
  const allowed=publicReferenceFields;
  const rows=input.resources.map(row=>{
    if(!row||typeof row.resourceVersionId!=='string'||!row.resourceVersionId||typeof row.title!=='string'||!row.title||typeof row.publisher!=='string'||!row.publisher||!publicAttributionUrl(row.officialUrl)||Object.keys(row).some(key=>!allowed.includes(key)))throw Error('The public catalogue contains unreviewed metadata.');
    for(const key of ['topics','frameworks','lifecycleStages','sectors','geographies'])if(!Array.isArray(row[key])||row[key].length>100||row[key].some(value=>typeof value!=='string'||value.length>2000))throw Error('The public catalogue contains an invalid matching attribute.');
    const resource={...row,referenceMetadata:normalizeReferenceMetadata(row.referenceMetadata||{})};
    return {...resource,relevance:projectReferenceMatch(resource,project)};
  });
  const scope=matchProject?rows.filter(row=>row.relevance.matches):rows;
  const institutions=new Map(scope.map(row=>[row.institutionId,row.institution]));
  const facet=values=>{
    const counts=new Map();for(const value of values.filter(Boolean))counts.set(value,(counts.get(value)||0)+1);
    return [...counts].sort(([a],[b])=>a.localeCompare(b)).map(([value,count])=>({value,count}));
  };
  const frameworkMap=new Map();
  for(const row of scope)for(const ref of row.referenceMetadata.frameworkReferences){const value=JSON.stringify([ref.frameworkId,ref.edition]);const old=frameworkMap.get(value);frameworkMap.set(value,{value,label:[ref.frameworkId,ref.edition].filter(Boolean).join(' · '),count:(old?.count||0)+1});}
  const sourceCounts=new Map();for(const row of scope)sourceCounts.set(row.referenceMetadata.sourceCategory,(sourceCounts.get(row.referenceMetadata.sourceCategory)||0)+1);
  const facets={institutions:facet(scope.map(row=>row.institutionId)).map(item=>({...item,label:institutions.get(item.value)})),topics:facet(scope.flatMap(row=>row.topics)),statuses:facet(scope.map(row=>row.status)),
    sourceCategories:referenceSourceGroups.map(([value,label])=>({value,label,count:sourceCounts.get(value)||0})),frameworks:[...frameworkMap.values()],jurisdictions:facet(scope.flatMap(row=>row.referenceMetadata.jurisdictions)),publishers:facet(scope.map(row=>row.publisher))};
  const terms=referenceText(String(query).slice(0,2000)).split(/\s+/).filter(Boolean);
  let selectedFramework;
  if(filters.framework){try{selectedFramework=JSON.parse(filters.framework);if(!Array.isArray(selectedFramework)||selectedFramework.length!==2||selectedFramework.some(value=>typeof value!=='string'))throw Error();}catch{throw Error('Choose a recorded framework edition.');}}
  if(filters.asOf&&(!/^\d{4}-\d\d-\d\d$/.test(filters.asOf)||!Number.isFinite(Date.parse(filters.asOf))||new Date(filters.asOf).toISOString().slice(0,10)!==filters.asOf))throw Error('Choose a valid reference date.');
  const resources=scope.filter(row=>{
    const metadata=row.referenceMetadata;
    return (!filters.sourceCategory||metadata.sourceCategory===filters.sourceCategory)&&(!filters.institutionId||row.institutionId===filters.institutionId)&&
      (!filters.topic||row.topics.includes(filters.topic))&&(!filters.status||row.status===filters.status)&&(!filters.publisher||row.publisher===filters.publisher)&&
      (!filters.jurisdiction||metadata.jurisdictions.some(value=>referenceText(value)===referenceText(filters.jurisdiction)))&&
      (!selectedFramework||metadata.frameworkReferences.some(ref=>ref.frameworkId===selectedFramework[0]&&ref.edition===selectedFramework[1]))&&
      (filters.includeHistorical!==false||!['historical','superseded','withdrawn'].includes(row.status))&&
      (!filters.asOf||(!metadata.effectiveFrom||metadata.effectiveFrom<=filters.asOf)&&(!metadata.effectiveTo||metadata.effectiveTo>=filters.asOf))&&
      terms.every(term=>referenceText([row.title,row.publisher,row.edition,row.summary,...row.topics,...row.sectors,...metadata.jurisdictions,...row.frameworks].join(' ')).includes(term));
  });
  if(matchProject)resources.sort((a,b)=>b.relevance.score-a.relevance.score||a.title.localeCompare(b.title));
  return {resources,total:resources.length,facets,scopeTotal:scope.length,catalogTotal:rows.length,projectScoped:matchProject,coverage:{countryLaw:sourceCounts.get('country_law')||0}};
}
