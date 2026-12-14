/**
 * The server sends reminder emails and push messages itself, so they reach
 * people who have the app closed without any outside scheduler.
 *
 * One timer per server process. `DIGEST_SCHEDULE=off` disables it, for a
 * deployment that calls /api/notifications/digest from its own scheduler.
 */
import { runDigest } from "@/lib/notify";
import { sendTrialReminders } from "@/lib/trialReminders";

const EVERY_MS = 10 * 60 * 1000;
const FIRST_AFTER_MS = 60 * 1000;

/**
 * Only a real hosted server sends mail: not development (which may point at
 * the live database), the desktop app, or a serverless host, where a timer
 * does not survive between requests.
 */
export function digestScheduleEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.NODE_ENV === "production" &&
    env.DIGEST_SCHEDULE !== "off" &&
    env.SCRUM_DESKTOP !== "1" &&
    !env.VERCEL &&
    Boolean(env.SUPABASE_SERVICE_ROLE_KEY)
  );
}

let running = false;

export async function runScheduledDigest(): Promise<void> {
  // A slow mail server must not stack runs, which would send things twice.
  if (running) {
    return;
  }

  running = true;

  try {
    const { sent, failed } = await runDigest();

    if (sent || failed) {
      console.log(`[digest] ${sent} sent, ${failed} failed`);
    }

    await sendTrialReminders();
  } catch (error) {
    console.error("[digest] run failed", error);
  } finally {
    running = false;
  }
}

export function startDigestSchedule(): void {
  if (!digestScheduleEnabled()) {
    return;
  }

  setTimeout(() => void runScheduledDigest(), FIRST_AFTER_MS).unref();
  setInterval(() => void runScheduledDigest(), EVERY_MS).unref();
  console.log("[digest] reminders are checked every 10 minutes");
}
