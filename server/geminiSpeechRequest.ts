/** Keep the exact existing wire payload and operation scope shared with the
 * read-only studio journal. No provider configuration or inference here. */
export function geminiSpeechRequest(modelId: string, text: string, voice: string, style: string) {
  return {
    model: modelId,
    store: false,
    input: [{ type: 'user_input' as const, content: [{ type: 'text' as const, text,
      annotations: [{ type: 'speech_metadata' as const, style }],
    }] }],
    response_format: { type: 'audio' as const },
    generation_config: { speech_config: [{ voice }] },
  };
}
export function geminiSpeechOperationScope(request: ReturnType<typeof geminiSpeechRequest>): string {
  return `gemini.interactions.tts:${JSON.stringify(request)}`;
}
