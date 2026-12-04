// Reading projection for already-authorized records. Document indexing, project
// context, and exact engagement requirement links have distinct sources.
import {documentAttributeLabel} from './document-attributes.js';
import {canonicalCountryName} from './country-aliases.js';
export const documentContextFields = Object.freeze({
  documentTypes: "Document purposes", authorRoles: "Author roles", monitoringRoles: "Monitoring roles",
  managementPlans: "Management plans and frameworks", workActivities: "Work activities",
  standards: "Reference standards", themes: "Themes", countries: "Countries",
  regions: "Regions", sectors: "Sectors", lifecycle: "Lifecycle stages", frameworks: "Framework references"
});

const clean = value => typeof value === "string" ? value.trim().slice(0, 240) : "";
const values = value => (Array.isArray(value) ? value : [value]).slice(0, 50).map(clean).filter(Boolean);
const unique = items => [...new Map(items.map(item => [item.toLocaleLowerCase("en"), item])).values()];
const typed = /^(standard|theme|country|sector|lifecycle|framework)\s*:\s*(.+)$/i;
const tagGroups = {standard: "standards", theme: "themes", country: "countries", sector: "sectors", lifecycle: "lifecycle", framework: "frameworks",
  topic: "themes", geography: "countries", stage: "lifecycle"};
const namedStandard = /^(?:(?:IFC\s+(?:PS|Performance Standard)\s*[1-8])|(?:(?:World Bank|WB|ADB)\s+ESS\s*(?:10|[1-9])))$/i;

export function documentContext(metadata = {}, {record = {}, project = {}, requirements = []} = {}) {
  const attributes = {
    documentTypes: values(metadata.documentType ?? record.documentType), authorRoles: [], monitoringRoles: [], managementPlans: [], workActivities: [],
    standards: values(record.standards).concat(values(metadata.standards), values(metadata.referenceStandards)),
    themes: values(metadata.themes).concat(values(record.themes)),
    countries: values(metadata.countries ?? metadata.country).concat(values(record.countries ?? record.country)),
    regions: values(metadata.regions).concat(values(record.regions)),
    sectors: values(metadata.sectors ?? metadata.sector).concat(values(record.sectors ?? record.sector)),
    lifecycle: values(metadata.lifecycleStages ?? metadata.lifecycleStage).concat(values(record.lifecycleStages ?? record.lifecycleStage)),
    frameworks: values(metadata.frameworks)
  };
  const other = [];
  const standardLinks = Array.isArray(record.standard_links) ? record.standard_links : [];
  attributes.standards.push(...standardLinks.slice(0, 50).map(link => clean(link?.standard)).filter(Boolean));
  for (const tag of Array.isArray(metadata.tags) ? metadata.tags : []) {
    const label = clean(typeof tag === "string" ? tag : tag?.label);
    if (!label) continue;
    const match = typed.exec(label);
    const group = match ? tagGroups[match[1].toLowerCase()] : namedStandard.test(label) ? "standards" : tagGroups[tag?.kind];
    if (Object.hasOwn(attributes, group)) {
      const value = match ? clean(match[2]) : label;
      if (value) attributes[group].push(value);
    } else other.push(label);
  }
  const assigned=record.document_attributes||metadata.documentAttributes;
  if(assigned)for(const field of Object.keys(assigned)){
    const target=field==='lifecycleStages'?'lifecycle':field;
    if(Object.hasOwn(attributes,target)&&Array.isArray(assigned[field]))attributes[target].push(...assigned[field].map(value=>documentAttributeLabel(field,value)));
  }
  return {
    attributes: Object.fromEntries(Object.entries(attributes).map(([key, items]) => [key, unique(items)])),
    other: unique(other), locations: values(metadata.locations), components: values(metadata.projectComponents),
    requirements: values(requirements),
    project: {name: clean(project.name), countries: values(project.countries ?? project.country), sectors: values(project.sectors ?? project.sector)}
  };
}

export function documentFacetKey(field, value) {
  return `${field}:${(field==='countries'?canonicalCountryName(value):value).toLocaleLowerCase("en")}`;
}

export function documentContextFacets(contexts, max = 100) {
  const facets = new Map();
  for (const {attributes} of contexts) for (const [field, values] of Object.entries(attributes)) {
    for (const label of values) {
      const id = documentFacetKey(field, label);
      if (facets.size < max && !facets.has(id)) facets.set(id, {id, field, label});
    }
  }
  return [...facets.values()].sort((a, b) => a.field.localeCompare(b.field) || a.label.localeCompare(b.label));
}

export function matchesDocumentFacet(context, selected) {
  if (!selected || selected === "all") return true;
  const split = selected.indexOf(":");
  const field = selected.slice(0, split);
  return Object.hasOwn(context.attributes, field) && context.attributes[field].some(value => documentFacetKey(field, value) === selected);
}

export function documentContextSearch(context) {
  return [...Object.values(context.attributes).flat(), ...context.other, ...context.locations, ...context.components, ...context.requirements];
}
