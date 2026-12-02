import {getSectorProfile} from './sector-risk-profiles.js';

const countryFormat = 'es-risk-lens-account-country-context-v1';
const sectorProfilesByBucket = {
  agriculture: ['agriculture'],
  'health-education': ['health', 'education'],
  'energy-extractives': ['power_generation', 'transmission_distribution', 'mining', 'oil_gas'],
  finance: ['financial_intermediaries'],
  'industry-services': ['manufacturing'],
  digital: ['digital_infrastructure'],
  transport: ['transportation'],
  'water-waste': ['water_wastewater', 'waste_management'],
  'funds-unsplit': ['financial_intermediaries'],
  'trade-finance-unsplit': ['financial_intermediaries']
};

// Exact catalogue terms narrow a broad portfolio bucket only where the asset type is explicit.
const profileBySourceSector = new Map([
  ['agribusiness', ['agriculture']],
  ['education', ['education']],
  ['health', ['health']],
  ['mining', ['mining']],
  ['metals and mining', ['mining']],
  ['oil and gas', ['oil_gas']],
  ['oil & gas', ['oil_gas']],
  ['manufacturing', ['manufacturing']],
  ['power generation', ['power_generation']],
  ['electricity transmission and distribution', ['transmission_distribution']],
  ['transportation', ['transportation']],
  ['water supply and wastewater', ['water_wastewater']],
  ['waste management and recycling', ['waste_management']],
  ['digital infrastructure', ['digital_infrastructure']],
  ['financial intermediaries', ['financial_intermediaries']]
]);

const thematicQuestions = {
  'land-livelihoods': {
    question: 'Whose land use, access or income could change, and how will restoration be checked over time?',
    evidence: 'Census and baseline, eligibility rules, restoration monitoring and disaggregated outcomes.'
  },
  'security-reprisals': {
    question: 'Can people raise concerns safely and access a response without retaliation?',
    evidence: 'Security protocols, confidential reporting routes, response records and safe follow-up evidence.'
  },
  'indigenous-peoples-participation': {
    question: 'Which rights holders and participation or consent provisions apply at each affected site?',
    evidence: 'Rights-holder identification, engagement records, agreements and records of consent where applicable.'
  },
  'remedy-exit': {
    question: 'Who owns remaining obligations after closure, repayment or exit, and how can people seek remedy?',
    evidence: 'Action register, transfer or exit terms, funding and verified closure outcomes.'
  },
  'climate-nature-pollution': {
    question: 'Which receptors and exposure pathways connect the activity to climate, biodiversity or pollution impacts?',
    evidence: 'Site and cumulative baselines, alternatives, monitoring locations, thresholds and response procedures.'
  },
  'labor-ohs': {
    question: 'Which direct, contracted and supply-chain workers are exposed, and how are controls verified?',
    evidence: 'Workforce and contractor registers, inspections, incidents, corrective actions and worker feedback.'
  },
  'financial-intermediaries': {
    question: 'Which subprojects, products and end uses fall within the financing scope and escalation rules?',
    evidence: 'Use-of-proceeds terms, screening records, subproject register and escalation decisions.'
  },
  'safeguarding-sea-sh': {
    question: 'What safe, shareable evidence shows prevention, confidential reporting and survivor-centred referral are functioning?',
    evidence: 'Safeguarding assessments, referral arrangements, staff training and anonymised implementation records.'
  },
  other: {
    question: 'What does the public record establish about the disclosed issue and the people affected?',
    evidence: 'Original source, exact passage, unresolved questions and project-specific follow-up evidence.'
  }
};

function exactCountry(raw, code) {
  const country = typeof code === 'string' ? code.trim().toUpperCase() : '';
  return raw?.format === countryFormat && Array.isArray(raw.indicators) && /^[A-Z]{3}$/.test(country) ? country : '';
}

export function accountCountryRisk(raw, code) {
  const country = exactCountry(raw, code);
  if (!country) return null;
  const observations = raw.observations?.[country];
  return {
    country,
    source: raw.source,
    findings: raw.indicators.map((indicator, index) => ({
      ...indicator,
      value: Number.isFinite(observations?.[index]) ? observations[index] : null
    }))
  };
}

export function accountCountryRiskScore(raw, code, indicatorId = 'government-effectiveness') {
  const country = exactCountry(raw, code);
  if (!country) return null;
  const index = raw.indicators.findIndex(indicator => indicator.id === indicatorId);
  const value = raw.observations?.[country]?.[index];
  return Number.isFinite(value) ? value : null;
}

export function accountSectorRisk(sectorId, sourceSector) {
  const sourceTerm = typeof sourceSector === 'string'
    ? sourceSector.trim().replace(/^(?:\(Historic\)\s*|FY17\s*-\s*)/i, '').toLowerCase()
    : '';
  const sourceProfiles = profileBySourceSector.get(sourceTerm);
  const bucketProfiles = Object.hasOwn(sectorProfilesByBucket, sectorId) ? sectorProfilesByBucket[sectorId] : null;
  const exactProfile = bucketProfiles ? null : getSectorProfile(sectorId);
  return {
    basis: sourceProfiles ? 'source' : exactProfile ? 'profile' : 'bucket',
    profiles: (sourceProfiles || bucketProfiles || (exactProfile ? [sectorId] : [])).map(getSectorProfile)
  };
}

export function accountThemeRisk(theme) {
  return Object.hasOwn(thematicQuestions, theme) ? thematicQuestions[theme] : null;
}
