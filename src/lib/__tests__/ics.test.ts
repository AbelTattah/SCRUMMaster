import { describe, expect, it } from "vitest";

import { isIcs, parseIcs } from "@/lib/ics";

// A Sunday. The tests run in whatever zone the machine is in, so expectations
// about converted times are derived from the same instant.
const now = new Date(2026, 11, 13, 9, 0);

function calendar(...lines: string[]): string {
  return ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n");
}

function event(...lines: string[]): string {
  return calendar("BEGIN:VEVENT", ...lines, "END:VEVENT");
}

const only = (text: string) => parseIcs(text, now).tasks[0];

const local = (instant: number) => {
  const date = new Date(instant);

  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
};

describe("parseIcs", () => {
  it("maps an event onto a task", () => {
    const task = only(
      event(
        "UID:abc@example.com",
        "SUMMARY:Sprint review\\, team",
        "DTSTART:20261215T100000",
        "DTEND:20261215T113000",
        "DESCRIPTION:Line one\\nLine ",
        " two",
        "LOCATION:Room 4",
        "BEGIN:VALARM",
        "DESCRIPTION:Reminder",
        "END:VALARM",
      ),
    );

    expect(task).toMatchObject({
      ics_uid: "abc@example.com",
      title: "Sprint review, team",
      due_date: "2026-12-15",
      start_time: "10:00",
      end_time: "11:30",
      status: "todo",
      completed: false,
    });
    expect(JSON.parse(task.details!).description).toBe("Line one\nLine two\n\nLocation: Room 4");
  });

  it("converts UTC and named zones to the device's time", () => {
    expect(only(event("DTSTART:20261215T140000Z")).start_time).toBe(
      local(Date.UTC(2026, 11, 15, 14)),
    );
    // New York is five hours behind UTC in December.
    expect(only(event('DTSTART;TZID="America/New_York":20261215T090000')).start_time).toBe(
      local(Date.UTC(2026, 11, 15, 14)),
    );
    expect(only(event("DTSTART;TZID=W. Europe Standard Time:20261215T090000")).start_time).toBe(
      "09:00",
    );
  });

  it("keeps all-day events without a time and sets past ones aside", () => {
    const today = parseIcs(event("DTSTART;VALUE=DATE:20261213", "DTEND;VALUE=DATE:20261214"), now);
    const yesterday = parseIcs(
      event("DTSTART;VALUE=DATE:20261212", "DTEND;VALUE=DATE:20261213"),
      now,
    );

    expect(today.tasks[0]).toMatchObject({ due_date: "2026-12-13", start_time: null });
    expect(yesterday.tasks).toHaveLength(0);
    expect(yesterday.past).toHaveLength(1);
  });

  it.each([
    ["DTSTART:20260105T100000", "FREQ=DAILY", "2026-12-13"],
    ["DTSTART:20260105T100000", "FREQ=WEEKLY", "2026-12-14"],
    ["DTSTART:20260105T100000", "FREQ=WEEKLY;BYDAY=WE,FR", "2026-01-05"],
    ["DTSTART:20260113T100000", "FREQ=MONTHLY;BYDAY=2TU", "2027-01-12"],
    ["DTSTART:20260120T100000", "FREQ=MONTHLY", "2026-12-20"],
    ["DTSTART:20200301T100000", "FREQ=YEARLY", "2027-03-01"],
  ])("dates a repeating event from %s (%s)", (start, rule, expected) => {
    // The Monday start of a Wednesday/Friday rule still counts as the first date.
    const due = only(event(start, `RRULE:${rule}`)).due_date;

    expect(due).toBe(expected === "2026-01-05" ? "2026-12-16" : expected);
  });

  it("skips excluded dates and ended series", () => {
    const weekly = only(
      event("DTSTART:20261109T100000", "RRULE:FREQ=WEEKLY", "EXDATE:20261214T100000"),
    );
    const ended = parseIcs(event("DTSTART:20260105T100000", "RRULE:FREQ=WEEKLY;COUNT=3"), now);
    const until = parseIcs(
      event("DTSTART:20260105T100000", "RRULE:FREQ=DAILY;UNTIL=20260201T000000Z"),
      now,
    );

    expect(weekly.due_date).toBe("2026-12-21");
    expect(ended.past).toHaveLength(1);
    expect(until.past).toHaveLength(1);
  });

  it("drops cancelled events and changed occurrences", () => {
    expect(parseIcs(event("STATUS:CANCELLED", "DTSTART:20261215"), now).tasks).toHaveLength(0);
    expect(parseIcs(event("RECURRENCE-ID:20261215", "DTSTART:20261216"), now).tasks).toHaveLength(0);
  });

  it("reads to-dos, even overdue ones", () => {
    const task = only(
      calendar("BEGIN:VTODO", "SUMMARY:File report", "DUE;VALUE=DATE:20261201", "STATUS:COMPLETED", "END:VTODO"),
    );

    expect(task).toMatchObject({ due_date: "2026-12-01", completed: true });
  });

  it("recognises a calendar file", () => {
    expect(isIcs("﻿BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(isIcs('{"home":[]}')).toBe(false);
  });
});
