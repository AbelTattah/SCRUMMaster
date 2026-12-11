"use server";

import { headers } from "next/headers";

import { getCurrentUser } from "@/lib/auth";
import { supportRequestEmail } from "@/lib/emails";
import { sendMail } from "@/lib/mail";
import { parseSupportRequest } from "@/lib/support";
import { supportAddress } from "@/lib/supportAddress";

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;

// The form is open to signed-out visitors, so cap how often one sender can use
// it. Held in memory: it resets on restart and is counted per server instance.
const recent = new Map<string, number[]>();

function allow(key: string): boolean {
  const cutoff = Date.now() - WINDOW_MS;
  const sent = (recent.get(key) ?? []).filter((time) => time > cutoff);

  if (sent.length >= MAX_PER_WINDOW) {
    return false;
  }

  recent.set(key, [...sent, Date.now()]);

  return true;
}

export async function submitSupportRequest(
  formData: FormData,
): Promise<{ error?: string }> {
  // A field people never see. Bots fill it in; tell them it worked.
  if (formData.get("website")) {
    return {};
  }

  const { request, error } = parseSupportRequest({
    name: formData.get("name"),
    email: formData.get("email"),
    topic: formData.get("topic"),
    subject: formData.get("subject"),
    message: formData.get("message"),
  });

  if (!request) {
    return { error };
  }

  const to = supportAddress();

  if (!to) {
    return { error: "Support requests are not set up on this server yet." };
  }

  // A signed-out visitor, or an unreachable auth server, must not block help.
  const current = await getCurrentUser().catch(() => null);
  const forwarded = (await headers()).get("x-forwarded-for");
  const sender = current?.id ?? forwarded?.split(",")[0]?.trim() ?? "unknown";

  if (!allow(sender)) {
    return { error: "You have sent several requests recently. Please try again in an hour." };
  }

  const result = await sendMail({
    to,
    replyTo: request.email,
    ...supportRequestEmail({ ...request, userId: current?.id ?? null }),
    userId: current?.id ?? null,
  });

  if (!result.ok) {
    console.error("[support] could not send request", result.error);

    return { error: "We could not send your request. Please try again in a few minutes." };
  }

  return {};
}
