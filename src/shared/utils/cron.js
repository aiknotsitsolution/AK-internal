// Minimal standard 5-field cron parsing (minute hour day-of-month month day-of-week).
// Numeric fields only; supports *, lists, ranges and steps.
// Semantics follow Vixie cron: when both day-of-month and day-of-week are
// restricted, a day matches if EITHER matches. Local time is used.

const FIELD_SPECS = [
  { key: 'minutes', min: 0, max: 59, label: 'minute' },
  { key: 'hours', min: 0, max: 23, label: 'hour' },
  { key: 'dom', min: 1, max: 31, label: 'day-of-month' },
  { key: 'months', min: 1, max: 12, label: 'month' },
  { key: 'dow', min: 0, max: 7, label: 'day-of-week', allowSunday7: true },
];

const MAX_YEARS_AHEAD = 5;

function parseField(raw, spec) {
  const values = new Set();

  for (const part of raw.split(',')) {
    if (!part) throw new Error(`Empty ${spec.label} value.`);
    const [rangePart, stepPart, extra] = part.split('/');
    if (extra !== undefined) throw new Error(`Invalid ${spec.label} step "${part}".`);

    let step = 1;
    if (stepPart !== undefined) {
      step = Number(stepPart);
      if (!Number.isInteger(step) || step < 1) {
        throw new Error(`Invalid ${spec.label} step "${stepPart}".`);
      }
    }

    let lo;
    let hi;
    if (rangePart === '*') {
      lo = spec.min;
      hi = spec.max;
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-');
      lo = Number(a);
      hi = Number(b);
    } else {
      lo = Number(rangePart);
      hi = lo;
    }

    if (
      !Number.isInteger(lo) ||
      !Number.isInteger(hi) ||
      lo < spec.min ||
      hi > spec.max ||
      lo > hi
    ) {
      throw new Error(
        `Invalid ${spec.label} value "${rangePart}" (allowed ${spec.min}-${spec.max}).`
      );
    }
    for (let value = lo; value <= hi; value += step) values.add(value);
  }

  if (spec.allowSunday7 && values.has(7)) {
    values.delete(7);
    values.add(0);
  }
  return values;
}

/**
 * Parse a 5-field cron expression.
 * @param {unknown} expression
 * @returns {{ valid: boolean, value?: object, error?: string }}
 */
export function parseCronExpression(expression) {
  if (typeof expression !== 'string' || !expression.trim()) {
    return { valid: false, error: 'Cron expression is required.' };
  }
  if (expression.length > 120) {
    return { valid: false, error: 'Cron expression is too long.' };
  }
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) {
    return { valid: false, error: 'Cron expression must have 5 fields (minute hour day month weekday).' };
  }

  try {
    const parsed = {};
    FIELD_SPECS.forEach((spec, index) => {
      parsed[spec.key] = parseField(parts[index], spec);
    });
    parsed.domUnrestricted = parts[2].trim() === '*';
    parsed.dowUnrestricted = parts[4].trim() === '*';
    parsed.expression = expression.trim();
    return { valid: true, value: parsed };
  } catch (err) {
    return { valid: false, error: String((err && err.message) || err) };
  }
}

function dayMatches(parsed, date) {
  const domMatch = parsed.dom.has(date.getDate());
  const dowMatch = parsed.dow.has(date.getDay());
  if (!parsed.domUnrestricted && !parsed.dowUnrestricted) return domMatch || dowMatch;
  if (!parsed.domUnrestricted) return domMatch;
  if (!parsed.dowUnrestricted) return dowMatch;
  return true;
}

/**
 * Find the next occurrence strictly after `from`.
 * @param {object} parsed result of parseCronExpression().value
 * @param {Date} from
 * @returns {Date|null}
 */
export function nextCronOccurrence(parsed, from = new Date()) {
  if (!parsed || !(from instanceof Date) || Number.isNaN(from.getTime())) return null;

  const date = new Date(from.getTime());
  date.setSeconds(0, 0);
  date.setMinutes(date.getMinutes() + 1);

  const limit = new Date(from.getTime());
  limit.setFullYear(limit.getFullYear() + MAX_YEARS_AHEAD);

  while (date <= limit) {
    if (!parsed.months.has(date.getMonth() + 1)) {
      date.setMonth(date.getMonth() + 1, 1);
      date.setHours(0, 0, 0, 0);
      continue;
    }
    if (!dayMatches(parsed, date)) {
      date.setDate(date.getDate() + 1);
      date.setHours(0, 0, 0, 0);
      continue;
    }
    if (!parsed.hours.has(date.getHours())) {
      date.setHours(date.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!parsed.minutes.has(date.getMinutes())) {
      date.setMinutes(date.getMinutes() + 1, 0, 0);
      continue;
    }
    return date;
  }
  return null;
}

/**
 * Human-readable summary for the UI.
 * @param {unknown} expression
 */
export function describeCronExpression(expression) {
  const parsed = parseCronExpression(expression);
  if (!parsed.valid) return parsed.error;
  const next = nextCronOccurrence(parsed.value, new Date());
  return next ? `Next run ${next.toLocaleString()}` : 'No occurrence in the next 5 years';
}
