import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalCountryName, countryNamesEquivalent, matchesCountryMention} from '../src/lib/country-aliases.js';

test('Turkey naming variants and ISO field values resolve to the same country without changing source strings', () => {
  for (const name of ['Turkey', 'Türkiye', 'Turkiye', 'TÜRKİYE', 'Republic of Turkey', 'Republic of Türkiye', 'Republic of Turkiye', 'Türkiye Cumhuriyeti', 'TR', 'TUR']) {
    assert.equal(canonicalCountryName(name), 'Türkiye');
    assert.equal(countryNamesEquivalent('Türkiye', name), true);
  }
  for (const name of ['Turkey', 'Türkiye', 'Turkiye', 'Republic of Turkey', 'Türkiye Cumhuriyeti']) {
    assert.equal(matchesCountryMention('Türkiye', `Investment projects, ${name}`), true);
    assert.equal(matchesCountryMention(name, 'Project in Türkiye.'), true);
  }
});

test('short ISO codes require explicit structured-field matching and country names require word boundaries', () => {
  assert.equal(matchesCountryMention('Turkey', 'Technical review TR pending'), false);
  assert.equal(matchesCountryMention('Turkey', 'TUR'), false);
  assert.equal(matchesCountryMention('IN', 'Project in Armenia'), false);
  assert.equal(matchesCountryMention('Turkey', 'TR', {allowCodes: true}), true);
  assert.equal(matchesCountryMention('India', 'Indian Ocean'), false);
  assert.equal(matchesCountryMention('', 'Türkiye'), false);
  assert.equal(countryNamesEquivalent('Republic of the Congo', 'Democratic Republic of the Congo'), false);
});

test('corpus naming variants and multi-country labels remain tolerant', () => {
  for (const [label, evidence] of [['Lao PDR', 'Laos'], ['Laos', "Lao People's Democratic Republic"], ['Viet Nam', 'Vietnam'], ['Côte d’Ivoire', 'Ivory Coast'], ['Ivory Coast', "Cote d'Ivoire"], ['Myanmar', 'Burma'], ['Azerbaijan / Georgia / Türkiye', 'Republic of Turkey'], ['Türkiye / Azerbaijan financing vehicle', 'Azerbaijan'], ['Mozambique / Malawi', 'Malawi']]) {
    assert.equal(matchesCountryMention(label, evidence), true, `${label}: ${evidence}`);
  }
});
