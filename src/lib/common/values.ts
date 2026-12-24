function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function compact(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).filter(
      ([, value]) =>
        value !== undefined &&
        value !== null &&
        value !== '' &&
        !(Array.isArray(value) && value.length === 0)
    )
  );
}

function encodeId(value: string, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} ID is required. Select an item or map its ID.`);
  }
  if (value.trim() === '.' || value.trim() === '..') {
    throw new Error(`${label} must have a valid ID, not a URL dot segment.`);
  }
  return encodeURIComponent(value.trim());
}

function validateContact({
  email,
  whatsapp,
  label,
}: {
  email?: string;
  whatsapp?: string;
  label: string;
}): void {
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error(
      `${label}: enter a valid email address, e.g. maria@example.com.`
    );
  }
  if (
    whatsapp &&
    (!/^[+\d\s().-]+$/.test(whatsapp) ||
      !/^[1-9]\d{9,14}$/.test(digits(whatsapp)))
  ) {
    throw new Error(
      `${label}: enter a valid WhatsApp number with country code, e.g. +5548999990000.`
    );
  }
}

function readText({
  record,
  key,
}: {
  record: unknown;
  key: string;
}): string | undefined {
  const value = isRecord(record) ? record[key] : undefined;
  if (typeof value === 'number') {
    return String(value);
  }
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function readStep({
  record,
  key,
  label,
}: {
  record: unknown;
  key: string;
  label: string;
}): number | undefined {
  const value = isRecord(record) ? record[key] : undefined;
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const step = Number(value);
  if (
    !['string', 'number'].includes(typeof value) ||
    !Number.isSafeInteger(step) ||
    step < 1
  ) {
    throw new Error(
      `${label}: signing order must be a whole number starting at 1.`
    );
  }
  return step;
}

function textList(values: unknown[] | undefined): string[] {
  return (values ?? [])
    .map((value) =>
      typeof value === 'string' || typeof value === 'number'
        ? String(value).trim()
        : ''
    )
    .filter(Boolean);
}

function isCalendarDate(value: string): boolean {
  return (
    /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

function toIsoDate({
  value,
  label,
}: {
  value: string | number | undefined;
  label: string;
}): string | undefined {
  if (value == null || value === '') return undefined;
  const date =
    typeof value === 'number' || typeof value === 'string'
      ? String(value).trim()
      : '';
  const unix = /^-?\d+(?:\.\d+)?$/.test(date);
  if (unix && Number(date) === 0) return undefined;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? `${date}T23:59:00Z`
    : /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(date)
      ? `${date}Z`
      : date;
  const time = unix ? Math.trunc(Number(date)) * 1000 : Date.parse(normalized);
  const calendarDate = /^\d{4}-\d{2}-\d{2}/.exec(date)?.[0];
  if (
    !Number.isFinite(time) ||
    time > Date.parse('2106-02-07T06:28:15Z') ||
    (calendarDate && !isCalendarDate(calendarDate))
  ) {
    throw new Error(
      `${label} must be a valid date and time no later than 2106-02-07T06:28:15Z.`
    );
  }
  if (time < Date.now() + 60 * 60 * 1000) {
    throw new Error(`${label} must be at least one hour in the future.`);
  }
  return new Date(time).toISOString();
}

function resultLimit(value: number | undefined): number {
  const limit = value ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Maximum Results must be between 1 and 100.');
  }
  return limit;
}

function idempotencyKey(value: string | undefined): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || !/^[ -~]+$/.test(value) || !value.trim()) {
    throw new Error(
      'Use a nonempty, printable ASCII idempotency key such as a UUID.'
    );
  }
  return value.trim();
}

function validateCreditLimit(value: number | undefined): void {
  if (value != null && (!Number.isFinite(value) || value < 0)) {
    throw new Error('Maximum Total Credits must be a nonnegative number.');
  }
}

function validateBoolean({
  value,
  label,
}: {
  value: unknown;
  label: string;
}): void {
  if (value != null && typeof value !== 'boolean') {
    throw new Error(`${label} must be true or false.`);
  }
}

function digits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

function sameWhatsapp({
  stored,
  given,
}: {
  stored: string | null | undefined;
  given: string | undefined;
}): boolean {
  const storedDigits = digits(stored);
  const givenDigits = digits(given);
  if (storedDigits === '' || givenDigits === '') {
    return false;
  }
  // A number without a country code is Brazilian.
  return (
    storedDigits === givenDigits ||
    (!given?.trim().startsWith('+') &&
      givenDigits.length >= 10 &&
      storedDigits === `55${givenDigits}`)
  );
}

function checkDigit({
  numbers,
  weights,
}: {
  numbers: number[];
  weights: number[];
}): number {
  const remainder =
    numbers.reduce((sum, value, index) => sum + value * weights[index], 0) % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

function isGovernmentId(value: string): boolean {
  const id = value.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (!/^(\d{11}|[0-9A-Z]{12}\d{2})$/.test(id) || /^(.)\1*$/.test(id)) {
    return false;
  }
  const numbers = [...id].map((character) => character.charCodeAt(0) - 48);
  const weightsFor = (length: number) =>
    numbers.length === 11
      ? Array.from({ length }, (_, index) => length + 1 - index)
      : Array.from(
          { length },
          (_, index) =>
            [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2].slice(13 - length)[index]
        );
  const body = numbers.length - 2;
  const first = checkDigit({
    numbers: numbers.slice(0, body),
    weights: weightsFor(body),
  });
  const second = checkDigit({
    numbers: numbers.slice(0, body + 1),
    weights: weightsFor(body + 1),
  });
  return numbers[body] === first && numbers[body + 1] === second;
}

function toIsoTimestamp(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value < 1e12 ? value * 1000 : value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? value
    : null;
}

export const assinafyValues = {
  compact,
  encodeId,
  digits,
  idempotencyKey,
  isGovernmentId,
  isCalendarDate,
  isRecord,
  readStep,
  readText,
  sameWhatsapp,
  textList,
  toIsoDate,
  toIsoTimestamp,
  validateBoolean,
  validateContact,
  validateCreditLimit,
  resultLimit,
};
