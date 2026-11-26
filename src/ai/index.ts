import { config } from "@/lib/config";
import { logger } from "@/lib/logger";
import type { AIProvider } from "@/ai/provider";
import { MockAIProvider } from "@/ai/mock-provider";
import { OpenAIProvider } from "@/ai/openai-provider";
import { AnthropicProvider } from "@/ai/anthropic-provider";

let provider: AIProvider | null = null;

export function getAIProvider(): AIProvider {
  if (provider) return provider;

  if (config.AI_PROVIDER === "openai" && config.AI_API_KEY) {
    provider = new OpenAIProvider(config.AI_API_KEY, config.AI_MODEL);
  } else if (config.AI_PROVIDER === "anthropic" && config.AI_API_KEY) {
    provider = new AnthropicProvider(config.AI_API_KEY, config.AI_MODEL);
  } else {
    // Fail-safe default (spec §65, §101): the app must still boot and the
    // claim workflow must still function even without a real AI key.
    //
    // Say so out loud when a real provider was asked for but no key was
    // supplied. The fallback itself is deliberate, but silently answering
    // with a heuristic while the operator believes a model is running is
    // how a demo ends up presenting mock output as AI. (Each AIRun row
    // also records which provider actually ran, so this is visible after
    // the fact either way.)
    if (config.AI_PROVIDER !== "mock") {
      logger.warn("AI_API_KEY is not set — falling back to the mock provider", {
        requestedProvider: config.AI_PROVIDER,
      });
    }
    provider = new MockAIProvider();
  }
  return provider;
}

export * from "@/ai/provider";
export * from "@/ai/analysis/schema";
