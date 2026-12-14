import { describe, expect, it, vi } from "vitest";

const runDigest = vi.hoisted(() => vi.fn());

vi.mock("@/lib/notify", () => ({ runDigest }));
vi.mock("@/lib/trialReminders", () => ({ sendTrialReminders: vi.fn() }));

import { digestScheduleEnabled, runScheduledDigest } from "@/lib/digestSchedule";

const server = { NODE_ENV: "production", SUPABASE_SERVICE_ROLE_KEY: "key" } as NodeJS.ProcessEnv;

describe("reminder schedule", () => {
  it("runs on a hosted production server", () => {
    expect(digestScheduleEnabled(server)).toBe(true);
  });

  it.each([
    { NODE_ENV: "development" },
    { DIGEST_SCHEDULE: "off" },
    { SCRUM_DESKTOP: "1" },
    { VERCEL: "1" },
    { SUPABASE_SERVICE_ROLE_KEY: "" },
  ])("stays off for %o", (override) => {
    expect(digestScheduleEnabled({ ...server, ...override } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("does not overlap a run that is still going", async () => {
    let finish = () => {};
    runDigest.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve({ sent: 0, failed: 0 });
      }),
    );

    const first = runScheduledDigest();
    await runScheduledDigest();
    finish();
    await first;

    expect(runDigest).toHaveBeenCalledTimes(1);
  });
});
