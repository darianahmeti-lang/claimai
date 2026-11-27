import fs from "node:fs/promises";
import { maskEmail } from "@/lib/privacy";
import path from "node:path";
import { logger } from "@/lib/logger";
import type { EmailMessage, EmailProvider } from "@/emails/types";

const OUTBOX_DIR = path.join(process.cwd(), ".local-outbox");

/** In-memory outbox so tests can assert on sent emails without touching disk. */
export const mockOutbox: EmailMessage[] = [];

/**
 * Mock email provider for local development/CI without a real SMTP server:
 * writes each email as an .html file under .local-outbox/ (open in a
 * browser to inspect it) and keeps an in-memory copy for tests.
 */
export class MockEmailProvider implements EmailProvider {
  readonly name = "mock";

  async send(message: EmailMessage): Promise<void> {
    mockOutbox.push(message);
    if (mockOutbox.length > 200) mockOutbox.shift();

    try {
      await fs.mkdir(OUTBOX_DIR, { recursive: true });
      const filename = `${Date.now()}-${message.to.replace(/[^a-z0-9]/gi, "_")}.html`;
      await fs.writeFile(path.join(OUTBOX_DIR, filename), message.html, "utf-8");
    } catch (err) {
      logger.warn("Failed to write mock email to disk", { error: String(err) });
    }

    logger.info("Mock email sent", { to: maskEmail(message.to) });
  }
}
