import os from 'node:os';
import type { FileMetadataInput } from './schemas.js';

const SECRET_PATTERNS: RegExp[] = [
  /^\.env($|\.)/i,
  /key/i,
  /secret/i,
  /\.pem$/i,
  /\.pfx$/i,
  /\.p12$/i,
  /\.kdbx$/i,
  /\.jks$/i,
  /\.keystore$/i,
  /wallet/i,
  /google-services\.json$/i,
];

/**
 * Checks whether a filename matches any secret pattern that must never have content peeked
 * or sensitive metadata leaked.
 */
export function isSecretFileName(fileName: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(fileName));
}

/**
 * Redacts the local Windows username from a path before sending metadata to an LLM.
 */
export function redactUserPath(
  rawPath: string,
  username: string = os.userInfo().username
): string {
  if (!username) return rawPath;
  const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return rawPath.replace(new RegExp(`\\\\Users\\\\${escaped}(?=\\\\|$)`, 'gi'), '~');
}

export function redactFileMetadata(
  item: FileMetadataInput,
  username: string = os.userInfo().username
): FileMetadataInput {
  return {
    ...item,
    parent: redactUserPath(item.parent, username),
  };
}
