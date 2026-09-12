"use client";

import { useEffect, useRef } from "react";

/**
 * Cloudflare Turnstile widget for the public claim form.
 *
 * The script is injected here rather than in the page's <head> because the
 * app's CSP uses a per-request nonce with 'strict-dynamic' (src/middleware.ts):
 * a script inserted by an already-trusted bundle inherits that trust, so no
 * host allowlist entry for script-src is needed. The iframe Turnstile renders
 * does need frame-src, which the middleware grants.
 *
 * Rendered only when a site key is configured, so local development, CI and
 * the E2E suite are unaffected.
 */

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
      language?: string;
      theme?: "light" | "dark" | "auto";
    },
  ) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      // Allow a later mount to retry rather than caching the failure.
      scriptPromise = null;
      reject(new Error("Turnstile script could not be loaded"));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export function TurnstileWidget({
  siteKey,
  onToken,
}: {
  siteKey: string;
  /** Called with the token on success, and with null when it expires or errors. */
  onToken: (token: string | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  // Held in a ref so a new callback identity on re-render does not tear down
  // and re-create the widget (which would discard an already-solved
  // challenge and make the user do it again).
  const onTokenRef = useRef(onToken);
  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    let cancelled = false;
    let widgetId: string | null = null;
    const container = containerRef.current;

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !container || !window.turnstile) return;
        widgetId = window.turnstile.render(container, {
          sitekey: siteKey,
          language: "de",
          callback: (token) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(null),
          "error-callback": () => onTokenRef.current(null),
        });
      })
      .catch(() => {
        if (!cancelled) onTokenRef.current(null);
      });

    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey]);

  return <div ref={containerRef} className="mt-6" />;
}
