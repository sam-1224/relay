import { NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { getStripe } from "@/lib/stripe";

/** Create a Stripe Checkout session for the Pro plan (test mode). */
export async function POST() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const user = await currentUser();
  const priceId = process.env.STRIPE_PRICE_ID_PRO;
  if (!priceId) {
    return NextResponse.json(
      { error: "Billing not configured (STRIPE_PRICE_ID_PRO missing)" },
      { status: 503 },
    );
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

  const session = await getStripe().checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    // clerk_id travels with the session so the webhook can update the plan.
    client_reference_id: userId,
    customer_email: user?.primaryEmailAddress?.emailAddress,
    metadata: { clerk_id: userId },
    subscription_data: { metadata: { clerk_id: userId } },
    success_url: `${appUrl}/workspace/billing?status=success`,
    cancel_url: `${appUrl}/workspace/billing?status=cancelled`,
  });

  return NextResponse.json({ url: session.url });
}
