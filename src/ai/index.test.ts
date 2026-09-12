import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * Which provider actually ran is the difference between a demo showing a
 * model's answer and a demo showing a heuristic. getAIProvider() falls back
 * to the mock on purpose when no key is configured, so these tests pin down
 * when that fallback happens and that it is never silent.
 */

const configMock = {
  AI_PROVIDER: "mock" as "mock" | "openai" | "anthropic",
  AI_API_KEY: undefined as string | undefined,
  AI_MODEL: "mock-heuristic-v1",
};
const warn = vi.fn();

vi.mock("@/lib/config", () => ({
  get config() {
    return configMock;
  },
  isProduction: false,
}));

vi.mock("@/lib/logger", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
}));

async function load() {
  vi.resetModules();
  return import("@/ai");
}

beforeEach(() => {
  configMock.AI_PROVIDER = "mock";
  configMock.AI_API_KEY = undefined;
  configMock.AI_MODEL = "mock-heuristic-v1";
  warn.mockClear();
});

describe("getAIProvider", () => {
  it("uses the mock provider when AI_PROVIDER=mock, without warning", async () => {
    const { getAIProvider } = await load();
    expect(getAIProvider().name).toBe("mock");
    expect(warn).not.toHaveBeenCalled();
  });

  it("uses the real Anthropic provider when a key is configured", async () => {
    configMock.AI_PROVIDER = "anthropic";
    configMock.AI_API_KEY = "test-key";
    configMock.AI_MODEL = "claude-sonnet-5";

    const { getAIProvider } = await load();
    const provider = getAIProvider();
    expect(provider.name).toBe("anthropic");
    expect(provider.model).toBe("claude-sonnet-5");
  });

  it("uses the real OpenAI provider when a key is configured", async () => {
    configMock.AI_PROVIDER = "openai";
    configMock.AI_API_KEY = "test-key";
    configMock.AI_MODEL = "gpt-4o-mini";

    const { getAIProvider } = await load();
    expect(getAIProvider().name).toBe("openai");
  });

  it("falls back to the mock when a real provider is selected but no key is set — and says so", async () => {
    configMock.AI_PROVIDER = "anthropic";
    configMock.AI_API_KEY = undefined;

    const { getAIProvider } = await load();
    expect(getAIProvider().name).toBe("mock");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("AI_API_KEY"),
      expect.objectContaining({ requestedProvider: "anthropic" }),
    );
  });
});
