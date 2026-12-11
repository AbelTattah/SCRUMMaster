/**
 * Key packages and the locked copies the server keeps of them.
 *
 * End to end: a package only exists unencrypted on the user's devices. What
 * leaves a device is always locked — by a passkey's PRF secret, by a recovery
 * key, or to another device's public key (device approval).
 *
 * Plain WebCrypto, so the same code runs in the browser, in tests and on the
 * server (which only ever validates shapes).
 */
import {
  b64ToBytes,
  bytesToB64,
  decryptBytes,
  decryptJson,
  encryptBytes,
  encryptJson,
  exportPrivateKey,
  exportPublicKey,
  fromUtf8,
  generateKeyPair,
  importDek,
  importPrivateKey,
  importPublicKey,
  newSalt,
  randomAesKey,
  utf8,
  type KeyPackage,
} from "@/lib/crypto";

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

function decodesTo(value: string, length: number): boolean {
  try {
    return b64ToBytes(value).length === length;
  } catch {
    return false;
  }
}

/** A well-formed { v: 1, dek, priv } package (sizes checked, not opened). */
export function isKeyPackage(value: unknown): value is KeyPackage {
  if (!value || typeof value !== "object") {
    return false;
  }

  const pkg = value as Record<string, unknown>;

  return (
    pkg.v === 1 &&
    typeof pkg.dek === "string" &&
    typeof pkg.priv === "string" &&
    pkg.priv.length <= 512 &&
    B64.test(pkg.dek) &&
    B64.test(pkg.priv) &&
    decodesTo(pkg.dek, 32)
  );
}

/** A base64 raw AES-256 key (the DEK inside a package). */
export function isRawAesKey(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && B64.test(value) && decodesTo(value, 32);
}

function b64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");

  return b64ToBytes(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
}

/** The raw base64 public key that belongs to a package's private key. */
export async function publicKeyOf(privB64: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    b64ToBytes(privB64),
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", key);

  if (!jwk.x || !jwk.y) {
    throw new Error("Not an EC private key.");
  }

  const raw = new Uint8Array(65);
  raw[0] = 0x04;
  raw.set(b64UrlToBytes(jwk.x), 1);
  raw.set(b64UrlToBytes(jwk.y), 33);

  return bytesToB64(raw);
}

/** A brand-new key package for an account that has none yet. */
export async function createKeyPackage(): Promise<{ pkg: KeyPackage; pub: string; salt: string }> {
  const [{ raw }, pair] = await Promise.all([randomAesKey(), generateKeyPair()]);

  return {
    pkg: { v: 1, dek: bytesToB64(raw), priv: await exportPrivateKey(pair) },
    pub: await exportPublicKey(pair),
    salt: newSalt(),
  };
}

/** The usable keys inside a package. */
export async function openPackage(pkg: KeyPackage): Promise<{ dek: CryptoKey; priv: CryptoKey }> {
  return { dek: await importDek(pkg.dek), priv: await importPrivateKey(pkg.priv) };
}

/* ----------------------------------------------- locking with a secret */

/** What a secret is used for — keeps passkey and recovery-key wraps apart. */
export type SecretPurpose = "passkey" | "recovery";

async function secretKey(secret: Uint8Array<ArrayBuffer>, purpose: SecretPurpose): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);

  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: utf8("scrum-master.keys"), info: utf8(`${purpose}-v1`) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Lock a package with a high-entropy secret (a passkey's PRF output, a recovery key). */
export async function lockWithSecret(
  secret: Uint8Array<ArrayBuffer>,
  purpose: SecretPurpose,
  pkg: KeyPackage,
): Promise<string> {
  return encryptJson(await secretKey(secret, purpose), pkg);
}

/** Inverse of lockWithSecret. Throws on a wrong secret. */
export async function unlockWithSecret(
  secret: Uint8Array<ArrayBuffer>,
  purpose: SecretPurpose,
  wrapped: string,
): Promise<KeyPackage> {
  const pkg = await decryptJson<unknown>(await secretKey(secret, purpose), wrapped);

  if (!isKeyPackage(pkg)) {
    throw new Error("Not a key package.");
  }

  return pkg;
}

/* --------------------------------------- locking to a device's public key */

async function sealKey(shared: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);

  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: utf8("scrum-master.device"), info: utf8("device-key-v1") },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** ECIES: lock a package to a public key. Format "v1.<ephemeral pub>.<iv‖ct>". */
export async function sealPackage(pubB64: string, pkg: KeyPackage): Promise<string> {
  const eph = await generateKeyPair();
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: await importPublicKey(pubB64) },
    eph.privateKey,
    256,
  );
  const sealed = await encryptBytes(await sealKey(new Uint8Array(shared)), utf8(JSON.stringify(pkg)));

  return `v1.${await exportPublicKey(eph)}.${sealed}`;
}

/** Open a package sealed to this device's key pair. */
export async function openSealedPackage(priv: CryptoKey, sealed: string): Promise<KeyPackage> {
  const [version, ephPub, body] = sealed.split(".");

  if (version !== "v1" || !ephPub || !body) {
    throw new Error("Unsupported sealed package.");
  }

  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: await importPublicKey(ephPub) },
    priv,
    256,
  );
  const pkg: unknown = JSON.parse(fromUtf8(await decryptBytes(await sealKey(new Uint8Array(shared)), body)));

  if (!isKeyPackage(pkg)) {
    throw new Error("Not a key package.");
  }

  return pkg;
}

/** A throwaway key pair a new device uses to receive the package. */
export async function newDeviceKeyPair(): Promise<{ priv: CryptoKey; pub: string }> {
  const pair = await generateKeyPair();

  return { priv: pair.privateKey, pub: await exportPublicKey(pair) };
}

/**
 * The six digits both devices show during approval. Approving only when they
 * match makes sure the key goes to the device in front of you.
 */
export async function approvalCode(pubB64: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", b64ToBytes(pubB64)));
  const value = ((digest[0] << 24) | (digest[1] << 16) | (digest[2] << 8) | digest[3]) >>> 0;
  const digits = String(value % 1_000_000).padStart(6, "0");

  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

/* ------------------------------------------------------------ recovery key */

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RECOVERY_BYTES = 20;

function toBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    out += CROCKFORD[(value << (5 - bits)) & 31];
  }

  return out;
}

/** A fresh recovery key: 160 random bits shown as eight groups of four. */
export function newRecoveryKey(): { display: string; secret: Uint8Array<ArrayBuffer> } {
  const secret = crypto.getRandomValues(new Uint8Array(RECOVERY_BYTES));

  return { display: toBase32(secret).match(/.{4}/g)!.join("-"), secret };
}

/** The secret behind a typed recovery key (case, dashes and look-alikes forgiven). */
export function parseRecoveryKey(input: string): Uint8Array<ArrayBuffer> | null {
  const clean = input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");

  if (clean.length !== 32 || [...clean].some((char) => !CROCKFORD.includes(char))) {
    return null;
  }

  const out = new Uint8Array(RECOVERY_BYTES);
  let bits = 0;
  let value = 0;
  let index = 0;

  for (const char of clean) {
    value = (value << 5) | CROCKFORD.indexOf(char);
    bits += 5;

    if (bits >= 8) {
      out[index] = (value >>> (bits - 8)) & 255;
      index += 1;
      bits -= 8;
    }
  }

  return out;
}
