/**
 * Read an iCalendar (.ics) file into the rows the task importer understands.
 *
 * Each event or to-do becomes one task. A repeating event becomes one task on
 * its next date, which carries on repeating if the app has a matching option. Times are shown in the device's zone.
 */
import { dateKey, type Repeat } from "@/lib/taskModel";

export interface IcsTask {
  [key: string]: unknown;
  /** The calendar's own id, so importing the same file twice adds nothing. */
  ics_uid: string | null;
  title: string;
  due_date: string | null;
  start_time: string | null;
  end_time: string | null;
  /** Without this, a scheduled time would read as "In progress". */
  status: "todo";
  completed: boolean;
  details: string | null;
}

export interface IcsImport {
  tasks: IcsTask[];
  /** Events that are already over, including series that have ended. */
  past: IcsTask[];
  repeating: number;
}

interface Property {
  value: string;
  params: Record<string, string>;
}

type Component = Record<string, Property[]>;

/** A moment in the device's zone; `time` is null for all-day dates. */
interface Moment {
  date: Date;
  time: string | null;
}

export function isIcs(text: string): boolean {
  return /^﻿?\s*BEGIN:VCALENDAR/i.test(text);
}

/** The VEVENT and VTODO blocks, ignoring anything nested in them (alarms). */
function components(text: string): { type: string; props: Component }[] {
  const found: { type: string; props: Component }[] = [];
  const stack: string[] = [];
  let current: Component | null = null;

  // Long lines are folded: a leading space or tab continues the previous one.
  for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    // Quoted parameter values may themselves contain ":" and ";".
    const match = /^([A-Za-z0-9-]+)((?:;[^=;:]+=(?:"[^"]*"|[^";:]*))*):(.*)$/.exec(line);

    if (!match) continue;

    const name = match[1].toUpperCase();
    const value = match[3];

    if (name === "BEGIN") {
      stack.push(value.toUpperCase());
      if (value.toUpperCase() === "VEVENT" || value.toUpperCase() === "VTODO") current = {};
    } else if (name === "END") {
      const type = stack.pop();
      if (current && (type === "VEVENT" || type === "VTODO")) {
        found.push({ type, props: current });
        current = null;
      }
    } else if (current && ["VEVENT", "VTODO"].includes(stack[stack.length - 1])) {
      const params: Record<string, string> = {};

      for (const part of match[2].matchAll(/;([^=;:]+)=("[^"]*"|[^";:]*)/g)) {
        params[part[1].toUpperCase()] = part[2].replace(/^"|"$/g, "");
      }

      (current[name] ??= []).push({ value, params });
    }
  }

  return found;
}

function unescapeText(value: string | undefined): string {
  return (value ?? "")
    .replace(/\\([\\;,nN])/g, (_, char: string) => (char === "n" || char === "N" ? "\n" : char))
    .trim();
}

/** Turn a wall-clock time in a named zone into an instant. */
function zoned(utcGuess: number, zone: string): Date | null {
  let format: Intl.DateTimeFormat;

  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return null; // Not an IANA name (some Outlook files): treat as local time.
  }

  const offset = (instant: number) => {
    const parts = Object.fromEntries(
      format.formatToParts(instant).map((part) => [part.type, Number(part.value)]),
    );

    return (
      Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - instant
    );
  };

  // Second pass settles times next to a daylight saving change.
  return new Date(utcGuess - offset(utcGuess - offset(utcGuess)));
}

function moment(property: Property | undefined): Moment | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{2}(Z)?)?$/.exec(
    property?.value.trim() ?? "",
  );

  if (!property || !match) return null;

  const [, year, month, day, hour, minute, utc] = match;

  if (hour === undefined) {
    return { date: new Date(+year, +month - 1, +day), time: null };
  }

  const guess = Date.UTC(+year, +month - 1, +day, +hour, +minute);
  const zone = property.params.TZID;
  const date =
    (utc ? new Date(guess) : zone ? zoned(guess, zone) : null) ??
    new Date(+year, +month - 1, +day, +hour, +minute);
  const pad = (value: number) => String(value).padStart(2, "0");

  return { date, time: `${pad(date.getHours())}:${pad(date.getMinutes())}` };
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Whole calendar days between two dates, unaffected by daylight saving. */
function daysBetween(from: Date, to: Date): number {
  const utc = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());

  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** The first date of a series on or after `today`, or null if it has ended. */
function nextOccurrence(
  start: Date,
  rule: string,
  excluded: Set<string>,
  today: string,
): string | null {
  const parts = Object.fromEntries(rule.toUpperCase().split(";").map((part) => part.split("=")));
  const interval = Math.max(1, Number(parts.INTERVAL) || 1);
  const limit = Number(parts.COUNT) || Infinity;
  const until = moment({ value: parts.UNTIL ?? "", params: {} });
  const last = until ? dateKey(until.date) : null;
  const byDay: string[] = parts.BYDAY?.split(",") ?? [];
  let count = 0;

  const occursOn = (date: Date): boolean => {
    const days = daysBetween(start, date);
    const months =
      (date.getFullYear() - start.getFullYear()) * 12 + date.getMonth() - start.getMonth();
    const weekday = WEEKDAYS[date.getDay()];

    switch (parts.FREQ) {
      case "DAILY":
        return days % interval === 0 && (byDay.length === 0 || byDay.includes(weekday));
      case "WEEKLY": {
        // Weeks start on Monday, the iCalendar default.
        const week = Math.floor((days + ((start.getDay() + 6) % 7)) / 7);
        const wanted = byDay.length ? byDay : [WEEKDAYS[start.getDay()]];

        return week % interval === 0 && wanted.includes(weekday);
      }
      case "MONTHLY": {
        if (months % interval !== 0) return false;
        if (byDay.length === 0) return date.getDate() === start.getDate();

        // "2TU" is the second Tuesday, "-1FR" the last Friday.
        const length = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
        const nth = Math.ceil(date.getDate() / 7);
        const fromEnd = -Math.ceil((length - date.getDate() + 1) / 7);

        return byDay.some(
          (item) => item === `${nth}${weekday}` || item === `${fromEnd}${weekday}`,
        );
      }
      case "YEARLY":
        return (
          months % (12 * interval) === 0 && date.getDate() === start.getDate()
        );
      default:
        return days === 0;
    }
  };

  // Forty years of days is enough for any calendar that is still in use.
  for (let step = 0; step < 14_600 && count < limit; step += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + step);
    const key = dateKey(date);

    if (last && key > last) break;
    if (step > 0 && !occursOn(date)) continue;

    count += 1;
    if (key >= today && !excluded.has(key)) return key;
  }

  return null;
}

/**
 * The app's repeat option for a rule, if one says the same thing. Rules that
 * end (COUNT, UNTIL) or pick odd days have none: the task would go on for ever
 * or on the wrong dates.
 */
function repeatFor(rule: string, start: Date): Repeat | undefined {
  const { FREQ, INTERVAL = "1", BYDAY, COUNT, UNTIL, WKST, ...other } = Object.fromEntries(
    rule.toUpperCase().split(";").map((part) => part.split("=")),
  );

  // Calendars often restate the start date; that adds nothing.
  if (other.BYMONTHDAY === String(start.getDate())) delete other.BYMONTHDAY;
  if (other.BYMONTH === String(start.getMonth() + 1)) delete other.BYMONTH;

  if (COUNT || UNTIL || Object.keys(other).length) return undefined;

  if ((FREQ === "DAILY" || FREQ === "WEEKLY") && BYDAY === "MO,TU,WE,TH,FR" && INTERVAL === "1") {
    return "weekdays";
  }

  if (FREQ === "WEEKLY" && (!BYDAY || BYDAY === WEEKDAYS[start.getDay()])) {
    return INTERVAL === "1" ? "weekly" : INTERVAL === "2" ? "fortnightly" : undefined;
  }

  if (BYDAY || INTERVAL !== "1") return undefined;

  return FREQ === "DAILY"
    ? "daily"
    : FREQ === "MONTHLY"
      ? "monthly"
      : FREQ === "YEARLY"
        ? "yearly"
        : undefined;
}

export function parseIcs(text: string, now = new Date()): IcsImport {
  const result: IcsImport = { tasks: [], past: [], repeating: 0 };
  const today = dateKey(now);

  for (const { type, props } of components(text)) {
    const first = (name: string) => props[name]?.[0];

    // A changed occurrence of a series: the series itself already covers it.
    if (first("RECURRENCE-ID")) continue;

    const status = first("STATUS")?.value.toUpperCase();

    if (status === "CANCELLED") continue;

    const start = moment(first("DTSTART"));
    const end = moment(first(type === "VTODO" ? "DUE" : "DTEND"));
    const when = start ?? end;
    const rule = first("RRULE")?.value;

    let due = when ? dateKey(when.date) : null;
    let over = false;

    if (type === "VTODO") {
      if (end) due = dateKey(end.date);
    } else if (rule && start) {
      const excluded = new Set(
        (props.EXDATE ?? []).flatMap((property) =>
          property.value.split(",").flatMap((value) => {
            const skipped = moment({ ...property, value });

            return skipped ? [dateKey(skipped.date)] : [];
          }),
        ),
      );
      const next = nextOccurrence(start.date, rule, excluded, today);

      over = next === null;
      due = next ?? due;
      result.repeating += 1;
    } else if (when) {
      // An all-day DTEND is the day after the last one.
      const lastDay = end ? new Date(end.date.getTime() - (end.time ? 0 : 1)) : when.date;

      over = dateKey(lastDay) < today;
    }

    const description = [
      unescapeText(first("DESCRIPTION")?.value),
      first("LOCATION") ? `Location: ${unescapeText(first("LOCATION")?.value)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const repeat = rule && start && !over ? repeatFor(rule, start.date) : undefined;
    const repeatDay =
      repeat === "monthly" || repeat === "yearly" ? start!.date.getDate() : undefined;

    const startTime = start?.time ?? null;
    // An end on another day would read as ending before it starts.
    const sameDay = start && end && dateKey(start.date) === dateKey(end.date);
    const endTime = sameDay && end.time !== startTime ? end.time : null;

    (over ? result.past : result.tasks).push({
      ics_uid: first("UID")?.value.trim() || null,
      title:
        unescapeText(first("SUMMARY")?.value).replace(/\s+/g, " ").slice(0, 200) ||
        "Untitled event",
      due_date: due,
      start_time: startTime,
      end_time: endTime,
      status: "todo",
      completed: status === "COMPLETED",
      details:
        description || repeat
          ? JSON.stringify({
              description,
              checklist: [],
              labels: [],
              attachments: [],
              repeat,
              repeatDay,
            })
          : null,
    });
  }

  return result;
}
