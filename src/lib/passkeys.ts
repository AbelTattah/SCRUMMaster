/**
 * Passkeys as encryption keys (WebAuthn PRF extension).
 *
 * A passkey here does not sign anyone in — Supabase does that. It produces a
 * secret that only the passkey can produce (Face ID, fingerprint, Windows
 * Hello, a phone or security key), and that secret locks the key package.
 * The server stores the locked copy, the credential id and the salt; it never
 * sees the secret, so it can never open the package.
 */
import { b64ToBytes, bytesToB64, type KeyPackage } from "@/lib/crypto";
import { lockWithSecret, unlockWithSecret } from "@/lib/keyPackage";

export interface PasskeyWrap {
  credential_id: string | null;
  prf_salt: string | null;
  wrapped: string;
}

type PrfResults = { enabled?: boolean; results?: { first?: BufferSource } };

function random(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

function toB64Url(bytes: Uint8Array<ArrayBuffer>): string {
  return bytesToB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");

  return b64ToBytes(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
}

function prfOutput(credential: PublicKeyCredential): Uint8Array<ArrayBuffer> | null {
  const prf = (credential.getClientExtensionResults() as { prf?: PrfResults }).prf;
  const first = prf?.results?.first;

  if (!first) {
    return null;
  }

  return first instanceof ArrayBuffer
    ? new Uint8Array(first)
    : new Uint8Array(first.buffer.slice(first.byteOffset, first.byteOffset + first.byteLength) as ArrayBuffer);
}

/** A short "Chrome on Windows" style label for passkeys and device requests. */
export function deviceLabel(): string {
  if (typeof navigator === "undefined") {
    return "This device";
  }

  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Electron\//.test(ua)
      ? "Scrum Master app"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
  const system = /iPhone|iPad/.test(ua)
    ? "iPhone"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X/.test(ua)
        ? "Mac"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";

  return system ? `${browser} on ${system}` : browser;
}

/**
 * Whether this browser can try passkeys at all. PRF support itself is only
 * certain once a passkey answers, so callers still handle a passkey that
 * cannot unlock.
 */
export async function passkeysAvailable(): Promise<boolean> {
  if (typeof window === "undefined" || !window.isSecureContext || !("PublicKeyCredential" in window)) {
    return false;
  }

  const getCapabilities = (
    PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }
  ).getClientCapabilities;

  if (getCapabilities) {
    try {
      const capabilities = await getCapabilities();

      if (capabilities["extension:prf"] === false) {
        return false;
      }
    } catch {
      // fall through
    }
  }

  return true;
}

export class PasskeyError extends Error {}

/** Ask the passkey for its secret (one biometric prompt). */
async function evaluate(
  credentialIds: string[],
  salts: Record<string, string>,
): Promise<{ id: string; secret: Uint8Array<ArrayBuffer> }> {
  const evalByCredential: Record<string, { first: Uint8Array<ArrayBuffer> }> = {};

  for (const id of credentialIds) {
    evalByCredential[id] = { first: b64ToBytes(salts[id]) };
  }

  const options = {
    challenge: random(32),
    rpId: window.location.hostname,
    userVerification: "required",
    allowCredentials: credentialIds.map((id) => ({ type: "public-key", id: fromB64Url(id) })),
    extensions: { prf: { evalByCredential } },
  } as unknown as PublicKeyCredentialRequestOptions;

  let assertion: PublicKeyCredential | null;

  try {
    assertion = (await navigator.credentials.get({ publicKey: options })) as PublicKeyCredential | null;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      throw new PasskeyError("The passkey prompt was closed. Try again when you're ready.");
    }
    throw new PasskeyError("This device could not use your passkey.");
  }

  if (!assertion) {
    throw new PasskeyError("No passkey was chosen.");
  }

  const secret = prfOutput(assertion);

  if (!secret) {
    throw new PasskeyError(
      "This passkey can't unlock encryption on this device. Approve this device from another one instead.",
    );
  }

  return { id: toB64Url(new Uint8Array(assertion.rawId)), secret };
}

/**
 * Create a passkey and lock the package with it. Some passkey providers only
 * hand out the secret on use, so creation can take a second prompt.
 */
export async function createPasskeyWrap(
  pkg: KeyPackage,
  user: { id: string; email: string; name: string },
  existingCredentialIds: string[],
): Promise<{ credentialId: string; prfSalt: string; wrapped: string; label: string }> {
  const salt = random(32);
  const options = {
    rp: { name: "Scrum Master", id: window.location.hostname },
    user: {
      id: new TextEncoder().encode(user.id),
      name: user.email || user.name,
      displayName: user.name || user.email,
    },
    challenge: random(32),
    pubKeyCredParams: [
      { type: "public-key", alg: -7 },
      { type: "public-key", alg: -257 },
    ],
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    excludeCredentials: existingCredentialIds.map((id) => ({ type: "public-key", id: fromB64Url(id) })),
    extensions: { prf: { eval: { first: salt } } },
  } as unknown as PublicKeyCredentialCreationOptions;

  let credential: PublicKeyCredential | null;

  try {
    credential = (await navigator.credentials.create({ publicKey: options })) as PublicKeyCredential | null;
  } catch (error) {
    if (error instanceof DOMException && error.name === "InvalidStateError") {
      throw new PasskeyError("This device already has a passkey for your tasks.");
    }
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      throw new PasskeyError("The passkey prompt was closed. Try again when you're ready.");
    }
    throw new PasskeyError("This device could not create a passkey.");
  }

  if (!credential) {
    throw new PasskeyError("No passkey was created.");
  }

  const credentialId = toB64Url(new Uint8Array(credential.rawId));
  const prf = (credential.getClientExtensionResults() as { prf?: PrfResults }).prf;
  const saltB64 = bytesToB64(salt);
  let secret = prfOutput(credential);

  if (!secret) {
    if (prf?.enabled === false) {
      throw new PasskeyError(
        "This passkey provider can't unlock encryption. Try another one, or save a recovery key.",
      );
    }

    secret = (await evaluate([credentialId], { [credentialId]: saltB64 })).secret;
  }

  const attachment = (credential as PublicKeyCredential & { authenticatorAttachment?: string | null })
    .authenticatorAttachment;

  return {
    credentialId,
    prfSalt: saltB64,
    wrapped: await lockWithSecret(secret, "passkey", pkg),
    label: attachment === "cross-platform" ? "Security key or phone" : `Passkey · ${deviceLabel()}`,
  };
}

/** Unlock the package with any of the account's passkeys. */
export async function openWithPasskey(wraps: PasskeyWrap[]): Promise<KeyPackage> {
  const usable = wraps.filter((wrap) => wrap.credential_id && wrap.prf_salt);

  if (usable.length === 0) {
    throw new PasskeyError("No passkey is set up for your tasks yet.");
  }

  const salts: Record<string, string> = {};

  for (const wrap of usable) {
    salts[wrap.credential_id!] = wrap.prf_salt!;
  }

  const { id, secret } = await evaluate(Object.keys(salts), salts);
  const wrap = usable.find((candidate) => candidate.credential_id === id);

  if (!wrap) {
    throw new PasskeyError("That passkey isn't set up for your tasks.");
  }

  try {
    return await unlockWithSecret(secret, "passkey", wrap.wrapped);
  } catch {
    throw new PasskeyError("That passkey could not open your tasks.");
  }
}
