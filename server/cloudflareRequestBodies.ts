/** Canonical bodies shared by the existing HTTP adapters and read-only journal
 * reconciliation. Preserve key order: operation keys bind exact wire bytes. */
export const cloudflareTextBody = (params: { systemPrompt?: string; prompt: string; maxTokens?: number; enableThinking?: boolean }) => JSON.stringify({
  messages: [
    ...(params.systemPrompt ? [{ role: 'system', content: params.systemPrompt.slice(0, 8_000) }] : []),
    { role: 'user', content: params.prompt },
  ],
  max_completion_tokens: Math.min(Math.max(params.maxTokens ?? 700, 1), 2048),
  temperature: 0.3,
  ...(params.enableThinking === undefined ? {} : { chat_template_kwargs: { enable_thinking: params.enableThinking } }),
});
export const cloudflareImageBody = (prompt: string, steps: number) => JSON.stringify({ prompt, steps });
export const cloudflareVisionBody = (image: string, question: string) => JSON.stringify({
  task: 'query', image, question, reasoning: false, max_tokens: 512, stream: false,
});
