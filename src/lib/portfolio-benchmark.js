export const portfolioBenchmarkPageSize = 20;

const scopes = [
  {id: 'all', label: 'All retained records'},
  {id: 'active', label: 'Source-active World Bank and IFC'},
  {id: 'pipeline', label: 'Pipeline, pending and hold'},
  {id: 'history', label: 'Closed, completed and MIGA issued history'},
  {id: 'dropped', label: 'World Bank dropped records'}
];
const history = new Set(['Closed', 'Completed', 'Issued history · current activity unverified']);
const pipeline = new Set(['Pipeline', 'Hold', 'Pending Disbursement', 'Pending Signing', 'Pending Approval']);
const caseHosts = new Set(['www.cao-ombudsman.org', 'www.inspectionpanel.org']);
const projectLinkPrefixes = {
  'World Bank': 'https://projects.worldbank.org/en/projects-operations/project-detail/',
  IFC: 'https://disclosures.ifc.org/project-detail/',
  MIGA: 'https://www.miga.org/'
};
const unallocated = {id: 'unallocated', label: 'Regional, multicountry or unallocated'};
const option = ([id, label]) => ({id, label});
const byLabel = (left, right) => left.label.localeCompare(right.label, 'en');

function scopeOf(status) {
  if (status === 'Active') return 'active';
  if (status === 'Dropped') return 'dropped';
  if (history.has(status)) return 'history';
  if (pipeline.has(status)) return 'pipeline';
  throw new Error('The public portfolio contains an unknown source status.');
}

function projectUrl(institution, id, suffix) {
  const prefix = projectLinkPrefixes[institution];
  const path = suffix === true ? id : suffix;
  if (!prefix || typeof path !== 'string' || !path || /^[/.]|[\\\s\u0000-\u001f]/.test(path)) return null;
  return prefix + path;
}

function caseUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.port && !url.username && !url.password && caseHosts.has(url.hostname)) return url.href;
  } catch { /* Unusable source link. */ }
  return null;
}

function categoryGroups(coverage, institutionSources) {
  return institutionSources.flatMap(({id, scheme}) => {
    const group = coverage.get(id);
    if (!group) return [];
    const categories = [...group.categories].map(([label, count]) => ({label, count}));
    categories.sort((left, right) => right.count - left.count || byLabel(left, right));
    return [{institution: id, scheme, total: group.known + group.missing, known: group.known, missing: group.missing, categories}];
  });
}

export function createPortfolioBenchmark(raw) {
  if (raw?.format !== 'es-risk-lens-public-portfolio-v1' || !Array.isArray(raw.projects)
      || raw.projects.length !== raw.source?.count || raw.cases?.length !== raw.source?.themeCaseCount) {
    throw new Error('The public portfolio file is incomplete or uses an unsupported format.');
  }
  const {source} = raw;
  const countries = raw.countries.map(option);
  const sectors = raw.sectors.map(option);
  const themes = raw.themes.map(option);
  const institutions = source.institutionSources.map(({id}) => ({id, label: id}));
  const options = {
    countries: [...countries].sort(byLabel).concat(unallocated),
    sectors: [...sectors].sort(byLabel), themes: [...themes].sort(byLabel), institutions, scopes
  };
  const countryById = new Map(countries.map(country => [country.id, country.label]));
  const cases = raw.cases.map(([id, url, themes, mechanism, status]) => ({id, url: caseUrl(url), themes, mechanism, status}));
  const projects = [];
  const byKey = new Map();
  for (const row of raw.projects) {
    const [institutionIndex, id, title, countryIndex, sectorIndex, sourceSectorIndex, statusIndex, classificationIndex,
      suffix, linkedCases, regionalName] = row;
    const {id: institution, scheme: classificationScheme, date: sourceDate} = source.institutionSources[institutionIndex];
    const country = countryIndex === null ? unallocated : countries[countryIndex];
    const sector = sectors[sectorIndex];
    const status = raw.statuses[statusIndex];
    const classification = classificationIndex === null ? null : raw.categories[classificationIndex];
    const key = `${institution}:${id}`;
    const caseLinks = (linkedCases || []).map(index => cases[index]);
    if (byKey.has(key.toLowerCase()) || !country || !sector || !title || !id || !status || classification === undefined
        || !Object.hasOwn(projectLinkPrefixes, institution) || caseLinks.some(entry => !entry)) {
      throw new Error('The public portfolio contains an incomplete project record.');
    }
    const project = {
      key, institution, id, title, country: country.id, countryName: regionalName || country.label,
      sector: sector.id, sectorName: sector.label, sourceSector: raw.sourceSectors[sourceSectorIndex], status,
      scope: scopeOf(status), classification, classificationScheme, sourceDate, url: projectUrl(institution, id, suffix),
      caseLinks, themes: [...new Set(caseLinks.flatMap(entry => entry.themes))]
    };
    byKey.set(key.toLowerCase(), project);
    projects.push(project);
  }

  function lookup(key) {
    return typeof key === 'string' && key.length <= 128 ? byKey.get(key.trim().toLowerCase()) || null : null;
  }

  function contextFor(country) {
    if (!countryById.has(country)) return null;
    const {publisher, label, url, edition, year, unit, licenseUrl} = raw.context;
    const value = raw.context.observations[country];
    return {country, countryName: countryById.get(country), value: Number.isFinite(value) ? value : null,
      publisher, label, url, edition, year, unit, licenseUrl};
  }

  function compare(input = {}) {
    const selected = (values, value) => values.some(({id}) => id === value) ? value : '';
    const subject = lookup(input.projectKey);
    const filters = {
      scope: selected(scopes, input.scope) || 'all',
      institution: selected(institutions, input.institution), country: selected(options.countries, input.country),
      sector: selected(sectors, input.sector), theme: selected(themes, input.theme),
      projectKey: subject?.key || '', q: typeof input.q === 'string' ? input.q.trim().slice(0, 128) : ''
    };
    const query = filters.q.toLocaleLowerCase('en');
    const candidates = [];
    const coverage = new Map();
    const themeCases = new Set();
    let known = 0, totalBeforeTheme = 0, themed = 0, subjectInCohort = false;
    for (const project of projects) {
      if ((filters.scope !== 'all' && project.scope !== filters.scope)
          || (filters.institution && project.institution !== filters.institution)
          || (filters.country && project.country !== filters.country)
          || (filters.sector && project.sector !== filters.sector)
          || (query && !project.title.toLocaleLowerCase('en').includes(query)
            && project.id.toLowerCase() !== query && project.key.toLowerCase() !== query)) continue;
      const matchesTheme = !filters.theme || project.themes.includes(filters.theme);
      if (project === subject) {
        subjectInCohort = matchesTheme;
        continue;
      }
      totalBeforeTheme++;
      if (!matchesTheme) continue;

      candidates.push(project);
      if (project.themes.length) {
        themed++;
        for (const entry of project.caseLinks) {
          if (!filters.theme || entry.themes.includes(filters.theme)) themeCases.add(entry.id);
        }
      }
      let group = coverage.get(project.institution);
      if (!group) {
        group = {known: 0, missing: 0, categories: new Map()};
        coverage.set(project.institution, group);
      }
      if (project.classification) {
        known++;
        group.known++;
        group.categories.set(project.classification, (group.categories.get(project.classification) || 0) + 1);
      } else {
        group.missing++;
      }
    }
    const total = candidates.length;
    const pageCount = Math.max(1, Math.ceil(total / portfolioBenchmarkPageSize));
    const requestedPage = Number(input.page);
    const page = Math.min(pageCount, Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1));
    const first = (page - 1) * portfolioBenchmarkPageSize;
    const subjectGroup = subject && coverage.get(subject.institution);
    const subjectCategory = subject?.classification && subjectGroup ? {
      label: subject.classification, count: subjectGroup.categories.get(subject.classification) || 0,
      known: subjectGroup.known, missing: subjectGroup.missing
    } : null;
    return {
      filters, total, known, missing: total - known, themed, categoryGroups: categoryGroups(coverage, source.institutionSources),
      themeCoverage: {matched: themed, total: totalBeforeTheme, cases: themeCases.size},
      countryContext: contextFor(filters.country || subject?.country), subjectCountryContext: contextFor(subject?.country),
      records: candidates.slice(first, first + portfolioBenchmarkPageSize), page, pageCount, subject, subjectInCohort, subjectCategory
    };
  }

  return {source, options, lookup, compare, records: () => projects.values()};
}
