import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectFluxJpeg } from '../server/fluxImage.ts';

// Real JPEGs encoded by Pillow, not provider outputs.
const baseline = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCABAAGADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDxqiiiu45AooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/2Q==';
const progressive = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wgARCABgAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAVAQEBAAAAAAAAAAAAAAAAAAAAA//aAAwDAQACEAMQAAABjBeIAAAAAAAAAAAAAAAAAAAAAAH/xAAUEAEAAAAAAAAAAAAAAAAAAABg/9oACAEBAAEFAkH/xAAUEQEAAAAAAAAAAAAAAAAAAABA/9oACAEDAQE/AUf/xAAUEQEAAAAAAAAAAAAAAAAAAABA/9oACAECAQE/AUf/xAAUEAEAAAAAAAAAAAAAAAAAAABg/9oACAEBAAY/AkH/xAAUEAEAAAAAAAAAAAAAAAAAAABg/9oACAEBAAE/IUH/2gAMAwEAAgADAAAAEPffffffffffffffffffffffff/EABQRAQAAAAAAAAAAAAAAAAAAAED/2gAIAQMBAT8QR//EABQRAQAAAAAAAAAAAAAAAAAAAED/2gAIAQIBAT8QR//EABQQAQAAAAAAAAAAAAAAAAAAAGD/2gAIAQEAAT8QQf/Z';
test('real baseline JPEG returns its actual non-square dimensions', () => {
  assert.deepEqual(inspectFluxJpeg(baseline), { imageDataUrl: `data:image/jpeg;base64,${baseline}`, width: 96, height: 64 });
});
test('real progressive JPEG returns its actual portrait dimensions', () => {
  assert.deepEqual(inspectFluxJpeg(progressive), { imageDataUrl: `data:image/jpeg;base64,${progressive}`, width: 64, height: 96 });
});
test('reject nonimage and malformed base64 provider payloads', () => {
  for (const value of [null, undefined, {}, '', 'A'.repeat(256), '!!!', baseline + '!', 'data:image/jpeg;base64,' + baseline]) assert.throws(() => inspectFluxJpeg(value), /JPEG/);
});
test('reject truncated JPEG and a JPEG header without image scan', () => {
  const bytes = Buffer.from(baseline, 'base64');
  assert.throws(() => inspectFluxJpeg(bytes.subarray(0, -2).toString('base64')), /JPEG/);
  const scan = bytes.indexOf(Buffer.from([0xff, 0xda]));
  assert.throws(() => inspectFluxJpeg(Buffer.concat([bytes.subarray(0, scan), Buffer.from([0xff, 0xd9])]).toString('base64')), /JPEG/);
});
test('reject malformed frame size and marker segment length', () => {
  const bytes = Buffer.from(baseline, 'base64');
  const frame = bytes.indexOf(Buffer.from([0xff, 0xc0]));
  const badSize = Buffer.from(bytes); badSize.writeUInt16BE(0, frame + 7);
  assert.throws(() => inspectFluxJpeg(badSize.toString('base64')), /JPEG/);
  const badLength = Buffer.from(bytes); badLength.writeUInt16BE(65535, frame + 2);
  assert.throws(() => inspectFluxJpeg(badLength.toString('base64')), /JPEG/);
});
