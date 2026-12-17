import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildNotifications } from "@/lib/notifications";

const db = { admin: true };
const mocks = vi.hoisted(() => ({
  notificationRecipients: vi.fn(),
  notificationsForUser: vi.fn(),
  markNotificationsEmailed: vi.fn(),
  wasEmailed: vi.fn(),
  countTodosCreatedSince: vi.fn(),
  sendMail: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/data/profiles", () => ({
  notificationRecipients: mocks.notificationRecipients,
  findProfileByEmail: vi.fn(),
}));
vi.mock("@/lib/data/notifications", () => ({
  notificationsForUser: mocks.notificationsForUser,
  markNotificationsEmailed: mocks.markNotificationsEmailed,
  wasEmailed: mocks.wasEmailed,
}));
vi.mock("@/lib/data/todos", () => ({ countTodosCreatedSince: mocks.countTodosCreatedSince }));
vi.mock("@/lib/data/push", () => ({ subscriptionCount: vi.fn() }));
vi.mock("@/lib/push", () => ({ pushConfigured: () => false, pushPendingAlerts: vi.fn() }));
vi.mock("@/lib/emailConsent", () => ({
  emailEligible: (profile: { notify_email: boolean; email_confirmed_for?: string; email: string }) =>
    profile.notify_email && profile.email_confirmed_for === profile.email,
  unsubscribeUrl: () => "https://app.example/api/email/unsubscribe?t=x",
}));
vi.mock("@/lib/mail", () => ({ mailTransport: () => "log", sendMail: mocks.sendMail }));

import { runDigest } from "@/lib/notify";

describe("reminders and due dates", () => {
  const build = (due_date: string | null, start_time: string | null = null, end_time = start_time) =>
    buildNotifications(
      [{ id: "1", title: "Task", completed: false, blocker: null, due_date, start_time, end_time }],
      30,
      { now: 12 * 60, today: "2026-12-14" },
    );

  it("says nothing about a later day, whatever the time", () => {
    expect(build("2026-12-21", "09:30")).toEqual([]);
    expect(build("2026-12-21", "12:10")).toEqual([]);
  });

  it("is overdue after the due date, with or without a time", () => {
    expect(build("2026-12-11")[0]).toMatchObject({
      kind: "overdue",
      key: "todo:1:overdue:2026-12-11",
    });
    expect(build("2026-12-13", "23:00")[0].kind).toBe("overdue");
  });

  it("uses the time on the day itself", () => {
    expect(build("2026-12-14", "12:10", "13:00")[0].kind).toBe("reminder");
    expect(build("2026-12-14", "09:00")[0].kind).toBe("overdue");
    expect(build("2026-12-14")[0]).toMatchObject({ kind: "upcoming", detail: "Due today" });
  });

  it("still treats an undated time as today", () => {
    expect(build(null, "09:00")[0]).toMatchObject({ kind: "overdue", key: "todo:1:overdue" });
    expect(build(null)).toEqual([]);
  });
});

describe("scheduled digest", () => {
  const user = {
    id: "user-1",
    name: "Ama",
    email: "ama@example.com",
    notify_email: true,
    email_confirmed_for: "ama@example.com",
    notify_browser: false,
    notify_lead_minutes: 30,
  };

  beforeEach(() => {
    vi.resetAllMocks();
    // 10:00 in the app timezone, inside the hours the nudge may fire.
    vi.useFakeTimers({ now: new Date("2026-12-14T10:00:00Z") });
    mocks.notificationRecipients.mockResolvedValue([user]);
    mocks.notificationsForUser.mockResolvedValue([]);
    // Nothing added today, but used in the last two weeks.
    mocks.countTodosCreatedSince.mockImplementation((_user: string, since: Date | string) =>
      Promise.resolve(Date.now() - new Date(since).getTime() > 2 * 86_400_000 ? 3 : 0),
    );
    mocks.sendMail.mockResolvedValue({ ok: true });
  });

  it("reads with the service role, as there is no session", async () => {
    await runDigest();

    expect(mocks.notificationsForUser).toHaveBeenCalledWith(user, db);
    expect(mocks.countTodosCreatedSince.mock.calls[0][2]).toBe(db);
  });

  it("sends the planning nudge once a day", async () => {
    mocks.wasEmailed.mockResolvedValueOnce(false).mockResolvedValue(true);

    expect((await runDigest()).sent).toBe(1);
    expect((await runDigest()).sent).toBe(0);
    expect(mocks.sendMail).toHaveBeenCalledTimes(1);
    expect(mocks.markNotificationsEmailed).toHaveBeenCalledWith("user-1", ["nudge:2026-12-14"], db);
  });
});
