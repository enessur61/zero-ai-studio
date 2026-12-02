import assert from 'node:assert/strict';
import { analyzeCloudflareImage, generateCloudflareImage, generateCloudflareText, isCloudflareWorkersAiConfigured, transcribeCloudflareAudio } from '../server/cloudflareWorkersAi.ts';

const originalNodeEnv = process.env.NODE_ENV;
process.env.NODE_ENV = 'test';

const originalAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
const originalToken = process.env.CLOUDFLARE_API_TOKEN;
const originalAiEnabled = process.env.ZERO_CLOUDFLARE_AI_ENABLED;
const originalFreePlanConfirmed = process.env.ZERO_CLOUDFLARE_WORKERS_FREE_PLAN_CONFIRMED;

try {
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.ZERO_CLOUDFLARE_AI_ENABLED;
  delete process.env.ZERO_CLOUDFLARE_WORKERS_FREE_PLAN_CONFIRMED;
  assert.equal(isCloudflareWorkersAiConfigured(), false);
  await assert.rejects(() => generateCloudflareText({ prompt: 'test' }), /gesperrt/);

  process.env.CLOUDFLARE_ACCOUNT_ID = 'account-test';
  process.env.CLOUDFLARE_API_TOKEN = 'secret-test-token';
  assert.equal(isCloudflareWorkersAiConfigured(), false);
  let blockedProviderCalls = 0;
  const blockedFetch = async () => { blockedProviderCalls += 1; return new Response('{}', { status: 200 }); };
  await assert.rejects(() => generateCloudflareText({ prompt: 'blocked', fetchImpl: blockedFetch }), /gesperrt/);
  await assert.rejects(() => generateCloudflareImage({ prompt: 'blocked', fetchImpl: blockedFetch }), /gesperrt/);
  await assert.rejects(() => transcribeCloudflareAudio({ audioBase64: 'UklGRg==', fetchImpl: blockedFetch }), /gesperrt/);
  await assert.rejects(() => analyzeCloudflareImage({ imageDataUrl: 'data:image/png;base64,AAAA', question: 'blocked', fetchImpl: blockedFetch }), /gesperrt/);
  assert.equal(blockedProviderCalls, 0, 'Cloudflare calls must be blocked before network access');
  process.env.ZERO_CLOUDFLARE_AI_ENABLED = 'true';
  assert.equal(isCloudflareWorkersAiConfigured(), false);
  process.env.ZERO_CLOUDFLARE_WORKERS_FREE_PLAN_CONFIRMED = 'true';
  assert.equal(isCloudflareWorkersAiConfigured(), true);

  let requestUrl = '';
  let requestInit: RequestInit | undefined;
  const result = await generateCloudflareText({
    prompt: 'Antworte BEREIT',
    systemPrompt: 'Du bist ZERO.',
    maxTokens: 128,
    enableThinking: false,
    fetchImpl: async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({
        success: true,
        result: { choices: [{ message: { content: 'BEREIT' } }] },
        errors: [],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });

  assert.equal(result.text, 'BEREIT');
  assert.equal(result.modelId, '@cf/zai-org/glm-4.7-flash');
  assert.match(requestUrl, /accounts\/account-test\/ai\/run\/@cf\/zai-org\/glm-4\.7-flash$/);
  assert.equal((requestInit?.headers as Record<string, string>).Authorization, 'Bearer secret-test-token');
  const requestBody = JSON.parse(String(requestInit?.body));
  assert.equal(requestBody.max_completion_tokens, 128);
  assert.deepEqual(requestBody.chat_template_kwargs, { enable_thinking: false });
  assert.deepEqual(requestBody.messages, [
    { role: 'system', content: 'Du bist ZERO.' },
    { role: 'user', content: 'Antworte BEREIT' },
  ]);

  let imageUrl = '';
  let imageBody = '';
  const image = await generateCloudflareImage({
    prompt: 'Berliner Straße bei Nacht, film still',
    steps: 4,
    fetchImpl: async (input, init) => {
      imageUrl = String(input);
      imageBody = String(init?.body);
      return new Response(JSON.stringify({
        success: true,
        result: { image: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCABAAGADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxqiiiu45AooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/2Q==' },
        errors: [],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  assert.match(imageUrl, /@cf\/black-forest-labs\/flux-1-schnell$/);
  assert.deepEqual(JSON.parse(imageBody), {
    prompt: 'Berliner Straße bei Nacht, film still',
    steps: 4,
  });
  assert.equal(image.modelId, '@cf/black-forest-labs/flux-1-schnell');
  assert.ok(image.imageDataUrl.startsWith('data:image/jpeg;base64,'));
  assert.equal(image.width, 96);
  assert.equal(image.height, 64);
  await assert.rejects(() => generateCloudflareImage({
    prompt: 'invalid image',
    fetchImpl: async () => new Response(JSON.stringify({ success: true, result: { image: 'A'.repeat(256) } })),
  }), /JPEG-Bild/);

  let visionUrl = '';
  let visionBody = '';
  const vision = await analyzeCloudflareImage({
    imageDataUrl: 'data:image/png;base64,AAAA',
    question: 'Was ist auf diesem Bild?',
    fetchImpl: async (input, init) => {
      visionUrl = String(input);
      visionBody = String(init?.body);
      return new Response(JSON.stringify({
        success: true,
        result: { answer: 'Ein Testbild.' },
        errors: [],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  assert.ok(visionUrl.endsWith('/@cf/moondream/moondream3.1-9B-A2B'));
  assert.deepEqual(JSON.parse(visionBody), {
    task: 'query',
    image: 'data:image/png;base64,AAAA',
    question: 'Was ist auf diesem Bild?',
    reasoning: false,
    max_tokens: 512,
    stream: false,
  });
  assert.equal(vision.modelId, '@cf/moondream/moondream3.1-9B-A2B');
  assert.equal(vision.answer, 'Ein Testbild.');

  let visionRateLimitAttempts = 0;
  await assert.rejects(
    () => analyzeCloudflareImage({
      imageDataUrl: 'data:image/png;base64,AAAA',
      question: 'Test',
      fetchImpl: async () => {
        visionRateLimitAttempts += 1;
        return new Response(JSON.stringify({ success: false, errors: [{ message: 'rate limit' }] }), { status: 429 });
      },
    }),
    /kein kostenpflichtiger Fallback/i,
  );
  assert.equal(visionRateLimitAttempts, 1);

  let transcriptionUrl = '';
  let transcriptionBody = '';
  const transcription = await transcribeCloudflareAudio({
    audioBase64: 'UklGRg==',
    language: 'de',
    task: 'transcribe',
    fetchImpl: async (input, init) => {
      transcriptionUrl = String(input);
      transcriptionBody = String(init?.body);
      return new Response(JSON.stringify({
        success: true,
        result: {
          text: 'Hallo ZERO.',
          vtt: 'WEBVTT\\n',
          segments: [{ start: 0, end: 1.25, text: 'Hallo ZERO.' }],
        },
        errors: [],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  assert.ok(transcriptionUrl.endsWith('/@cf/openai/whisper-large-v3-turbo'));
  assert.deepEqual(JSON.parse(transcriptionBody), {
    audio: 'UklGRg==',
    task: 'transcribe',
    language: 'de',
  });
  assert.equal(transcription.modelId, '@cf/openai/whisper-large-v3-turbo');
  assert.equal(transcription.text, 'Hallo ZERO.');
  assert.equal(transcription.segments[0]?.start, 0);
  assert.equal(transcription.segments[0]?.end, 1.25);

  let transcriptionTransientAttempts = 0;
  await assert.rejects(
    () => transcribeCloudflareAudio({
      audioBase64: 'UklGRg==',
      fetchImpl: async () => {
        transcriptionTransientAttempts += 1;
        return new Response(JSON.stringify({ success: false, errors: [{ message: 'Internal server error' }] }), { status: 500 });
      },
    }),
    /Cloudflare Whisper Fehler \(500\)/,
  );
  assert.equal(transcriptionTransientAttempts, 1, 'ambiguous provider responses must not be retried automatically');

  let transcriptionRateLimitAttempts = 0;
  await assert.rejects(
    () => transcribeCloudflareAudio({
      audioBase64: 'UklGRg==',
      fetchImpl: async () => {
        transcriptionRateLimitAttempts += 1;
        return new Response(JSON.stringify({ success: false, errors: [{ message: 'limit exceeded' }] }), { status: 429 });
      },
    }),
    /kein kostenpflichtiger Fallback/i,
  );
  assert.equal(transcriptionRateLimitAttempts, 1);

  let imageTransientAttempts = 0;
  await assert.rejects(
    () => generateCloudflareImage({
      prompt: 'retry test',
      fetchImpl: async () => {
        imageTransientAttempts += 1;
        return new Response(JSON.stringify({ success: false, errors: [{ message: 'Internal server error' }] }), { status: 500 });
      },
    }),
    /Cloudflare FLUX Fehler \(500\)/,
  );
  assert.equal(imageTransientAttempts, 1, 'ambiguous image operations must not be retried automatically');

  let imageRateLimitAttempts = 0;
  await assert.rejects(
    () => generateCloudflareImage({
      prompt: 'rate limit test',
      fetchImpl: async () => {
        imageRateLimitAttempts += 1;
        return new Response(JSON.stringify({ success: false, errors: [{ message: 'limit exceeded' }] }), { status: 429 });
      },
    }),
    /kein kostenpflichtiger Fallback/i,
  );
  assert.equal(imageRateLimitAttempts, 1);

  let transientAttempts = 0;
  await assert.rejects(
    () => generateCloudflareText({
      prompt: 'zweite Nachricht',
      fetchImpl: async () => {
        transientAttempts += 1;
        return new Response(JSON.stringify({ success: false, errors: [{ message: 'Internal server error (test-request-id)' }] }), { status: 500 });
      },
    }),
    /Cloudflare Workers AI Fehler \(500\)/,
  );
  assert.equal(transientAttempts, 1, 'ambiguous text operations must not be retried automatically');

  let rateLimitAttempts = 0;
  await assert.rejects(
    () => generateCloudflareText({
      prompt: 'test',
      fetchImpl: async () => {
        rateLimitAttempts += 1;
        return new Response(JSON.stringify({
          success: false,
          errors: [{ message: 'limit exceeded' }],
        }), { status: 429 });
      },
    }),
    /keinen kostenpflichtigen Fallback/,
  );
  assert.equal(rateLimitAttempts, 1, '429 rate limits must not be retried');

  process.env.NODE_ENV = 'development';
  let developmentFetchCalls = 0;
  await assert.rejects(
    () => generateCloudflareText({
      prompt: 'development must remain guarded',
      fetchImpl: async () => {
        developmentFetchCalls += 1;
        return new Response(JSON.stringify({ success: true, result: { response: 'must-not-run' } }), { status: 200 });
      },
    }),
    /Cloudflare Workers AI ist momentan nicht erreichbar/,
  );
  assert.equal(developmentFetchCalls, 0, 'custom fetch injection must not bypass the resource guard outside test mode');
  process.env.NODE_ENV = 'test';

  console.log('Cloudflare Workers AI adapter tests passed.');
} finally {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  if (originalAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
  else process.env.CLOUDFLARE_ACCOUNT_ID = originalAccount;
  if (originalToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
  else process.env.CLOUDFLARE_API_TOKEN = originalToken;
  if (originalAiEnabled === undefined) delete process.env.ZERO_CLOUDFLARE_AI_ENABLED;
  else process.env.ZERO_CLOUDFLARE_AI_ENABLED = originalAiEnabled;
  if (originalFreePlanConfirmed === undefined) delete process.env.ZERO_CLOUDFLARE_WORKERS_FREE_PLAN_CONFIRMED;
  else process.env.ZERO_CLOUDFLARE_WORKERS_FREE_PLAN_CONFIRMED = originalFreePlanConfirmed;
}
