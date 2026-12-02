import {createPortfolioBenchmark} from "./portfolio-benchmark.js";
import {demoProjectGroups} from "./demo-project-groups.js";
import {getProjectInstitutions} from "./institution-records.js";

export const accountPortfolioPageSize = 20;
const accountPortfolioAccounts = [
  {id: "ibrd", label: "IBRD", name: "International Bank for Reconstruction and Development"},
  {id: "ida", label: "IDA", name: "International Development Association"},
  {id: "ifc", label: "IFC", name: "International Finance Corporation"},
  {id: "miga", label: "MIGA", name: "Multilateral Investment Guarantee Agency"},
  {id: "icsid", label: "ICSID", name: "International Centre for Settlement of Investment Disputes"},
  {id: "dfc", label: "DFC", name: "U.S. International Development Finance Corporation"},
  {id: "world-bank", label: "World Bank projects", name: "Shared World Bank project catalogue"}
];

const publicAccounts = {"World Bank": "world-bank", IFC: "ifc", MIGA: "miga"};
const financingAccounts = new Set(["ibrd", "ida"]);
const portfolioAccounts = new Set(["ibrd", "ida", "ifc", "miga", "dfc"]);
const unallocated = "unallocated";
const missingSector = "missing";
const withoutSector = new Set([missingSector, "unmapped", "infrastructure-unsplit", "funds-unsplit", "trade-finance-unsplit"]);
const focusGeography = {};
const focusIdentities = {};
const byLabel = (a, b) => a.label.localeCompare(b.label, "en");
const lower = value => value.toLocaleLowerCase("en");
const clean = value => typeof value === "string" ? value.trim().slice(0, 160) : "";
const increment = (map, key) => map.set(key, (map.get(key) || 0) + 1);
const facet = (options, id) => options.some(item => item.id === id) ? id : "";
const hasSector = sector => !!sector && !withoutSector.has(sector);

function catalogueSources(benchmark) {
  return benchmark.source.institutionSources.map(source => {
    const id = publicAccounts[source.id];
    const [unit, coverage] = {
      "world-bank": ["Project IDs", "Public operations catalogue. IBRD and IDA financing statements have their own instrument IDs and cutoffs."],
      ifc: ["Investment project IDs", "Investment Services catalogue. Issuer status and disclosed category are retained. Advisory Services is a separate population."],
      miga: ["Issued project IDs", "Historical issuance catalogue. The source does not establish whether guarantees are currently in force."]
    }[id];
    return {...source, id, unit, asOf: source.date, coverage, snapshot: benchmark.source.snapshotId};
  });
}

function catalogueRecord(record) {
  const account = publicAccounts[record.institution];
  return {
    ...record, account, key: `${account}:${record.id}`, nativeSector: record.sourceSector,
    searchText: lower(`${record.title} ${record.id} ${record.key}`)
  };
}

function rowRecord(row, source, benchmark, countryById, sectorById, sectorCrosswalk) {
  const [id, sourceTitle, countryCode, sourceSector, sourceStatus, projectId, product, url, category, sourceCountry] = row;
  if (typeof id !== "string" || !id || id.length > 128) throw Error("An account source contains an invalid native ID.");
  const account = source.id;
  const linked = financingAccounts.has(account) && projectId ? benchmark.lookup(`World Bank:${projectId}`) : null;
  const country = countryCode && /^[A-Z]{3}$/.test(countryCode) ? countryCode : unallocated;
  const sector = linked?.sector
    || (sourceSector && Object.hasOwn(sectorCrosswalk || {}, sourceSector) && sectorCrosswalk[sourceSector])
    || (sourceSector ? "unmapped" : missingSector);
  const status = sourceStatus || "Status unavailable";
  const title = sourceTitle || linked?.title || id;
  const classification = category || linked?.classification || null;
  return {
    account, key: `${account}:${id}`, id, title, country,
    countryName: countryById.get(country) || sourceCountry || country,
    sector, sectorName: sectorById.get(sector), nativeSector: sourceSector, status, product,
    projectId: projectId || null, linked, url: url || null, classification,
    classificationScheme: linked ? `Linked project · ${linked.classificationScheme}` : source.classification?.label || null,
    caseLinks: linked?.caseLinks || [], themes: linked?.themes || [],
    searchText: lower(`${title} ${id} ${projectId || ""}`)
  };
}

function curatedTransactions(lookup, byAccount, countryById, sectorById) {
  return demoProjectGroups.flatMap(project => {
    const context = focusGeography[project.id];
    if (!context) return [];
    const [country, sector] = context;
    return getProjectInstitutions(project.reviewIds).flatMap(institution => institution.transactions.flatMap(transaction => {
      const account = institution.id === "world_bank" ? lower(transaction.disclosedInstitution || "") : institution.id;
      if (!portfolioAccounts.has(account)||!byAccount.has(account)) return [];
      const identity = focusIdentities[transaction.id]
        || (["ifc", "miga"].includes(account) && transaction.externalId ? `${account}:${transaction.externalId}` : "");
      const peer = lookup(identity);
      const linked = account === "ibrd" && transaction.externalId
        ? lookup(`world-bank:${transaction.externalId}`) : null;
      return [{
        key: `focus:${transaction.id}`, peerKey: peer?.key || null, account,
        id: transaction.externalId || peer?.id, title: transaction.title, projectName: project.name,
        country, countryName: countryById.get(country), sector, sectorName: sectorById.get(sector),
        nativeSector: project.sector, status: transaction.status, date: transaction.date, role: transaction.role,
        disclosedInstitution: transaction.disclosedInstitution, url: transaction.sources[0]?.url || peer?.url,
        linked: linked || peer?.linked,
        relatedRecords: linked ? byAccount.get(account).filter(record => record.projectId === linked.id) : [],
        peerSector: peer?.sectorName,
        classification: peer?.classification, classificationScheme: peer?.classificationScheme,
        caseLinks: peer?.caseLinks || linked?.caseLinks || []
      }];
    }));
  }).sort((a, b) => a.projectName.localeCompare(b.projectName) || a.title.localeCompare(b.title));
}

function focusFit(subject, ownRecords, peerKey) {
  if (!subject) return null;
  const country = subject.country !== unallocated && subject.country;
  const sector = hasSector(subject.sector) && subject.sector;
  const peers = ownRecords.filter(record => record.key !== peerKey);
  const sameCountry = country ? peers.filter(record => record.country === country) : null;
  return {
    total: peers.length, country: sameCountry?.length ?? null,
    sector: sector ? peers.filter(record => record.sector === sector).length : null,
    both: sector && sameCountry ? sameCountry.filter(record => record.sector === sector).length : null,
    geographyKnown: peers.filter(record => record.country !== unallocated).length,
    sectorKnown: peers.filter(record => hasSector(record.sector)).length,
    categoryKnown: peers.filter(record => record.classification).length,
    sameCategory: subject.classification ? peers.filter(record => record.classification === subject.classification).length : null
  };
}

function coverageRows(records, accounts = accountPortfolioAccounts) {
  const coverage = new Map();
  for (const record of records) {
    if (!coverage.has(record.account)) coverage.set(record.account, {account: record.account, total: 0, known: 0, categories: new Map()});
    const group = coverage.get(record.account);
    group.total++;
    if (record.classification) {
      group.known++;
      increment(group.categories, record.classification);
    }
  }
  return accounts.flatMap(account => coverage.has(account.id) ? [coverage.get(account.id)] : []);
}

export function createAccountPortfolio(benchmarkRaw, raw, {referenceCountries = {}, additionalPortfolio, additionalPortfolios=[], allowedSourceIds} = {}) {
  if (raw?.format !== "esia-account-portfolio-v1" || !Array.isArray(raw.sources) || !raw.records) {
    throw Error("The account portfolio file is incomplete or uses an unsupported format.");
  }
  const benchmark = createPortfolioBenchmark(benchmarkRaw);
  const sources = new Map([...catalogueSources(benchmark), ...raw.sources].map(source => [source.id, source]));
  const extras=[...(additionalPortfolio?[additionalPortfolio]:[]),...additionalPortfolios];
  const permitted=allowedSourceIds===undefined?null:new Set(allowedSourceIds);
  const descriptors = [...accountPortfolioAccounts, ...extras.map(item=>item.account)].filter(item=>!permitted||permitted.has(item.id));
  const financeAccounts = new Set([...portfolioAccounts, ...(additionalPortfolio ? [additionalPortfolio.account.id] : [])]);
  for (const additionalPortfolio of extras) {
    if (accountPortfolioAccounts.some(account => account.id === additionalPortfolio.account.id)) throw Error('An imported portfolio cannot replace a retained source.');
    sources.set(additionalPortfolio.account.id, additionalPortfolio.source);
  }
  const countries = new Map(benchmark.options.countries.map(option => [option.id, option.label]));
  for (const [id, label] of Object.entries(referenceCountries)) {
    if (!countries.has(id)) countries.set(id, label);
  }
  const sectors = new Map(benchmark.options.sectors.map(option => [option.id, option.label]));
  const records = Array.from(benchmark.records(), catalogueRecord).filter(row=>!permitted||permitted.has(row.account));
  for (const id of ["ibrd", "ida", "dfc", "icsid"]) {
    if(permitted&&!permitted.has(id))continue;
    const source = sources.get(id);
    const rows = raw.records[id];
    if (!source || !Array.isArray(rows) || (source.count ?? 0) !== rows.length) throw Error(`The ${id.toUpperCase()} snapshot is incomplete.`);
    for (const row of rows) {
      const record = rowRecord(row, source, benchmark, countries, sectors, raw.sectorCrosswalk?.[id]);
      if (record.country !== unallocated && !countries.has(record.country)) countries.set(record.country, record.countryName);
      records.push(record);
    }
  }
  for(const additionalPortfolio of extras.filter(item=>!permitted||permitted.has(item.account.id))) for (const row of additionalPortfolio.rows) {
    const crosswalk = sectors.has(row[3]) ? {[row[3]]:row[3]} : {};
    const record = rowRecord(row, additionalPortfolio.source, benchmark, countries, sectors, crosswalk);
    if (record.country !== unallocated && !countries.has(record.country)) countries.set(record.country,record.country);
    records.push(record);
  }
  const byKey = new Map();
  const byAccount = new Map(descriptors.map(({id}) => [id, []]));
  for (const record of records) {
    const key = lower(record.key);
    if (byKey.has(key)) throw Error("The account portfolio contains a duplicate native ID.");
    byKey.set(key, record);
    byAccount.get(record.account).push(record);
  }
  const lookup = key => byKey.get(lower(clean(key))) || null;
  const focusOptions = curatedTransactions(lookup, byAccount, countries, sectors).filter(row=>byAccount.has(row.account));
  const focusByKey = new Map(focusOptions.map(record => [lower(record.key), record]));
  const accounts = descriptors.map(account => ({...account, source: sources.get(account.id)}));
  const toOptions = map => [...map].map(([id, label]) => ({id, label})).sort(byLabel);
  const options = {accounts, countries: toOptions(countries), sectors: toOptions(sectors), themes: benchmark.options.themes, focus: focusOptions};
  const allPortfolio = records.filter(record => financeAccounts.has(record.account));

  function compare(input = {}, privateFocus = null) {
    const account = facet(accounts, input.account);
    const country = facet(options.countries, input.country);
    const sector = facet(options.sectors, input.sector);
    const theme = facet(options.themes, input.theme);
    const q = lower(clean(input.q));
    const universe = account ? byAccount.get(account) : allPortfolio;
    const statusOptions = [...new Set(universe.map(record => record.status))].sort().map(status => ({id: status, label: status}));
    const status = facet(statusOptions, input.status);
    const focusLookup = lookup(input.focus);
    const subject = focusByKey.get(lower(clean(input.focus))) || (focusLookup && {...focusLookup, peerKey: focusLookup.key}) || privateFocus;
    const geography = new Map();
    let themed = 0;
    const caseLinks = new Map();
    const matches = [];
    let baseCount = 0, subjectInCohort = false;
    for (const record of universe) {
      if ((sector && record.sector !== sector) || (status && record.status !== status)
          || (q && !record.searchText.includes(q))) continue;
      const inCountry = !country || record.country === country;
      const inTheme = !theme || record.themes.includes(theme);
      if (record.key === subject?.peerKey) {
        subjectInCohort = inCountry && inTheme;
        continue;
      }
      if (inTheme) increment(geography, record.country);
      if (!inCountry) continue;
      baseCount++;
      if (!inTheme) continue;
      matches.push(record);
      if (record.caseLinks.length) themed++;
      for (const link of record.caseLinks) if (!theme || link.themes.includes(theme)) caseLinks.set(link.id, link);
    }
    const pageCount = Math.max(1, Math.ceil(matches.length / accountPortfolioPageSize));
    const requestedPage = Number(input.page);
    const page = Math.min(pageCount, Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1));
    const start = (page - 1) * accountPortfolioPageSize;
    const fit = subject ? focusFit(subject, byAccount.get(subject.account)||[], subject.peerKey) : null;
    return {
      filters: {account, country, sector, status, theme, q: clean(input.q), focus: subject?.key || "", page},
      statusOptions, subject, subjectInCohort, fit, total: matches.length, page, pageCount,
      coverage: coverageRows(matches,accounts), records: matches.slice(start, start + accountPortfolioPageSize),
      countries: [...geography].map(([id, count]) => ({id, label: countries.get(id), count}))
        .sort((a, b) => b.count - a.count || byLabel(a, b)),
      themeCoverage: {matched: themed, total: baseCount, cases: caseLinks.size},
      themeCases: theme ? [...caseLinks.values()].sort((left, right) => left.id.localeCompare(right.id)).slice(0, 12) : []
    };
  }

  function manualFocus(input) {
    const account = facet(accounts, input.account);
    const title = clean(input.title);
    if (!financeAccounts.has(account) || !title) return null;
    const id = clean(input.id);
    const peer = id && lookup(`${account}:${id}`);
    const country = (peer?.country !== unallocated && peer?.country) || facet(options.countries, input.country) || peer?.country;
    const sector = (hasSector(peer?.sector) && peer.sector) || facet(options.sectors, input.sector) || peer?.sector;
    return {
      manual: true, peerKey: peer?.key || null, account, id, title,
      country: country || peer?.country, countryName: countries.get(country) || peer?.countryName,
      sector: sector || peer?.sector, sectorName: sectors.get(sector) || peer?.sectorName,
      peerSector: peer?.sectorName,
      classification: peer?.classification, classificationScheme: peer?.classificationScheme,
      caseLinks: peer?.caseLinks || [], linked: peer?.linked, url: peer?.url
    };
  }

  return {options, lookup, compare, manualFocus, source: benchmark.source};
}
