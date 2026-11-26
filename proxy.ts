import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server"

const isProtectedRoute = createRouteMatcher([
  "/dashboard(.*)",
  "/chats(.*)",
  "/api-keys(.*)",
  "/billing(.*)",
  "/memory(.*)",
  "/profile(.*)",
  "/usage(.*)",
  "/schedules(.*)",
  "/api/chats(.*)",
  "/api/connections(.*)",
])

export default clerkMiddleware(
  async (auth, req) => {
    if (isProtectedRoute(req)) {
      await auth.protect()
    }
  },
  {
    // Local clock drift can reject a fresh session and cause a sign-in loop.
    // Production keeps Clerk's default clock tolerance.
    clockSkewInMs: process.env.NODE_ENV === "development" ? 60_000 : undefined,
  }
)

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
}
