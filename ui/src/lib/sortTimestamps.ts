const LEGACY_HOUSTON_TIMESTAMP = /^(\d{1,2}):(\d{2})_(\d{2})-(\d{2})-(\d{4})$/;

export function timestampForSort(value?: string | null): number {
  if (typeof value !== 'string') {
    return 0;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return 0;
  }

  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return parsed;
  }

  const legacyMatch = trimmed.match(LEGACY_HOUSTON_TIMESTAMP);
  if (!legacyMatch) {
    return 0;
  }

  const [, hours, minutes, day, month, year] = legacyMatch;
  const legacyDate = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hours),
    Number(minutes),
  );
  const legacyTimestamp = legacyDate.getTime();
  return Number.isNaN(legacyTimestamp) ? 0 : legacyTimestamp;
}
