import { isSnsUrl, suppressionsFrom, verifySnsMessage, type SnsMessage } from "@/lib/sns";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Bounce and complaint events from Amazon SES, delivered through SNS. */
export async function POST(request: Request) {
  const topic = process.env.SES_SNS_TOPIC_ARN;
  const message = (await request.json().catch(() => null)) as SnsMessage | null;

  if (!topic || !message || message.TopicArn !== topic || !(await verifySnsMessage(message))) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (message.Type === "SubscriptionConfirmation") {
    if (message.SubscribeURL && isSnsUrl(message.SubscribeURL)) {
      await fetch(message.SubscribeURL);
    }

    return Response.json({ ok: true });
  }

  let event: unknown;

  try {
    event = JSON.parse(message.Message);
  } catch {
    return Response.json({ ok: true, suppressed: 0 });
  }

  const found = suppressionsFrom(event);

  if (found.length > 0) {
    const { error } = await createAdminClient()
      .from("email_suppressions")
      .upsert(found, { onConflict: "email" });

    if (error) {
      // A non-2xx answer makes SNS deliver it again.
      return Response.json({ error: "Could not record." }, { status: 500 });
    }
  }

  return Response.json({ ok: true, suppressed: found.length });
}
