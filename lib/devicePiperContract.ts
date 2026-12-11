import { PIPER_DEVICE_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
export const DEVICE_PIPER_MODEL = 'Piper ONNX · de_DE-thorsten_cc0-medium (lokal)';
export const DEVICE_PIPER_MODEL_URL = 'https://huggingface.co/Thorsten-Voice/Piper-Thorsten-CC0/resolve/9beb8542b91ec176ad58adbf9f6085f96b6caa17/onnx/de_DE-thorsten_cc0-medium.onnx';
export const DEVICE_PIPER_MODEL_BYTES = 63_516_051;
export const DEVICE_PIPER_MODEL_SHA256 = '3fb6d89734bba7b995e398955722a1aae8ccd237bf64ed67f5256f79300fb62f';
export const DEVICE_PIPER_MAX_TEXT = PIPER_DEVICE_MAX_CHARS;

export const DEVICE_PIPER_CACHE_NAME = 'zero-device-piper-cc0-v1';
export const phonemizerBase = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
export const phonemizerFiles = {
  js: [120_714, 'fef0c2fc442d24fdef5c7c7cc37d5da2314407640fe11ab1bfe347c723dff19b'],
  wasm: [635_212, 'b777cd107a91d2bcc6a1ea46f2c26a662a7407394fe84589198aeaa83dd7a9d6'],
  data: [18_077_249, '29f1025eb23a5b5c192cd14a6efbce4509402ff265405072ee6f7d1a09b78f8c'],
} as const;

export const DEVICE_PIPER_ARTIFACTS = [
  { url: DEVICE_PIPER_MODEL_URL, size: DEVICE_PIPER_MODEL_BYTES, sha256: DEVICE_PIPER_MODEL_SHA256 },
  ...Object.entries(phonemizerFiles).map(([extension, [size, sha256]]) => ({ url: phonemizerBase + '.' + extension, size, sha256 })),
] as const;

export type DevicePiperRequest = { text: string; speed?: number; cacheOnly?: boolean };
export type DevicePiperResponse = { wav: ArrayBuffer } | { error: string; preparationFailed?: true } | { downloadProgress: number; downloadLabel: string };

/** Local runtime failed before inference was attempted. */
export class DevicePiperPreparationError extends Error {}
