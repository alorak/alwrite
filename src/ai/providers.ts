// The model services. Each keeps the conversation in its own wire format and
// only ever adds to it. Requests go through the Rust side, which holds the key.

import Anthropic from "@anthropic-ai/sdk";
import { aiFetch, DEFAULT_URLS, type AiSettings, type Provider } from "../platform";
import { SYSTEM, TOOL } from "./edits";

export interface Call { id: string; input: unknown }
export interface Answer { text: string; calls: Call[]; stop: "done" | "refused" | "cut" | "invalid" }
export interface UserTurn { results: { call: string; text: string; failed: boolean }[]; texts: string[] }
export interface Chat { send(turn: UserTurn, onText: (text: string) => void, signal: AbortSignal): Promise<Answer> }

/** What the service said went wrong, or at least the status. */
async function failure(response: Response): Promise<Error> {
  const body = await response.text().catch(() => "");
  let message = "";
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string; message?: string } | [{ error?: { message?: string } }];
    const value = Array.isArray(parsed) ? parsed[0] : parsed;
    message = (typeof value.error === "string" ? value.error : value.error?.message) ?? ("message" in value ? value.message ?? "" : "");
  } catch { message = body.slice(0, 200); }
  return new Error(`${message || response.statusText || "HTTP"} (${response.status})`);
}

/** The data of a server-sent event stream, one JSON value at a time. */
export async function* events(response: Response): AsyncGenerator<unknown> {
  const reader = response.body!.pipeThrough(new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? "\n" : value;
      const lines = buffer.split(/\r\n|\n|\r(?!$)/);
      buffer = lines.pop()!;
      for (const line of lines) {
        const data = /^data:\s*(.*)$/.exec(line)?.[1];
        if (data && data !== "[DONE]") yield JSON.parse(data);
      }
      if (done) return;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

// ---- Claude ------------------------------------------------------------------

type Message = Anthropic.Beta.Messages.BetaMessageParam;

function claude(settings: AiSettings): Chat {
  const own = !settings.baseUrl || settings.baseUrl.replace(/\/+$/, "") === DEFAULT_URLS.claude;
  const client = new Anthropic({
    apiKey: "managed", // The real one is added outside the page.
    baseURL: "http://assistant.invalid",
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const headers = Object.fromEntries([...new Headers(init?.headers)].filter(([name]) => /^(anthropic-(version|beta)|content-type|accept)$/.test(name)));
      return aiFetch(url.pathname + url.search, { method: init?.method, body: init?.body as string | undefined, headers, signal: init?.signal });
    },
  });
  let history: Message[] = [];
  return {
    async send(turn, onText, signal) {
      const content: Anthropic.Beta.Messages.BetaContentBlockParam[] = [
        ...turn.results.map(({ call, text, failed }) => ({ type: "tool_result" as const, tool_use_id: call, content: text, is_error: failed })),
        ...turn.texts.map((text) => ({ type: "text" as const, text })),
      ];
      const messages: Message[] = [...history, { role: "user", content }];
      const stream = client.beta.messages.stream({
        model: settings.model,
        max_tokens: 64_000,
        system: SYSTEM,
        messages,
        tools: [{ name: TOOL.name, description: TOOL.description, input_schema: TOOL.schema as Anthropic.Beta.Messages.BetaTool.InputSchema, ...(own && { eager_input_streaming: true }) }],
        output_config: { effort: "medium" },
        cache_control: { type: "ephemeral" },
        // A request declined for safety reasons is answered by the model Anthropic recommends for it.
        ...(own && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      }, { signal });
      stream.on("text", onText);
      const message = await stream.finalMessage();
      const text = message.content.flatMap((block) => (block.type === "text" ? block.text : [])).join("");
      switch (message.stop_reason) {
        // Nothing of these answers may be used, so the conversation goes on as if they were never given.
        case "refusal": return { text: "", calls: [], stop: "refused" };
        case "schema_enforcement_failed": return { text, calls: [], stop: "invalid" };
        case "max_tokens": case "model_context_window_exceeded": return { text, calls: [], stop: "cut" };
      }
      history = [...messages, { role: "assistant", content: message.content as Anthropic.Beta.Messages.BetaContentBlockParam[] }];
      const calls = message.stop_reason === "tool_use" ? message.content.flatMap((block) => (block.type === "tool_use" ? { id: block.id, input: block.input } : [])) : [];
      return { text, calls, stop: "done" };
    },
  };
}

// ---- OpenAI and everything that speaks its language --------------------------

interface OpenAiCall { id: string; type: "function"; function: { name: string; arguments: string } }
type OpenAiMessage = { role: "system" | "user" | "tool"; content: string; tool_call_id?: string } | { role: "assistant"; content: string | null; tool_calls?: OpenAiCall[] };

function openai(settings: AiSettings): Chat {
  let history: OpenAiMessage[] = [{ role: "system", content: SYSTEM }];
  return {
    async send(turn, onText, signal) {
      const messages: OpenAiMessage[] = [
        ...history,
        ...turn.results.map(({ call, text }) => ({ role: "tool" as const, tool_call_id: call, content: text })),
        ...(turn.texts.length ? [{ role: "user" as const, content: turn.texts.join("\n\n") }] : []),
      ];
      const response = await aiFetch("/chat/completions", {
        body: JSON.stringify({ model: settings.model, messages, stream: true, tools: [{ type: "function", function: { name: TOOL.name, description: TOOL.description, parameters: TOOL.schema } }] }),
        headers: { "content-type": "application/json" }, signal,
      });
      if (!response.ok) throw await failure(response);
      let text = "";
      let reason = "";
      const calls: OpenAiCall[] = [];
      for await (const event of events(response)) {
        const { choices, error } = event as { error?: { message?: string }; choices?: { finish_reason?: string; delta?: { content?: string | null; refusal?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[] };
        if (error) throw new Error(error.message ?? "error");
        const choice = choices?.[0];
        if (!choice) continue;
        reason = choice.finish_reason ?? reason;
        const added = choice.delta?.content ?? choice.delta?.refusal;
        if (added) { text += added; onText(added); }
        for (const part of choice.delta?.tool_calls ?? []) {
          const call = (calls[part.index ?? 0] ??= { id: part.id || crypto.randomUUID(), type: "function", function: { name: TOOL.name, arguments: "" } });
          call.function.arguments += part.function?.arguments ?? "";
        }
      }
      if (reason === "content_filter") return { text: "", calls: [], stop: "refused" };
      if (reason === "length") return { text, calls: [], stop: "cut" };
      const made = calls.filter(Boolean);
      history = [...messages, { role: "assistant", content: text || null, ...(made.length && { tool_calls: made }) }];
      return { text, calls: made.map((call) => ({ id: call.id, input: call.function.arguments })), stop: "done" };
    },
  };
}

// ---- Gemini ------------------------------------------------------------------

interface Part { text?: string; thought?: boolean; functionCall?: { id?: string; name: string; args?: unknown }; functionResponse?: { id?: string; name: string; response: unknown }; thoughtSignature?: string }

function gemini(settings: AiSettings): Chat {
  let history: { role: "user" | "model"; parts: Part[] }[] = [];
  return {
    async send(turn, onText, signal) {
      const parts: Part[] = [
        ...turn.results.map(({ call, text }) => ({ functionResponse: { ...(!call.startsWith("local-") && { id: call }), name: TOOL.name, response: { result: text } } })),
        ...turn.texts.map((text) => ({ text })),
      ];
      const contents = [...history, { role: "user" as const, parts }];
      const response = await aiFetch(`/models/${encodeURIComponent(settings.model.replace(/^models\//, ""))}:streamGenerateContent?alt=sse`, {
        body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents, tools: [{ functionDeclarations: [{ name: TOOL.name, description: TOOL.description, parameters: TOOL.schema }] }] }),
        headers: { "content-type": "application/json" }, signal,
      });
      if (!response.ok) throw await failure(response);
      let text = "";
      let reason = "";
      const answer: Part[] = [];
      for await (const event of events(response)) {
        const { candidates, promptFeedback } = event as { candidates?: { finishReason?: string; content?: { parts?: Part[] } }[]; promptFeedback?: { blockReason?: string } };
        if (promptFeedback?.blockReason) reason = "SAFETY";
        reason = candidates?.[0]?.finishReason ?? reason;
        for (const part of candidates?.[0]?.content?.parts ?? []) {
          answer.push(part); // Sent back as it came, with its signatures.
          if (part.text && !part.thought) { text += part.text; onText(part.text); }
        }
      }
      if (/SAFETY|PROHIBITED|BLOCKLIST|RECITATION|SPII/.test(reason)) return { text: "", calls: [], stop: "refused" };
      if (reason === "MAX_TOKENS") return { text, calls: [], stop: "cut" };
      if (reason === "MALFORMED_FUNCTION_CALL" || !answer.length) return { text, calls: [], stop: "invalid" };
      history = [...contents, { role: "model", parts: answer }];
      return { text, calls: answer.flatMap((part, index) => (part.functionCall ? { id: part.functionCall.id ?? `local-${index}`, input: part.functionCall.args } : [])), stop: "done" };
    },
  };
}

const CHATS: Record<Exclude<Provider, "off">, (settings: AiSettings) => Chat> = { claude, openai, gemini };
export const startChat = (settings: AiSettings): Chat | null => (settings.provider === "off" || !settings.model ? null : CHATS[settings.provider](settings));

export async function listModels(provider: Exclude<Provider, "off">): Promise<string[]> {
  const path = { claude: "/v1/models?limit=100", openai: "/models", gemini: "/models?pageSize=200" }[provider];
  const response = await aiFetch(path, { method: "GET", headers: provider === "claude" ? { "anthropic-version": "2023-06-01" } : {} });
  if (!response.ok) throw await failure(response);
  const body = await response.json() as { data?: { id: string }[]; models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const names = body.data?.map((model) => model.id) ?? body.models?.filter((model) => model.supportedGenerationMethods?.includes("generateContent") ?? true).map((model) => model.name.replace(/^models\//, "")) ?? [];
  return provider === "claude" ? names : names.sort();
}
