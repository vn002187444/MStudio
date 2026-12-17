import {
  ModelGatewayError,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
} from "./types.ts";

export interface NamedProvider {
  name: string;
  provider: ModelProvider;
}

export interface MultiProviderRouterOptions {
  providers: NamedProvider[];
  cooldownMs?: number;
}

/**
 * Multi-Provider Circuit Breaker Router (Ollama Local -> Gemini -> OpenRouter)
 * Học từ kiến trúc LLMFactory (ZaloAgents) & AutoSEO ModelChecker (cooldown 2 phút).
 */
export class MultiProviderRouter implements ModelProvider {
  private readonly providers: NamedProvider[];
  private readonly cooldownMs: number;
  private readonly openUntil = new Map<string, number>();

  constructor(options: MultiProviderRouterOptions) {
    this.providers = options.providers;
    this.cooldownMs = options.cooldownMs ?? 120_000;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const now = Date.now();
    let lastError: unknown;

    for (const entry of this.providers) {
      const blockedUntil = this.openUntil.get(entry.name) ?? 0;
      if (blockedUntil > now) {
        continue;
      }
      try {
        const result = await entry.provider.generate(request);
        this.openUntil.delete(entry.name);
        return result;
      } catch (error) {
        lastError = error;
        this.openUntil.set(entry.name, Date.now() + this.cooldownMs);
      }
    }

    if (lastError instanceof ModelGatewayError) {
      throw lastError;
    }
    throw new ModelGatewayError(
      lastError instanceof Error ? lastError.message : "all AI providers failed or circuit-open",
      "PROVIDER_ERROR",
    );
  }
}
