import { HttpError } from '../authMiddleware.ts';

/** Imagens da marca (spec 005): o tipo vem dos bytes, nunca do que o navegador declara. SVG é recusado (pode ter script). */
export type ImageKind = 'logo' | 'favicon';
export type ImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/x-icon';

export const IMAGE_MAX_BYTES: Record<ImageKind, number> = { logo: 512 * 1024, favicon: 256 * 1024 };
export const IMAGE_EXT: Record<ImageType, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/x-icon': 'ico' };

const startsWith = (bytes: Buffer, signature: number[]) => bytes.length >= signature.length && signature.every((v, i) => bytes[i] === v);

export function detectImageType(bytes: Buffer): ImageType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00])) return 'image/x-icon';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export function validateBrandImage(kind: ImageKind, bytes: Buffer): ImageType {
  const limit = IMAGE_MAX_BYTES[kind];
  if (bytes.length > limit) throw new HttpError(413, `O arquivo passa do limite de ${limit / 1024} KB.`);
  const type = detectImageType(bytes);
  if (!type) throw new HttpError(415, 'Envie uma imagem PNG, JPEG, WebP ou ICO.');
  return type;
}
