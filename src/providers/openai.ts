// Provedor no formato da API de chat da OpenAI, usando fetch (sem SDK).
// Serve também para Groq, DeepSeek e outros "compatíveis com OpenAI": basta trocar a baseUrl.

import type { ChatMessage, LlmProvider, LlmRequest, LlmResponse } from '../engine/types';

// Nosso formato → formato da API.
function toApiMessage(m: ChatMessage) {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return {
      role: 'assistant',
      content: m.content,
      tool_calls: m.toolCalls.map((t) => ({
        id: t.id,
        type: 'function',
        function: { name: t.name, arguments: t.arguments },
      })),
    };
  }
  return { role: m.role, content: m.content };
}

export class OpenAICompatibleProvider implements LlmProvider {
  constructor(
    public name: string,
    private opts: { apiKey: string; model: string; baseUrl?: string },
  ) {}

  async chat(req: LlmRequest): Promise<LlmResponse> {
    const body: Record<string, unknown> = {
      model: this.opts.model,
      messages: [{ role: 'system', content: req.system }, ...req.messages.map(toApiMessage)],
    };
    if (req.tools.length) {
      // Cada ferramenta é descrita em JSON Schema. O modelo decide se quer chamar.
      body.tools = req.tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
    }

    const res = await fetch(`${this.opts.baseUrl ?? 'https://api.openai.com/v1'}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.opts.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000), // sem timeout, um provedor lento trava o fallback
    });
    if (!res.ok) throw new Error(`${this.name} respondeu ${res.status}: ${(await res.text()).slice(0, 200)}`);

    const json: any = await res.json();
    const msg = json.choices[0].message;
    return {
      content: msg.content ?? null,
      toolCalls: (msg.tool_calls ?? []).map((t: any) => ({
        id: t.id,
        name: t.function.name,
        arguments: t.function.arguments,
      })),
    };
  }
}
