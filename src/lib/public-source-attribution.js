// This checks the recorded attribution boundary; it does not assert current
// availability, redistribution rights, or publication of a private local copy.
export function publicAttributionUrl(value) {
  if (typeof value !== 'string' || value.length > 8000) return null;
  try {
    const url = new URL(value), host = url.hostname.toLowerCase();
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password || !host.includes('.') ||
        /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[)/.test(host) ||
        [...url.searchParams.keys()].some(key=>/^(?:x-amz-|signature$|token$|access_token$|credential$)/i.test(key))) return null;
    return url.href;
  } catch {return null;}
}
export function hasPublicSourceAttribution(record) {
  return Boolean(record && typeof record.title === 'string' && record.title.trim() &&
    typeof record.publisherName === 'string' && record.publisherName.trim() && !/^publisher (?:not recorded|unknown)$/i.test(record.publisherName.trim()) &&
    publicAttributionUrl(record.sourceUrl) && publicAttributionUrl(record.originalUrl || record.originalHref || record.sourceUrl));
}

export function publicDateBasis(value = '') {
  return /workbook|supplied|private|local file/i.test(value)
    ? 'Recorded date; not independently verified against the public source.' : value;
}
