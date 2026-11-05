import { describe, it, expect, vi } from "vitest";

/**
 * `await connection()` in the root layout looks like a no-op — it takes no
 * arguments and its result is discarded — which makes it an easy line to
 * delete in a cleanup. Removing it would silently bring back statically
 * prerendered pages, whose scripts carry no CSP nonce and are blocked in a
 * production build (the login page stops working). That only shows in a
 * production build, never under `next dev`, so this pins the line itself.
 */

let releaseRequest!: () => void;
const connection = vi.fn(() => new Promise<void>((resolve) => (releaseRequest = resolve)));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection,
}));

describe("RootLayout", () => {
  it("waits for the incoming request before rendering, so no page is prerendered without a nonce", async () => {
    const { default: RootLayout } = await import("@/app/layout");

    let rendered = false;
    const output = RootLayout({ children: null }).then((tree) => {
      rendered = true;
      return tree;
    });

    await Promise.resolve();
    expect(connection).toHaveBeenCalledTimes(1);
    expect(rendered).toBe(false);

    releaseRequest();
    expect(await output).toBeTruthy();
    expect(rendered).toBe(true);
  });
});
