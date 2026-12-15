const HttpError = require("../errors");

const dayMs = 86400000;
const presets = ["today", "yesterday", "last7", "last30", "thisWeek", "previousWeek", "thisMonth", "previousMonth", "custom"];
const formatters = new Map();

function formatter(zone) {
  if (!formatters.has(zone)) {
    try { formatters.set(zone, new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" })); }
    catch { throw new HttpError(503, "Configure a valid business time zone"); }
  }
  return formatters.get(zone);
}

function zone() {
  const configured = process.env.BI_TIME_ZONE || "Asia/Kolkata";
  formatter(configured);
  return configured;
}

function dayKey(value, timeZone) {
  return formatter(timeZone).format(value);
}

function validateDay(value) {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}$/u.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, "Enter valid calendar dates in YYYY-MM-DD format");
  }
  return value;
}

function shift(day, days) {
  return new Date(Date.parse(day) + days * dayMs).toISOString().slice(0, 10);
}

function length(start, end) {
  return Math.round((Date.parse(end) - Date.parse(start)) / dayMs) + 1;
}

function midnight(day, timeZone) {
  const guess = Date.parse(day);
  let earliest = guess - dayMs;
  let latest = guess + dayMs;
  while (earliest < latest) {
    const middle = Math.floor((earliest + latest) / 2);
    if (dayKey(middle, timeZone) < day) earliest = middle + 1;
    else latest = middle;
  }
  return new Date(earliest);
}

function interval(from, through, timeZone, now) {
  const start = midnight(from, timeZone);
  const scheduledEnd = midnight(shift(through, 1), timeZone);
  const end = new Date(Math.min(scheduledEnd.getTime(), now.getTime()));
  return { from, through, start, end, scheduledEnd, timeZone, partial: end < scheduledEnd, days: length(from, through) };
}

function select(input = {}, now = new Date(), timeZone = zone()) {
  const today = dayKey(now, timeZone);
  const yesterday = shift(today, -1);
  const week = shift(today, -((new Date(today).getUTCDay() + 6) % 7));
  const month = `${today.slice(0, 7)}-01`;
  const previousMonthEnd = shift(month, -1);
  const ranges = {
    today: [today, today], yesterday: [yesterday, yesterday], last7: [shift(today, -7), yesterday],
    last30: [shift(today, -30), yesterday], thisWeek: [week, today], previousWeek: [shift(week, -7), shift(week, -1)],
    thisMonth: [month, today], previousMonth: [`${previousMonthEnd.slice(0, 7)}-01`, previousMonthEnd],
  };
  const preset = input.preset ?? (input.from || input.through ? "custom" : "last30");
  if (!presets.includes(preset)) throw new HttpError(400, "Unknown date range");
  if (preset !== "custom" && (input.from !== undefined || input.through !== undefined)) {
    throw new HttpError(400, "Use the custom period for explicit dates");
  }
  const [from, through] = preset === "custom" ? [validateDay(input.from), validateDay(input.through)] : ranges[preset];
  const days = length(from, through);
  if (through > today || days < 1 || days > 366) throw new HttpError(400, "Select up to 366 days ending today or earlier");
  const current = interval(from, through, timeZone, now);
  const offset = preset === "thisWeek" ? 7 : days;
  let previousFrom = shift(from, -offset);
  let previousThrough = shift(previousFrom, days - 1);
  let comparable = true;
  if (preset === "thisMonth") {
    previousFrom = `${previousMonthEnd.slice(0, 7)}-01`;
    previousThrough = shift(previousFrom, days - 1);
    if (previousThrough > previousMonthEnd) {
      previousThrough = previousMonthEnd;
      comparable = false;
    }
  }
  if (input.compareFrom !== undefined || input.compareThrough !== undefined) {
    previousFrom = validateDay(input.compareFrom);
    previousThrough = validateDay(input.compareThrough);
    if (previousThrough >= from || length(previousFrom, previousThrough) !== days) {
      throw new HttpError(400, "Choose an earlier comparison period with the same number of calendar days");
    }
    comparable = true;
  }
  let previous = interval(previousFrom, previousThrough, timeZone, now);
  if (current.partial && comparable) {
    const elapsedToday = now - midnight(today, timeZone);
    const clipped = Math.min(previous.scheduledEnd.getTime(), midnight(previousThrough, timeZone).getTime() + elapsedToday);
    previous = { ...previous, end: new Date(clipped), partial: true };
  }
  return { current, previous, comparable, preset };
}

module.exports = { presets, dayMs, zone, dayKey, validateDay, shift, length, midnight, select };
