import { createSign, generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  siteUrl: () => "https://app.example",
  supabaseServiceRoleKey: () => "test-key",
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("no database");
  },
}));

import { confirmUrl, emailEligible, readConfirmToken, readUnsubscribeToken, unsubscribeUrl } from "@/lib/emailConsent";
import { blockedReason, limitReason, noteFailure, resetPause, undeliverable } from "@/lib/mailPolicy";
import { stringToSign, suppressionsFrom, verifySnsMessage, type SnsMessage } from "@/lib/sns";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const row = (minutesAgo: number, status = "sent", subject = "Hello") => ({
  subject,
  status,
  created_at: new Date(NOW - minutesAgo * 60_000).toISOString(),
});
const token = (url: string) => new URL(url).searchParams.get("t")!;

describe("sending limits", () => {
  beforeEach(resetPause);

  it("refuses reserved addresses, not real ones", () => {
    expect(undeliverable("pe@example.com")).toBe(true);
    expect(undeliverable("a@mail.test")).toBe(true);
    expect(undeliverable("a@gmail.com")).toBe(false);
  });

  it("stops retrying an address after three failures in a day", () => {
    const message = { subject: "Hello", optional: false };
    expect(limitReason([row(5, "failed"), row(10, "failed")], message, NOW)).toBeNull();
    expect(limitReason([row(5, "failed"), row(10, "failed"), row(20, "failed")], message, NOW)).toMatch(/failed/);
  });

  it("does not send the same reminder twice within the hour", () => {
    expect(limitReason([row(5)], { subject: "Hello", optional: true }, NOW)).toMatch(/just sent/);
    expect(limitReason([row(5)], { subject: "Hello", optional: false }, NOW)).toBeNull();
  });

  it("caps reminders per day", () => {
    const rows = [1, 2, 3, 4, 5, 6].map((h) => row(h * 70, "sent", `s${h}`));
    expect(limitReason(rows, { subject: "new", optional: true }, NOW)).toMatch(/Daily/);
  });

  it("goes quiet when the provider refuses mail altogether", async () => {
    noteFailure("554 5.7.1 Outbound sending is disabled for this account", NOW);
    expect(await blockedReason("a@gmail.com", { subject: "s", optional: false }, NOW + 1000)).toMatch(/paused/);
    expect(await blockedReason("a@gmail.com", { subject: "s", optional: false }, NOW + 31 * 60_000)).toBeNull();
  });
});

describe("consent", () => {
  it("needs both the switch and a confirmed current address", () => {
    const profile = { email: "a@b.co", notify_email: true, email_confirmed_for: "a@b.co" };
    expect(emailEligible(profile)).toBe(true);
    expect(emailEligible({ ...profile, email_confirmed_for: "old@b.co" })).toBe(false);
    expect(emailEligible({ ...profile, notify_email: false })).toBe(false);
  });

  it("signs links that cannot be edited or swapped", () => {
    const unsubscribe = token(unsubscribeUrl("u1"));
    expect(readUnsubscribeToken(unsubscribe)).toEqual({ userId: "u1" });
    expect(readUnsubscribeToken(`x${unsubscribe}`)).toBeNull();
    // An unsubscribe link must not work as a confirmation.
    expect(readConfirmToken(unsubscribe)).toBeNull();
    expect(readConfirmToken(token(confirmUrl("u1", "A@b.co", NOW)), NOW)).toMatchObject({ email: "a@b.co" });
    expect(readConfirmToken(token(confirmUrl("u1", "a@b.co", NOW)), NOW + 8 * 86_400_000)).toBeNull();
  });
});

describe("bounces and complaints", () => {
  it("suppresses hard bounces and complaints only", () => {
    const bounce = (bounceType: string) => ({
      eventType: "Bounce",
      bounce: { bounceType, bouncedRecipients: [{ emailAddress: "A@b.co" }] },
    });
    expect(suppressionsFrom(bounce("Permanent"))).toEqual([{ email: "a@b.co", reason: "bounce" }]);
    expect(suppressionsFrom(bounce("Transient"))).toEqual([]);
    expect(
      suppressionsFrom({ eventType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "c@d.co" }] } }),
    ).toEqual([{ email: "c@d.co", reason: "complaint" }]);
  });

  it("believes only a correctly signed message with an Amazon certificate", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const message: SnsMessage = {
      Type: "Notification",
      MessageId: "1",
      TopicArn: "arn:aws:sns:us-east-1:1:t",
      Message: "{}",
      Timestamp: "2026-12-16T00:00:00Z",
      SignatureVersion: "2",
      Signature: "",
      SigningCertURL: "https://sns.us-east-1.amazonaws.com/cert.pem",
    };
    message.Signature = createSign("RSA-SHA256").update(stringToSign(message)).sign(privateKey, "base64");
    const cert = async () => publicKey.export({ type: "spki", format: "pem" }).toString();

    expect(await verifySnsMessage(message, cert)).toBe(true);
    expect(await verifySnsMessage({ ...message, Message: "changed" }, cert)).toBe(false);
    expect(await verifySnsMessage({ ...message, SigningCertURL: "https://evil.example/cert.pem" }, cert)).toBe(false);
  });
});
