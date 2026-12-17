import {
  ModelGatewayError,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
} from "./types.ts";

export const OLLAMA_DEFAULT_BASE_URL = "http://192.168.0.11:11434";
export const OLLAMA_DEFAULT_MODEL = "qwen2.5:3b";
export const OLLAMA_DEFAULT_TIMEOUT_MS = 45_000;

export interface OllamaAdapterOptions {
  baseUrl?: string;
  defaultModel?: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface OllamaGenerateResponse {
  response?: string;
  model?: string;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

export class OllamaAdapter implements ModelProvider {
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: OllamaAdapterOptions = {}) {
    this.baseUrl = (options.baseUrl ?? OLLAMA_DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.defaultModel = options.defaultModel ?? OLLAMA_DEFAULT_MODEL;
    this.apiKey = options.apiKey?.trim() || undefined;
    this.fetchImpl = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    this.timeoutMs = options.timeoutMs ?? OLLAMA_DEFAULT_TIMEOUT_MS;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const model = request.model && !request.model.startsWith("gemini-")
      ? request.model
      : this.defaultModel;
    const timeoutMs = request.timeoutMs ?? this.timeoutMs;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.apiKey) {
      headers.authorization = `Bearer ${this.apiKey}`;
    }

    const res = await this.fetchImpl(`${this.baseUrl}/api/generate`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        system: request.systemPrompt,
        prompt: request.prompt,
        stream: false,
        options: {
          temperature: request.temperature ?? 0.3,
          num_predict: request.maxOutputTokens ?? 2048,
        },
      }),
    });

    if (!res.ok) {
      throw new ModelGatewayError(`ollama returned HTTP ${res.status}`, "PROVIDER_ERROR");
    }

    const payload = (await res.json()) as OllamaGenerateResponse;
    const text = (payload.response ?? "").trim();
    if (!text) {
      throw new ModelGatewayError("ollama returned no content", "PROVIDER_ERROR");
    }

    const inputTokens = payload.prompt_eval_count ?? 0;
    const outputTokens = payload.eval_count ?? 0;
    return {
      text,
      model: payload.model ?? model,
      finishReason: payload.done_reason ?? "stop",
      usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
    };
  }
}
