import {documentContext, documentContextSearch} from './document-context.js';
import {documentAttributeSearchTerms, documentAttributeLabel, normalizeDocumentAttributes, normalizeDocumentAttributeSearch} from './document-attributes.js';
import {canonicalCountryName} from './country-aliases.js';

export const documentSearchFilters=Object.freeze({type:'documentTypes',author:'authorRoles',monitoring:'monitoringRoles',plan:'managementPlans',theme:'themes',country:'countries',region:'regions',sector:'sectors',activity:'workActivities'});
const fold=normalizeDocumentAttributeSearch;
export function documentSearchMatches(artifact,project,query={}) {
  const metadata={...artifact.original_metadata,...artifact.source_metadata},context=documentContext(metadata,{record:artifact,project});
  const assigned=artifact.document_attributes||metadata.documentAttributes;
  const all=[artifact.filename,metadata.title,metadata.description,metadata.publisher,metadata.sourceUrl,project.name,project.country,project.sector,
    ...documentContextSearch(context),...documentAttributeSearchTerms(assigned),...documentAttributeSearchTerms(context.attributes),...documentAttributeSearchTerms({countries:[...context.attributes.countries,...context.project.countries].flatMap(value=>value.split(/\s*[\/;|]\s*/))})];
  const haystack=fold(all.filter(Boolean).join(' '));
  if(String(query.q||'').trim().split(/\s+/).filter(Boolean).some(term=>!haystack.includes(fold(term))))return false;
  for(const [filter,field] of Object.entries(documentSearchFilters))if(query[filter]) {
    const values=[...(context.attributes[field]||[])];
    if(field==='countries')values.push(...context.project.countries);
    if(field==='sectors')values.push(...context.project.sectors);
    // Project geography and sector are discoverable context, not document claims.
    if(field==='regions')values.push(...(Array.isArray(project.regions)?project.regions:typeof project.region==='string'?[project.region]:[]));
    const normalized=normalizeDocumentAttributes({schemaVersion:1,[field]:[query[filter]]})[field][0];
    const target=documentAttributeLabel(field,normalized);
    const candidates=field==='countries'?values.flatMap(value=>value.split(/\s*[\/;|]\s*/)):values;
    if(!candidates.some(value=>{
      try{return fold(documentAttributeLabel(field,normalizeDocumentAttributes({schemaVersion:1,[field]:[value]})[field][0]))===fold(target);}
      catch{return fold(field==='countries'?canonicalCountryName(value):value)===fold(target);}
    }))return false;
  }
  return true;
}
