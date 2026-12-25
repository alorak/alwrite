import { afterEach, expect, test, vi } from "vitest";

interface Sent { path: string; body: Record<string, any>; headers: Record<string, string> }
const sent: Sent[] = [];
const answers: Response[] = [];
vi.mock("../src/platform", () => ({
  DEFAULT_URLS: { claude: "https://api.anthropic.com" },
  aiFetch: async (path: string, init: { body?: string; headers?: Record<string, string> }) => {
    sent.push({ path, body: init.body ? JSON.parse(init.body) : {}, headers: init.headers ?? {} });
    return answers.shift()!;
  },
}));
const { startChat, listModels } = await import("../src/ai/providers");

/** Cut into odd pieces, as a network does, also inside a letter. */
function stream(events: object[], named = false) {
  const bytes = new TextEncoder().encode(events.map((event) => `${named ? `event: ${(event as { type: string }).type}\n` : ""}data: ${JSON.stringify(event)}\n\n`).join("") + (named ? "" : "data: [DONE]\n\n"));
  let at = 0;
  return new Response(new ReadableStream({ pull(controller) { if (at >= bytes.length) controller.close(); else controller.enqueue(bytes.slice(at, at += 7)); } }), { headers: { "content-type": "text/event-stream" } });
}
const suggestion = { summary: "Kısa", edits: [{ action: "delete", block: "P1" }] };
const signal = new AbortController().signal;
const settings = (provider: "claude" | "openai" | "gemini", baseUrl = "") => ({ provider, model: "m", baseUrl, hasKey: true });
const user = (text: string) => ({ results: [], texts: [text] });
const result = (call: string) => ({ results: [{ call, text: "accepted", failed: false }], texts: ["teşekkürler"] });
afterEach(() => { sent.length = 0; answers.length = 0; });

const claudeAnswer = (stop: string, withTool = true) => stream([
  { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
  { type: "content_block_stop", index: 0 },
  { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Önerim " } },
  { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "şu:" } },
  { type: "content_block_stop", index: 1 },
  ...(withTool ? [
    { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "call", name: "propose_edits", input: {} } },
    { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: JSON.stringify(suggestion) } },
    { type: "content_block_stop", index: 2 },
  ] : []),
  { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } },
  { type: "message_stop" },
], true);

test("Claude: suggests, then hears what became of it", async () => {
  answers.push(claudeAnswer("tool_use"), claudeAnswer("end_turn", false));
  const chat = startChat(settings("claude"))!;
  let text = "";
  const answer = await chat.send(user("Kısalt"), (added) => { text += added; }, signal);
  expect(answer).toEqual({ text: "Önerim şu:", calls: [{ id: "call", input: suggestion }], stop: "done" });
  expect(text).toBe("Önerim şu:");
  await chat.send(result("call"), () => undefined, signal);
  const [first, second] = sent as [Sent, Sent];
  expect(first.path).toBe("/v1/messages");
  expect(first.headers).not.toHaveProperty("x-api-key");
  expect(first.headers["anthropic-beta"]).toContain("server-side-fallback");
  expect(first.body).not.toHaveProperty("temperature");
  expect(first.body).not.toHaveProperty("tool_choice");
  // What was sent stays word for word the same, and the answer goes back with its thoughts.
  expect(second.body.messages[0]).toEqual(first.body.messages[0]);
  expect(second.body.messages[1].content.map((block: { type: string }) => block.type)).toEqual(["thinking", "text", "tool_use"]);
  expect(second.body.messages[1].content[0].signature).toBe("sig");
  expect(second.body.messages[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "call" });
  expect(second.body.system).toEqual(first.body.system);
});

test("Claude: a declined or cut answer changes nothing", async () => {
  for (const [reason, stop] of [["refusal", "refused"], ["max_tokens", "cut"], ["schema_enforcement_failed", "invalid"]]) {
    answers.push(claudeAnswer(reason!), claudeAnswer("end_turn", false));
    const chat = startChat(settings("claude"))!;
    expect(await chat.send(user("a"), () => undefined, signal)).toMatchObject({ calls: [], stop });
    await chat.send(user("b"), () => undefined, signal);
    expect(sent.at(-1)!.body.messages).toHaveLength(1);
  }
});

test("Claude: another server gets no features it may not know", async () => {
  answers.push(claudeAnswer("end_turn", false));
  await startChat(settings("claude", "https://proxy.example"))!.send(user("a"), () => undefined, signal);
  expect(sent[0]!.body).not.toHaveProperty("fallbacks");
  expect(sent[0]!.body.tools[0]).not.toHaveProperty("eager_input_streaming");
});

test("OpenAI: puts together a call that comes in pieces", async () => {
  const json = JSON.stringify(suggestion);
  answers.push(stream([
    { choices: [{ delta: { role: "assistant", content: "Tamam ğ" } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "propose_edits", arguments: json.slice(0, 9) } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: json.slice(9) } }] } }] },
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] }, { choices: [], usage: {} },
  ]), stream([{ choices: [{ delta: { content: "Rica ederim" }, finish_reason: "stop" }] }]));
  const chat = startChat(settings("openai"))!;
  expect(await chat.send(user("Kısalt"), () => undefined, signal)).toEqual({ text: "Tamam ğ", calls: [{ id: "c1", input: json }], stop: "done" });
  await chat.send(result("c1"), () => undefined, signal);
  expect(sent[1]!.body.messages.map((message: { role: string }) => message.role)).toEqual(["system", "user", "assistant", "tool", "user"]);
});

test("Gemini: keeps signatures and answers calls without an id", async () => {
  answers.push(stream([
    { candidates: [{ content: { parts: [{ text: "düşünce", thought: true }, { text: "Olur" }] } }] },
    { candidates: [{ content: { parts: [{ functionCall: { name: "propose_edits", args: suggestion }, thoughtSignature: "s" }] }, finishReason: "STOP" }] },
  ]), stream([{ candidates: [{ content: { parts: [{ text: "Tamam" }] }, finishReason: "STOP" }] }]));
  const chat = startChat(settings("gemini"))!;
  const answer = await chat.send(user("Kısalt"), () => undefined, signal);
  expect(answer).toMatchObject({ text: "Olur", calls: [{ input: suggestion }] });
  await chat.send(result(answer.calls[0]!.id), () => undefined, signal);
  expect(sent[1]!.body.contents[1].parts[2].thoughtSignature).toBe("s");
  expect(sent[1]!.body.contents[2].parts[0].functionResponse).toEqual({ name: "propose_edits", response: { result: "accepted" } });
});

test("errors carry the words of the service", async () => {
  answers.push(new Response('{"error":{"message":"model not found"}}', { status: 404 }));
  await expect(startChat(settings("openai"))!.send(user("a"), () => undefined, signal)).rejects.toThrow("model not found (404)");
  answers.push(new Response('{"data":[{"id":"b"},{"id":"a"}]}'));
  expect(await listModels("openai")).toEqual(["a", "b"]);
  expect(startChat({ ...settings("openai"), model: "" })).toBeNull();
});
