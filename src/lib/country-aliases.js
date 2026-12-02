// Matching aliases preserve the original source label; they are not corrections
// to the source's reported geography or evidence of project applicability.
const definitions = [
  {name: 'Türkiye', codes: ['TR', 'TUR'], aliases: ['Türkiye', 'Turkey', 'Turkiye', 'Republic of Türkiye', 'Republic of Turkey', 'Republic of Turkiye', 'Türkiye Cumhuriyeti', 'Turkiye Cumhuriyeti']},
  {name: 'Lao PDR', codes: ['LA', 'LAO'], aliases: ['Lao PDR', 'Laos', "Lao People's Democratic Republic", 'Lao Peoples Democratic Republic', 'Lao People’s Democratic Republic']},
  {name: 'Viet Nam', codes: ['VN', 'VNM'], aliases: ['Viet Nam', 'Vietnam', 'Socialist Republic of Viet Nam', 'Socialist Republic of Vietnam']},
  {name: 'Côte d’Ivoire', codes: ['CI', 'CIV'], aliases: ['Côte d’Ivoire', "Côte d'Ivoire", 'Cote d Ivoire', 'Ivory Coast']},
  {name: 'Myanmar', codes: ['MM', 'MMR'], aliases: ['Myanmar', 'Burma', 'Republic of the Union of Myanmar']}
];

export const countryAliasGroups = Object.freeze(definitions.map(group => Object.freeze({
  name: group.name, codes: Object.freeze([...group.codes]), aliases: Object.freeze([...group.aliases])
})));

export function normalizeCountryName(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘']/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const byAlias = new Map(countryAliasGroups.flatMap(group => [...group.aliases, ...group.codes]
  .map(alias => [normalizeCountryName(alias), group])));

export function canonicalCountryName(value) {
  return byAlias.get(normalizeCountryName(value))?.name || String(value || '').trim();
}

export function countryNamesEquivalent(left, right) {
  const normalized = normalizeCountryName(canonicalCountryName(left));
  return !!normalized && normalized === normalizeCountryName(canonicalCountryName(right));
}

export function matchesCountryMention(countryLabel, evidence, {allowCodes = false} = {}) {
  const text = normalizeCountryName(evidence);
  if (!text) return false;
  return String(countryLabel || '').split(/[\/;|]/).some(part => {
    // The seed can distinguish a financing vehicle from physical geography.
    // Removing this suffix permits identity matching without changing that claim.
    const label = normalizeCountryName(part).replace(/ financing vehicle$/, '').trim();
    if (!label) return false;
    const group = byAlias.get(label);
    if (!group && !allowCodes && /^[a-z]{2,3}$/.test(label)) return false;
    const aliases = group ? [...group.aliases, ...(allowCodes ? group.codes : [])] : [label];
    return aliases.some(alias => {
      const normalized = normalizeCountryName(alias);
      return normalized && (' ' + text + ' ').includes(' ' + normalized + ' ');
    });
  });
}
