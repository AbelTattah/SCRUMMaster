import { describe, expect, it } from "vitest";

import {
  applyControls,
  dateKey,
  DEFAULT_CONTROLS,
  dueInfo,
  isDateKey,
  monthGrid,
  parseDetails,
  parseQuickAdd,
  serializeDetails,
  statusOf,
  toCsv,
} from "@/lib/taskModel";
import type { TeamTodo } from "@/lib/types";

// Tuesday, 8 December 2026, local time.
const NOW = new Date(2026, 11, 8, 12);

function todo(overrides: Partial<TeamTodo> = {}): TeamTodo {
  return {
    id: "t1",
    user_id: "u1",
    title: "Task",
    completed: false,
    start_time: null,
    end_time: null,
    assignee_id: null,
    sprint_id: null,
    story_points: null,
    blocker: null,
    legacy_id: null,
    created_at: "2026-12-01T08:00:00.000Z",
    owner_name: "Owner",
    owner_avatar: null,
    assignee_name: null,
    assignee_avatar: null,
    ...overrides,
  };
}

describe("statusOf", () => {
  it("lets an explicit board column override the schedule", () => {
    expect(statusOf(todo({ start_time: "09:00" }))).toBe("progress");
    expect(statusOf(todo({ start_time: "09:00", status: "todo" }))).toBe("todo");
    expect(statusOf(todo({ status: "in_progress" }))).toBe("progress");
    expect(statusOf(todo({ blocker: "waiting" }))).toBe("blocked");
    expect(statusOf(todo({ blocker: "waiting", completed: true }))).toBe("done");
  });
});

describe("parseQuickAdd", () => {
  it("takes marked priority, date and labels out of the title", () => {
    expect(parseQuickAdd("Fix login !high ^fri #Bug", NOW)).toEqual({
      title: "Fix login",
      priority: 2,
      due_date: "2026-12-11",
      labels: ["bug"],
    });
  });

  it("leaves ordinary words, issue numbers and unknown marks alone", () => {
    const parsed = parseQuickAdd("Review today's #123 report! !soon ^later", NOW);

    expect(parsed.title).toBe("Review today's #123 report! !soon ^later");
    expect(parsed.priority).toBeNull();
    expect(parsed.due_date).toBeNull();
  });

  it("treats a weekday as the next one, never today", () => {
    expect(parseQuickAdd("x ^tuesday", NOW).due_date).toBe("2026-12-15");
    expect(parseQuickAdd("x ^tomorrow", NOW).due_date).toBe("2026-12-09");
  });
});

describe("dates", () => {
  it("rejects impossible dates", () => {
    expect(isDateKey("2026-02-30")).toBe(false);
    expect(isDateKey("2026-02-28")).toBe(true);
  });

  it("labels due dates relative to today", () => {
    expect(dueInfo("2026-12-07", false, NOW)?.tone).toBe("overdue");
    expect(dueInfo("2026-12-08", false, NOW)?.label).toBe("Today");
    expect(dueInfo("2026-12-07", true, NOW)?.tone).toBe("done");
  });

  it("builds a Monday-first six week grid", () => {
    const grid = monthGrid(NOW);

    expect(grid).toHaveLength(42);
    expect(dateKey(grid[0])).toBe("2026-11-30");
  });
});

describe("details", () => {
  it("round-trips and survives bad input", () => {
    const details = { description: "Notes", checklist: [{ id: "a", text: "Step", done: true }], labels: ["ux"], attachments: [{ id: "f", name: "a.png", type: "image/png", size: 3 }] };

    expect(parseDetails(serializeDetails(details))).toEqual(details);
    expect(parseDetails("not json").checklist).toEqual([]);
    expect(serializeDetails(parseDetails(null))).toBeNull();
  });
});

describe("applyControls", () => {
  const rows = [
    todo({ id: "a", priority: 4, due_date: null }),
    todo({ id: "b", priority: 1, due_date: "2026-12-20" }),
    todo({ id: "c", due_date: "2026-12-10", details: JSON.stringify({ labels: ["ux"] }) }),
  ];
  const ids = (list: TeamTodo[]) => list.map((row) => row.id);

  it("sorts with unset values last", () => {
    expect(ids(applyControls(rows, { ...DEFAULT_CONTROLS, sort: "due" }))).toEqual(["c", "b", "a"]);
    expect(ids(applyControls(rows, { ...DEFAULT_CONTROLS, sort: "priority" }))).toEqual(["b", "a", "c"]);
  });

  it("filters by label and priority", () => {
    expect(ids(applyControls(rows, { ...DEFAULT_CONTROLS, label: "ux" }))).toEqual(["c"]);
    expect(ids(applyControls(rows, { ...DEFAULT_CONTROLS, priority: 1 }))).toEqual(["b"]);
  });
});

describe("toCsv", () => {
  it("quotes cells and neutralises spreadsheet formulas", () => {
    const csv = toCsv([todo({ title: '=HYPERLINK("x")' })]);

    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
