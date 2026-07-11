import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getStripe } from "@/lib/stripe";
import { setPlanByClerkId } from "@/lib/db";

/** Reconciliation (F7): query Stripe directly for this user's subscription
 * state and heal the DB. Runs on billing-page load after checkout — makes
 * local dev work without `stripe listen`, and heals missed webhooks. */
export async function POST() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const stripe = getStripe();
  const subs = await stripe.subscriptions.search({
    query: `metadata['clerk_id']:'${userId}' AND status:'active'`,
    limit: 1,
  });

  const plan = subs.data.length > 0 ? "pro" : "free";
  await setPlanByClerkId(userId, plan);
  return NextResponse.json({ plan });
}
