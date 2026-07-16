import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

const isProtectedRoute = createRouteMatcher(["/workspace(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (isProtectedRoute(req)) {
    // Plain protect() so Clerk runs its handshake — the redirect that syncs
    // the server session cookie when the browser has a client session but
    // the server cookie is stale (the post-OAuth state). A custom
    // unauthenticatedUrl SKIPS the handshake, causing an infinite
    // /workspace <-> /sign-in loop. Unauthenticated users still land on the
    // local /sign-in via NEXT_PUBLIC_CLERK_SIGN_IN_URL (not the hosted page).
    await auth.protect();
  }
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
