import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
// @we-the-rebel-alliance/wisprflow-plugin 0.0.17. Built by scripts/bundle.mjs; do not edit.

// src/answer.ts
var MINUTE = 6e4;
var HOUR = 36e5;
var DAY = 864e5;
var record = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var pad2 = (value) => String(value).padStart(2, "0");
var floorDiv = (value, divisor) => Math.floor(value / divisor);
function daysFromCivil(year, month, day) {
  const adjustedYear = year - (month <= 2 ? 1 : 0);
  const era = floorDiv(adjustedYear, 400);
  const yearOfEra = adjustedYear - era * 400;
  const dayOfYear = floorDiv(153 * (month + (month > 2 ? -3 : 9)) + 2, 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + floorDiv(yearOfEra, 4) - floorDiv(yearOfEra, 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}
function civilFromDays(days) {
  const shifted = days + 719468;
  const era = floorDiv(shifted, 146097);
  const dayOfEra = shifted - era * 146097;
  const yearOfEra = floorDiv(dayOfEra - floorDiv(dayOfEra, 1460) + floorDiv(dayOfEra, 36524) - floorDiv(dayOfEra, 146096), 365);
  let year = yearOfEra + era * 400;
  const dayOfYear = dayOfEra - (365 * yearOfEra + floorDiv(yearOfEra, 4) - floorDiv(yearOfEra, 100));
  const monthPrime = floorDiv(5 * dayOfYear + 2, 153);
  const day = dayOfYear - floorDiv(153 * monthPrime + 2, 5) + 1;
  const month = monthPrime + (monthPrime < 10 ? 3 : -9);
  year += month <= 2 ? 1 : 0;
  return { year, month, day };
}
var utcMs = (year, month, day, hour, minute, second = 0, millisecond = 0) => daysFromCivil(year, month, day) * DAY + (hour * HOUR + minute * MINUTE + second * 1e3 + millisecond);
var localWallAsUtcMs = (year, month, day, hour, minute) => daysFromCivil(year, month, day) * DAY + hour * HOUR + minute * MINUTE;
var weekday = (days) => ((days + 4) % 7 + 7) % 7;
function validDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const roundTrip = civilFromDays(daysFromCivil(year, month, day));
  return roundTrip.year === year && roundTrip.month === month && roundTrip.day === day;
}
function nthWeekday(year, month, wantedWeekday, ordinal) {
  const first = daysFromCivil(year, month, 1);
  return 1 + (wantedWeekday - weekday(first) + 7) % 7 + 7 * (ordinal - 1);
}
function lastWeekday(year, month, wantedWeekday) {
  const last = daysFromCivil(year, month + 1, 1) - 1;
  const lastDay = civilFromDays(last).day;
  return lastDay - (weekday(last) - wantedWeekday + 7) % 7;
}
var ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?Z$/;
function parseUtc(value) {
  if (typeof value !== "string") return void 0;
  const match = ISO_UTC.exec(value);
  if (match === null) return void 0;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === void 0 ? 0 : Number(match[6]);
  const millisecond = match[7] === void 0 ? 0 : Number(match[7].slice(0, 3).padEnd(3, "0"));
  if (!validDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return void 0;
  return { text: value, ms: utcMs(year, month, day, hour, minute, second, millisecond) };
}
var fixed = (standardMinutes) => ({ rule: "fixed", standardMinutes, daylightMinutes: standardMinutes });
var us = (standardMinutes) => ({ rule: "us", standardMinutes, daylightMinutes: standardMinutes + 60 });
var eu = (standardMinutes) => ({ rule: "eu", standardMinutes, daylightMinutes: standardMinutes + 60 });
var au = (standardMinutes) => ({ rule: "au", standardMinutes, daylightMinutes: standardMinutes + 60 });
var nz = () => ({ rule: "nz", standardMinutes: 720, daylightMinutes: 780 });
var ZONES = /* @__PURE__ */ new Map([
  ["UTC", fixed(0)],
  ["Etc/UTC", fixed(0)],
  ["Etc/GMT", fixed(0)],
  ["GMT", fixed(0)],
  ["Zulu", fixed(0)],
  ["America/New_York", us(-300)],
  ["America/Detroit", us(-300)],
  ["America/Toronto", us(-300)],
  ["America/Chicago", us(-360)],
  ["America/Winnipeg", us(-360)],
  ["America/Denver", us(-420)],
  ["America/Boise", us(-420)],
  ["America/Edmonton", us(-420)],
  ["America/Los_Angeles", us(-480)],
  ["America/Vancouver", us(-480)],
  ["America/Anchorage", us(-540)],
  ["America/Juneau", us(-540)],
  ["America/Halifax", us(-240)],
  ["America/Glace_Bay", us(-240)],
  ["America/Phoenix", fixed(-420)],
  ["America/Regina", fixed(-360)],
  ["America/Mexico_City", fixed(-360)],
  ["America/Cancun", fixed(-300)],
  ["America/Bogota", fixed(-300)],
  ["America/Lima", fixed(-300)],
  ["America/Guayaquil", fixed(-300)],
  ["America/Panama", fixed(-300)],
  ["America/Caracas", fixed(-240)],
  ["America/La_Paz", fixed(-240)],
  ["America/Puerto_Rico", fixed(-240)],
  ["America/Argentina/Buenos_Aires", fixed(-180)],
  ["America/Montevideo", fixed(-180)],
  ["America/Sao_Paulo", fixed(-180)],
  ["America/Manaus", fixed(-240)],
  ["America/Costa_Rica", fixed(-360)],
  ["America/Guatemala", fixed(-360)],
  ["Pacific/Honolulu", fixed(-600)],
  ["Europe/London", eu(0)],
  ["Europe/Dublin", eu(0)],
  ["Europe/Lisbon", eu(0)],
  ["Europe/Paris", eu(60)],
  ["Europe/Berlin", eu(60)],
  ["Europe/Madrid", eu(60)],
  ["Europe/Rome", eu(60)],
  ["Europe/Amsterdam", eu(60)],
  ["Europe/Brussels", eu(60)],
  ["Europe/Vienna", eu(60)],
  ["Europe/Prague", eu(60)],
  ["Europe/Warsaw", eu(60)],
  ["Europe/Stockholm", eu(60)],
  ["Europe/Oslo", eu(60)],
  ["Europe/Copenhagen", eu(60)],
  ["Europe/Zurich", eu(60)],
  ["Europe/Budapest", eu(60)],
  ["Europe/Belgrade", eu(60)],
  ["Europe/Zagreb", eu(60)],
  ["Europe/Bucharest", eu(120)],
  ["Europe/Athens", eu(120)],
  ["Europe/Helsinki", eu(120)],
  ["Europe/Riga", eu(120)],
  ["Europe/Tallinn", eu(120)],
  ["Europe/Vilnius", eu(120)],
  ["Europe/Kyiv", eu(120)],
  ["Europe/Sofia", eu(120)],
  ["Europe/Istanbul", fixed(180)],
  ["Europe/Moscow", fixed(180)],
  ["Europe/Minsk", fixed(180)],
  ["Asia/Tokyo", fixed(540)],
  ["Asia/Seoul", fixed(540)],
  ["Asia/Shanghai", fixed(480)],
  ["Asia/Hong_Kong", fixed(480)],
  ["Asia/Singapore", fixed(480)],
  ["Asia/Taipei", fixed(480)],
  ["Asia/Manila", fixed(480)],
  ["Asia/Kuala_Lumpur", fixed(480)],
  ["Asia/Bangkok", fixed(420)],
  ["Asia/Jakarta", fixed(420)],
  ["Asia/Ho_Chi_Minh", fixed(420)],
  ["Asia/Kolkata", fixed(330)],
  ["Asia/Calcutta", fixed(330)],
  ["Asia/Colombo", fixed(330)],
  ["Asia/Dhaka", fixed(360)],
  ["Asia/Karachi", fixed(300)],
  ["Asia/Kabul", fixed(270)],
  ["Asia/Kathmandu", fixed(345)],
  ["Asia/Dubai", fixed(240)],
  ["Asia/Muscat", fixed(240)],
  ["Asia/Baku", fixed(240)],
  ["Asia/Tbilisi", fixed(240)],
  ["Asia/Yerevan", fixed(240)],
  ["Asia/Riyadh", fixed(180)],
  ["Asia/Qatar", fixed(180)],
  ["Asia/Kuwait", fixed(180)],
  ["Asia/Baghdad", fixed(180)],
  ["Asia/Tehran", fixed(210)],
  ["Asia/Almaty", fixed(300)],
  ["Asia/Tashkent", fixed(300)],
  ["Africa/Johannesburg", fixed(120)],
  ["Africa/Lagos", fixed(60)],
  ["Africa/Nairobi", fixed(180)],
  ["Africa/Accra", fixed(0)],
  ["Africa/Algiers", fixed(60)],
  ["Africa/Tunis", fixed(60)],
  ["Africa/Addis_Ababa", fixed(180)],
  ["Africa/Dar_es_Salaam", fixed(180)],
  ["Africa/Kampala", fixed(180)],
  ["Australia/Sydney", au(600)],
  ["Australia/Melbourne", au(600)],
  ["Australia/Canberra", au(600)],
  ["Australia/Hobart", au(600)],
  ["Australia/Adelaide", au(570)],
  ["Australia/Brisbane", fixed(600)],
  ["Australia/Perth", fixed(480)],
  ["Australia/Darwin", fixed(570)],
  ["Pacific/Auckland", nz()],
  ["Pacific/Fiji", fixed(720)],
  ["Pacific/Tongatapu", fixed(780)],
  ["Pacific/Apia", fixed(780)],
  ["Pacific/Guam", fixed(600)],
  ["Pacific/Port_Moresby", fixed(600)],
  ["Pacific/Noumea", fixed(660)]
]);
function transitionsForYear(spec, year) {
  if (spec.rule === "fixed") return [];
  if (spec.rule === "us") {
    const startDay2 = nthWeekday(year, 3, 0, 2);
    const endDay2 = nthWeekday(year, 11, 0, 1);
    return [
      {
        at: localWallAsUtcMs(year, 3, startDay2, 2, 0) - spec.standardMinutes * MINUTE,
        offsetMinutes: spec.daylightMinutes,
        isDst: true
      },
      {
        at: localWallAsUtcMs(year, 11, endDay2, 2, 0) - spec.daylightMinutes * MINUTE,
        offsetMinutes: spec.standardMinutes,
        isDst: false
      }
    ];
  }
  if (spec.rule === "eu") {
    const startDay2 = lastWeekday(year, 3, 0);
    const endDay2 = lastWeekday(year, 10, 0);
    return [
      { at: utcMs(year, 3, startDay2, 1, 0), offsetMinutes: spec.daylightMinutes, isDst: true },
      { at: utcMs(year, 10, endDay2, 1, 0), offsetMinutes: spec.standardMinutes, isDst: false }
    ];
  }
  if (spec.rule === "au") {
    const endDay2 = nthWeekday(year, 4, 0, 1);
    const startDay2 = nthWeekday(year, 10, 0, 1);
    return [
      {
        at: localWallAsUtcMs(year, 4, endDay2, 3, 0) - spec.daylightMinutes * MINUTE,
        offsetMinutes: spec.standardMinutes,
        isDst: false
      },
      {
        at: localWallAsUtcMs(year, 10, startDay2, 2, 0) - spec.standardMinutes * MINUTE,
        offsetMinutes: spec.daylightMinutes,
        isDst: true
      }
    ];
  }
  const endDay = nthWeekday(year, 4, 0, 1);
  const startDay = lastWeekday(year, 9, 0);
  return [
    {
      at: localWallAsUtcMs(year, 4, endDay, 3, 0) - spec.daylightMinutes * MINUTE,
      offsetMinutes: spec.standardMinutes,
      isDst: false
    },
    {
      at: localWallAsUtcMs(year, 9, startDay, 2, 0) - spec.standardMinutes * MINUTE,
      offsetMinutes: spec.daylightMinutes,
      isDst: true
    }
  ];
}
function offsetAt(spec, instantMs) {
  if (spec.rule === "fixed") return { offsetMinutes: spec.standardMinutes, isDst: false };
  const year = civilFromDays(floorDiv(instantMs, DAY)).year;
  const transitions = [year - 1, year, year + 1].flatMap((entry) => transitionsForYear(spec, entry)).sort((left, right) => left.at - right.at);
  let chosen;
  for (const transition of transitions) {
    if (transition.at <= instantMs) chosen = transition;
  }
  return chosen === void 0 ? { offsetMinutes: spec.standardMinutes, isDst: false } : { offsetMinutes: chosen.offsetMinutes, isDst: chosen.isDst };
}
function offsetLabel(offsetMinutes) {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absolute = Math.abs(offsetMinutes);
  return `UTC${sign}${pad2(floorDiv(absolute, 60))}:${pad2(absolute % 60)}`;
}
function localParts(instantMs, offsetMinutes) {
  const localMs = instantMs + offsetMinutes * MINUTE;
  const days = floorDiv(localMs, DAY);
  const millisecondsInDay = localMs - days * DAY;
  const date = civilFromDays(days);
  const hour = floorDiv(millisecondsInDay, HOUR);
  const minute = floorDiv(millisecondsInDay % HOUR, MINUTE);
  const second = floorDiv(millisecondsInDay % MINUTE, 1e3);
  const time = second === 0 ? `${pad2(hour)}:${pad2(minute)}` : `${pad2(hour)}:${pad2(minute)}:${pad2(second)}`;
  return { date: `${date.year}-${pad2(date.month)}-${pad2(date.day)}`, time };
}
function transcriptAnswer(account, meetingId, raw) {
  if (raw === void 0 || raw === null) return { status: "unavailable", reason: "missing_view_transcript" };
  if (!record(raw)) return { status: "unavailable", reason: "invalid_view_transcript" };
  if (raw.source !== "view_transcript") return { status: "unavailable", reason: "wrong_transcript_source" };
  if (raw.account !== account || raw.meeting_id !== meetingId) return { status: "unavailable", reason: "view_transcript_conflict" };
  if (typeof raw.text !== "string" || raw.text.trim() === "") return { status: "unavailable", reason: "invalid_view_transcript" };
  return { status: "available", source: "view_transcript", account, meetingId, text: raw.text };
}
var TRANSCRIPT_REASON_TEXT = {
  missing_view_transcript: "view_transcript text was not provided; the summary and the transcript flag are not a transcript",
  wrong_transcript_source: "the supplied transcript source is not view_transcript",
  view_transcript_conflict: "the supplied view_transcript source names another meeting or account",
  invalid_view_transcript: "the supplied view_transcript text is invalid or empty"
};
var safeValue = (value, max = 120) => {
  const text = typeof value === "string" ? value : String(value);
  const clean = text.replace(new RegExp("\\p{Cc}", "gu"), " ").replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}\u2026`;
};
var failure = (code, what, next) => ({ ok: false, error: { code, what, next } });
function formatMeetingAnswer(input) {
  if (!record(input)) return failure("INVALID_EVENT", "the formatter input is not an object", "Pass an event, an explicit viewer IANA time zone and an optional view_transcript source.");
  if (typeof input.viewerTimeZone !== "string" || !ZONES.has(input.viewerTimeZone)) {
    const named = typeof input.viewerTimeZone === "string" ? input.viewerTimeZone : safeValue(input.viewerTimeZone);
    return failure(
      "INVALID_TIME_ZONE",
      `the viewer time zone ${JSON.stringify(safeValue(named, 80))} is not a supported IANA time zone`,
      "Pass an explicit IANA time zone this package documents, such as America/New_York."
    );
  }
  const event = input.event;
  if (!record(event)) return failure("INVALID_EVENT", "the meeting event is not an object", "Pass one event from events_list.");
  const account = event.account;
  if (typeof account !== "string" || account.trim() === "") {
    return failure("INVALID_EVENT", "the meeting event has no account alias", "Pass one event from events_list with its resolved account alias.");
  }
  const meetingId = event.external_id;
  if (typeof meetingId !== "string" || meetingId.trim() === "") {
    return failure("INVALID_EVENT", "the meeting event has no meeting id", "Pass one event from events_list.");
  }
  if (record(event.ids) && typeof event.ids.meetingId === "string" && event.ids.meetingId !== meetingId) {
    return failure("INVALID_EVENT", "the meeting event's ids.meetingId conflicts with its external_id", "Pass the unmodified event from events_list.");
  }
  if (typeof event.title !== "string" || typeof event.text !== "string") {
    return failure("INVALID_EVENT", "the meeting event has no string title or summary text", "Pass the unmodified event from events_list.");
  }
  const instant = parseUtc(event.occurred_at);
  if (instant === void 0) {
    return failure("INVALID_UTC_TIMESTAMP", "the meeting event's occurred_at is not a valid UTC timestamp", "Pass the unmodified event from events_list with its occurred_at timestamp.");
  }
  const zone = input.viewerTimeZone;
  const spec = ZONES.get(zone);
  if (spec === void 0) return failure("INVALID_TIME_ZONE", "the viewer time zone is not supported", "Pass a documented IANA time zone.");
  const offset = offsetAt(spec, instant.ms);
  const local = localParts(instant.ms, offset.offsetMinutes);
  const offsetText = offsetLabel(offset.offsetMinutes);
  const transcript = transcriptAnswer(account, meetingId, input.transcript);
  const shareLink = typeof event.url === "string" && event.url.trim() !== "" ? event.url : null;
  const title = event.title === "" ? "(untitled)" : event.title;
  const lines = [
    `Meeting: ${title} (${meetingId})`,
    `Account: ${account}`,
    `UTC: ${instant.text}`,
    `Viewer time zone: ${zone}`,
    `Local date: ${local.date}`,
    `Local time: ${local.time}`,
    `UTC offset: ${offsetText}`,
    `DST: ${offset.isDst ? `yes (daylight saving time, UTC offset ${offsetText})` : `no (standard time, UTC offset ${offsetText})`}`,
    `Share link: ${shareLink ?? "unavailable (the meeting event has no share link)"}`,
    `Summary (not a transcript): ${event.text}`,
    transcript.status === "available" ? `Transcript (view_transcript): ${transcript.text}` : `Transcript: unavailable (${transcript.reason}: ${TRANSCRIPT_REASON_TEXT[transcript.reason]})`
  ];
  return {
    ok: true,
    answer: {
      text: lines.join("\n"),
      account,
      meetingId,
      title,
      occurredAtUtc: instant.text,
      viewerTimeZone: zone,
      localDate: local.date,
      localTime: local.time,
      utcOffset: offsetText,
      utcOffsetMinutes: offset.offsetMinutes,
      dstOffset: offset.isDst ? offsetText : null,
      isDst: offset.isDst,
      shareLink,
      summary: { kind: "summary", text: event.text },
      transcript
    }
  };
}
export {
  formatMeetingAnswer
};
