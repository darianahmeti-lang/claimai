import { connection } from "next/server";
import { FutureArchiveExperience } from "@/components/future-archive/FutureArchiveExperience";

// This route must be dynamically rendered: the app's CSP is nonce-based
// (see src/middleware.ts), and Next.js can only inject that nonce into its
// own framework scripts during server-side rendering of a live request —
// a statically prerendered page has no request/nonce at build time, so its
// scripts get built without one and the browser refuses to run them.
export default async function FutureArchivePage() {
  await connection();
  return <FutureArchiveExperience />;
}
