// =============================================================================
// LLM INTEGRATION — Groq SDK with Retry Logic
// Wraps Groq's chat completions API with exponential backoff retry,
// template variable resolution, and structured error handling.
// =============================================================================

import Groq from 'groq-sdk';

// ---------------------------------------------------------------------------
// Client Instance (lazy initialization to allow env var loading)
// ---------------------------------------------------------------------------

let _groqClient: Groq | null = null;

function getGroqClient(): Groq {
  if (!_groqClient) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error(
        'GROQ_API_KEY environment variable is not set. ' +
        'Get your API key from https://console.groq.com/keys'
      );
    }
    _groqClient = new Groq({ apiKey });
  }
  return _groqClient;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/** Default model to use if not specified in step config */
const DEFAULT_MODEL = 'llama-3.1-8b-instant';

/** Default temperature for LLM calls */
const DEFAULT_TEMPERATURE = 0.7;

/** Maximum number of retry attempts on failure (spec: retry up to 2 times) */
const MAX_RETRIES = 2;

/** Base delay for exponential backoff (milliseconds) */
const BASE_RETRY_DELAY_MS = 1000;

/** Request timeout (milliseconds) */
const REQUEST_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LlmCallConfig {
  /** The prompt template (may contain {{variable}} placeholders) */
  prompt: string;
  /** Groq model identifier (default: llama-3.1-8b-instant) */
  model?: string;
  /** Sampling temperature (default: 0.7) */
  temperature?: number;
  /** System message to prepend */
  system_prompt?: string;
  /** Maximum tokens to generate */
  max_tokens?: number;
}

export interface LlmCallResult {
  /** The generated text response */
  content: string;
  /** Model used */
  model: string;
  /** Number of attempts made (1 = first try succeeded) */
  attempts: number;
  /** Token usage statistics */
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

// ---------------------------------------------------------------------------
// Core Function
// ---------------------------------------------------------------------------

/**
 * Call the Groq LLM API with retry logic and exponential backoff.
 *
 * Retry behavior (per spec):
 * - Retries up to 2 times on timeout or transient errors
 * - Uses exponential backoff: 1s, 2s delays between attempts
 * - Non-retryable errors (auth, invalid model) fail immediately
 *
 * @param resolvedPrompt - The prompt with all template variables already resolved
 * @param config - Step configuration containing model, temperature, etc.
 * @returns The LLM response with metadata
 */
export async function callLlm(
  resolvedPrompt: string,
  config: LlmCallConfig
): Promise<LlmCallResult> {
  const groq = getGroqClient();
  const model = config.model || DEFAULT_MODEL;
  const temperature = config.temperature ?? DEFAULT_TEMPERATURE;

  // Build the messages array
  const messages: Groq.Chat.ChatCompletionMessageParam[] = [];

  if (config.system_prompt) {
    messages.push({ role: 'system', content: config.system_prompt });
  }

  messages.push({ role: 'user', content: resolvedPrompt });

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
    try {
      

      const completion = await groq.chat.completions.create(
        {
          messages,
          model,
          temperature,
          max_tokens: config.max_tokens || 2048,
        },
        {
          timeout: REQUEST_TIMEOUT_MS,
        }
      );

      const content = completion.choices[0]?.message?.content || '';

      

      return {
        content,
        model,
        attempts: attempt,
        usage: completion.usage
          ? {
              prompt_tokens: completion.usage.prompt_tokens,
              completion_tokens: completion.usage.completion_tokens,
              total_tokens: completion.usage.total_tokens,
            }
          : undefined,
      };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      // Check if error is retryable
      if (!isRetryableError(error) || attempt > MAX_RETRIES) {
        console.error(
          `[LLM] Non-retryable error or max retries reached on attempt ${attempt}:`,
          lastError.message
        );
        break;
      }

      // Exponential backoff: 1s, 2s
      const delay = BASE_RETRY_DELAY_MS * attempt;
      console.warn(
        `[LLM] Retryable error on attempt ${attempt}. ` +
        `Retrying in ${delay}ms: ${lastError.message}`
      );
      await sleep(delay);
    }
  }

  throw new Error(
    `LLM call failed after ${MAX_RETRIES + 1} attempts. ` +
    `Last error: ${lastError?.message || 'Unknown error'}`
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Determine if an error is retryable (transient network/timeout errors).
 * Non-retryable: authentication errors, invalid model, malformed requests.
 */
function isRetryableError(error: unknown): boolean {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();

    // Non-retryable errors
    const nonRetryable = [
      'authentication',
      'invalid api key',
      'unauthorized',
      'forbidden',
      'invalid_model',
      'model_not_found',
      'invalid_request',
    ];
    if (nonRetryable.some((term) => message.includes(term))) {
      return false;
    }

    // Retryable errors (timeout, rate limit, server errors)
    const retryable = [
      'timeout',
      'econnreset',
      'econnrefused',
      'rate_limit',
      'too many requests',
      '429',
      '500',
      '502',
      '503',
      '504',
      'service_unavailable',
      'internal_server_error',
    ];
    if (retryable.some((term) => message.includes(term))) {
      return true;
    }
  }

  // Default: retry on unknown errors (conservative)
  return true;
}

/** Promise-based sleep utility */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
