const HOUR_MS = 60 * 60 * 1000;
const MAX_CALENDAR_DAYS = 3660;

function getLocalParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts
    .filter(({ type }) => type !== 'literal')
    .map(({ type, value }) => [type, Number(value)]));
}

function localDateTimeToUtc({ year, month, day, hour, minute }, timeZone) {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let timestamp = target;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const local = getLocalParts(new Date(timestamp), timeZone);
    const represented = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    const adjustment = target - represented;
    if (adjustment === 0) return new Date(timestamp);
    timestamp += adjustment;
  }
  return new Date(timestamp);
}

function nextLocalDate({ year, month, day }) {
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

function addBusinessHours(start, hours, calendar) {
  const timezone = calendar.timezone;
  const workingDays = new Set(calendar.workingDays);
  const holidays = new Set((calendar.holidays || []).map(({ date }) => date));
  const [startHour, startMinute] = calendar.startTime.split(':').map(Number);
  const [endHour, endMinute] = calendar.endTime.split(':').map(Number);
  if (!timezone || !workingDays.size || !Number.isFinite(startHour) || !Number.isFinite(startMinute) || !Number.isFinite(endHour) || !Number.isFinite(endMinute) || startHour * 60 + startMinute >= endHour * 60 + endMinute) {
    throw new TypeError('Invalid business-hours calendar');
  }
  let remaining = hours * HOUR_MS;
  let cursor = new Date(start);

  if (remaining === 0) return cursor;

  for (let dayCount = 0; dayCount < MAX_CALENDAR_DAYS; dayCount += 1) {
    const local = getLocalParts(cursor, timezone);
    const dateKey = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
    const weekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
    const nextDate = nextLocalDate(local);
    const nextMidnight = () => localDateTimeToUtc({ ...nextDate, hour: 0, minute: 0 }, timezone);

    if (!workingDays.has(weekday) || holidays.has(dateKey)) {
      cursor = nextMidnight();
      continue;
    }

    const businessStart = localDateTimeToUtc({ ...local, hour: startHour, minute: startMinute }, timezone);
    const businessEnd = localDateTimeToUtc({ ...local, hour: endHour, minute: endMinute }, timezone);
    if (cursor >= businessEnd) {
      cursor = nextMidnight();
      continue;
    }

    const availableFrom = new Date(Math.max(cursor.getTime(), businessStart.getTime()));
    const available = businessEnd.getTime() - availableFrom.getTime();
    if (remaining <= available) return new Date(availableFrom.getTime() + remaining);
    remaining -= available;
    cursor = nextMidnight();
  }

  throw new RangeError('Business-hour SLA exceeds the supported calendar horizon');
}

function calculateSlaDeadlines({ priority, slaRules = [], businessHours, now = new Date() }) {
  const rule = slaRules.find((item) => item.priority === priority);
  if (!rule) return { responseDueAt: undefined, resolutionDueAt: undefined };
  const dueAt = (hours) => businessHours
    ? addBusinessHours(now, hours, businessHours)
    : new Date(new Date(now).getTime() + hours * HOUR_MS);
  return {
    responseDueAt: dueAt(rule.responseHours),
    resolutionDueAt: dueAt(rule.resolutionHours),
  };
}

module.exports = { calculateSlaDeadlines, addBusinessHours };
