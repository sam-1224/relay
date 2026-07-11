import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { recordStripeEvent, setPlanByClerkId } from "@/lib/db";

/** Stripe webhook (spec §4 flow 3): verify signature → dedupe → update plan.
 * Idempotent via the stripe_events table (unique event_id). */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });
  }
  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  const payload = await request.text();
  let event: Stripe.Event;
  try {
    event = await getStripe().webhooks.constructEventAsync(payload, signature, secret);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  // Dedupe: re-delivered events are acknowledged but not re-processed.
  const fresh = await recordStripeEvent(event.id, event.type);
  if (!fresh) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      const clerkId = session.client_reference_id ?? session.metadata?.clerk_id;
      if (clerkId) await setPlanByClerkId(clerkId, "pro");
      break;
    }
    case "customer.subscription.deleted": {
      const sub = event.data.object;
      const clerkId = sub.metadata?.clerk_id;
      if (clerkId) await setPlanByClerkId(clerkId, "free");
      break;
    }
    default:
      break; // other events acknowledged, unprocessed
  }

  return NextResponse.json({ received: true });
}
