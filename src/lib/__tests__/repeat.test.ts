import { describe, expect, it } from "vitest";

import { parseIcs } from "@/lib/ics";
import { nextDueDate, parseDetails, serializeDetails, emptyDetails } from "@/lib/taskModel";

// A Monday.
const today = "2026-12-14";

describe("nextDueDate", () => {
  it.each([
    ["daily", "2026-12-14", "2026-12-15"],
    ["weekdays", "2026-12-18", "2026-12-21"],
    ["weekly", "2026-12-14", "2026-12-21"],
    ["fortnightly", "2026-12-14", "2026-12-28"],
    ["monthly", "2026-12-31", "2027-01-31"],
    ["yearly", "2026-12-14", "2027-12-14"],
  ] as const)("%s from %s", (repeat, due, expected) => {
    expect(nextDueDate(due, repeat, today)).toBe(expected);
  });

  it("skips the dates missed by finishing late", () => {
    expect(nextDueDate("2026-12-01", "daily", today)).toBe("2026-12-15");
    // Weekly on Tuesdays stays on Tuesdays.
    expect(nextDueDate("2026-11-10", "weekly", today)).toBe("2026-12-15");
  });

  it("moves on from the due date when finished early", () => {
    expect(nextDueDate("2026-12-16", "daily", today)).toBe("2026-12-17");
  });

  it("starts from today without a due date", () => {
    expect(nextDueDate(null, "weekly", today)).toBe("2026-12-21");
  });

  it("returns to the 31st after a short month", () => {
    expect(nextDueDate("2027-01-31", "monthly", "2027-01-31")).toBe("2027-02-28");
    expect(nextDueDate("2027-02-28", "monthly", "2027-02-28", 31)).toBe("2027-03-31");
  });
});

describe("repeat in task details", () => {
  it("is stored even when there is nothing else", () => {
    const stored = serializeDetails({ ...emptyDetails(), repeat: "weekly" });

    expect(parseDetails(stored).repeat).toBe("weekly");
  });

  it("ignores a rule it does not know", () => {
    expect(parseDetails('{"repeat":"hourly"}').repeat).toBeUndefined();
  });
});

describe("repeat from a calendar", () => {
  it.each([
    ["FREQ=DAILY", "daily"],
    ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "weekdays"],
    ["FREQ=WEEKLY;BYDAY=MO;WKST=SU", "weekly"],
    ["FREQ=WEEKLY;INTERVAL=2", "fortnightly"],
    ["FREQ=MONTHLY;BYMONTHDAY=14", "monthly"],
    ["FREQ=YEARLY;BYMONTH=12", "yearly"],
    ["FREQ=WEEKLY;BYDAY=MO,WE", undefined],
    ["FREQ=MONTHLY;BYDAY=2MO", undefined],
    ["FREQ=DAILY;COUNT=90", undefined],
    ["FREQ=DAILY;INTERVAL=3", undefined],
  ])("%s", (rule, expected) => {
    const text = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "SUMMARY:Standup",
      "DTSTART:20261214T090000",
      `RRULE:${rule}`,
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const [task] = parseIcs(text, new Date(2026, 11, 14, 8)).tasks;

    expect(parseDetails(task.details).repeat).toBe(expected);
  });
});
