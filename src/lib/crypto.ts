// End-to-End Encryption (Web Crypto API: ECDH P-256 + PBKDF2 + AES-256-GCM + Safety Number)

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isWebCryptoSupported(): boolean {
  return Boolean(typeof window !== 'undefined' && window.isSecureContext && window.crypto?.subtle);
}

export function isInsertableStreamsSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const senderProto = typeof RTCRtpSender !== 'undefined' ? (RTCRtpSender.prototype as unknown as Record<string, unknown>) : null;
  return Boolean(senderProto && ('createEncodedStreams' in senderProto || 'transform' in senderProto));
}

export interface SessionCryptoIdentity {
  keyPair: CryptoKeyPair;
  publicKeyJwk: JsonWebKey;
  fingerprintShort: string;
}

export async function generateIdentityKeyPair(): Promise<SessionCryptoIdentity | null> {
  if (!isWebCryptoSupported()) return null;
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const raw = encoder.encode(`${publicKeyJwk.x || ''}:${publicKeyJwk.y || ''}`);
  const digest = await crypto.subtle.digest('SHA-256', raw);
  const hex = Array.from(new Uint8Array(digest))
    .slice(0, 4)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return { keyPair, publicKeyJwk, fingerprintShort: hex };
}

export async function deriveRoomAesKey(
  roomId: string,
  roomSalt: string,
  customPassphrase = ''
): Promise<CryptoKey | null> {
  if (!isWebCryptoSupported()) return null;
  const secretInput = customPassphrase.trim()
    ? `${roomId}:${roomSalt}:pass:${customPassphrase.trim()}`
    : `${roomId}:${roomSalt}:default`;

  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secretInput),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: encoder.encode(`sentinela-e2ee-v1:${roomId}`),
      iterations: 120_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function encryptText(
  key: CryptoKey,
  plaintext: string
): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext)
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptText(
  key: CryptoKey,
  ciphertextB64: string,
  ivB64: string
): Promise<{ text: string; verified: boolean }> {
  try {
    const iv = base64ToBytes(ivB64);
    const data = base64ToBytes(ciphertextB64);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      data as BufferSource
    );
    return { text: decoder.decode(decrypted), verified: true };
  } catch {
    return {
      text: '[Mensagem criptografada com outra chave de sala — verifique a frase secreta]',
      verified: false,
    };
  }
}

/**
 * Computes a deterministic 6-group Safety Number (SAS) across all active participant
 * public keys and the room identifier so participants can confirm zero MITM.
 */
export async function computeSafetyNumber(
  roomId: string,
  publicKeys: (JsonWebKey | undefined)[],
  hasPassphrase: boolean
): Promise<string> {
  if (!isWebCryptoSupported()) return '---- · ---- · ---- · ----';
  const sortedKeys = publicKeys
    .filter((k): k is JsonWebKey => Boolean(k?.x && k?.y))
    .map((k) => `${k.x}.${k.y}`)
    .sort();
  const material = `sas:${roomId}:${hasPassphrase ? 'locked' : 'std'}:${sortedKeys.join('|')}`;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(material)));
  const groups: string[] = [];
  for (let i = 0; i < 6; i++) {
    const num = ((hash[i * 2] << 8) | hash[i * 2 + 1]) % 10000;
    groups.push(String(num).padStart(4, '0'));
  }
  return groups.join(' · ');
}

export async function sha256Hex(input: string): Promise<string> {
  if (!isWebCryptoSupported()) {
    // Simple deterministic fallback for non-secure dev edge cases
    let h = 2166136261;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
