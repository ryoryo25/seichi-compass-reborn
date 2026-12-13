export function sanitizeOgText(raw: string, maxLength = 30): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (maxLength <= 0) return '';
  const chars = Array.from(cleaned);
  if (chars.length <= maxLength) return cleaned;
  if (maxLength === 1) return '…';
  return `${chars.slice(0, maxLength - 1).join('')}…`;
}
