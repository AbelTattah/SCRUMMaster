import { NextResponse } from "next/server";

import { handlePaystackEvent, type PaystackEvent } from "@/lib/billingEvents";
import { validSignature } from "@/lib/paystack";

/**
 * Paystack webhook. This is the only thing that grants paid access; the page
 * the buyer returns to is never trusted.
 */
export async function POST(request: Request) {
  const secret = process.env.PAYSTACK_SECRET_KEY;

  if (!secret) {
    return NextResponse.json({ error: "Billing is not configured." }, { status: 503 });
  }

  const body = await request.text();

  if (!validSignature(body, request.headers.get("x-paystack-signature"), secret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  let event: PaystackEvent;

  try {
    event = JSON.parse(body) as PaystackEvent;
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }

  await handlePaystackEvent(event);

  return NextResponse.json({ received: true });
}
