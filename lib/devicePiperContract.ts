import { PIPER_DEVICE_MAX_CHARS } from '../src/zero/core/mediaContracts.ts';
export const DEVICE_PIPER_MODEL = 'Piper ONNX · de_DE-thorsten_cc0-medium (lokal)';
export const DEVICE_PIPER_MODEL_URL = 'https://huggingface.co/Thorsten-Voice/Piper-Thorsten-CC0/resolve/9beb8542b91ec176ad58adbf9f6085f96b6caa17/onnx/de_DE-thorsten_cc0-medium.onnx';
export const DEVICE_PIPER_MODEL_BYTES = 63_516_051;
export const DEVICE_PIPER_MODEL_SHA256 = '3fb6d89734bba7b995e398955722a1aae8ccd237bf64ed67f5256f79300fb62f';
export const DEVICE_PIPER_MAX_TEXT = PIPER_DEVICE_MAX_CHARS;

export type DevicePiperRequest = { text: string; speed?: number };
export type DevicePiperResponse = { wav: ArrayBuffer } | { error: string; preparationFailed?: true } | { downloadProgress: number; downloadLabel: string };

/** Local runtime failed before inference was attempted. */
export class DevicePiperPreparationError extends Error {}
