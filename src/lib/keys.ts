/**
 * Session key lifecycle: provision, unlock, restore-from-device, and the
 * organization key handshake.
 *
 * The unlocked key package lives in memory and in IndexedDB (this device's
 * copy — wiping it on sign-out is what keeps the account private on a shared
 * machine). Password and recovery unlocks re-derive from the wrapped blobs
 * stored server-side; the server only ever sees ciphertext.
 */
import {
  createAccountMaterial,
  createOrgKey,
  deriveBackupCodeKek,
  deriveKek,
  deriveRecoveryKek,
  b64ToBytes,
  decryptJson,
  encryptJson,
  grantOrgKey,
  importDek,
  importPrivateKey,
  isValidBackupCodeFormat,
  isValidMnemonic,
  normalizeBackupCode,
  openAccountMaterial,
  openOrgGrant,
  openOrgKey,
  openWithRecovery,
  rewrapPackage,
  type AccountMaterial,
  type KeyPackage,
} from "@/lib/crypto";
import { getMeta, setMeta, deleteMeta } from "@/lib/localdb";
import {
  getCryptoMaterial,
  listKeyGrantsNeeded,
  grantOrgKeyToMember,
  provisionPassword,
  saveCryptoMaterial,
  type CryptoMaterial,
} from "@/app/actions/crypto";

export interface UnlockedSession {
  salt: string;
  pub: string;
  pkg: KeyPackage;
  dek: CryptoKey;
  priv: CryptoKey;
  /** Present for organization members (owner mints, members receive grants). */
  orgKey?: CryptoKey;
}

export interface OrgContext {
  isOwner: boolean;
  inOrg: boolean;
}

export type UnlockResult = { error: string | null; waiting?: boolean };

let session: UnlockedSession | null = null;

/** Asks the shell to show the unlock dialog. */
export const UNLOCK_EVENT = "Scrum Master:unlock";

let settle: () => void = () => {};
const settled = new Promise<void>((resolve) => {
  settle = resolve;
});

/** The shell has finished trying to restore the keys, successfully or not. */
export function markUnlockSettled(): void {
  settle();
}

/**
 * The content key, waiting briefly for the start-up restore so that typing a
 * task right after the page loads is not mistaken for a locked app.
 */
export async function contentKeyWhenReady(): Promise<CryptoKey | null> {
  if (!contentKey()) {
    await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, 8000))]);
  }

  return contentKey();
}
let materialCache: CryptoMaterial | null = null;

/** The unlocked keys for this tab (null while locked). */
export function keys(): UnlockedSession | null {
  return session;
}

export function orgKey(): CryptoKey | null {
  return session?.orgKey ?? null;
}

/**
 * The key that encrypts task content: the organization key inside an
 * organization, the personal data key otherwise.
 */
export function contentKey(): CryptoKey | null {
  return session?.orgKey ?? session?.dek ?? null;
}

export function isUnlocked(): boolean {
  if (!session) {
    return false;
  }

  return true;
}

/* ------------------------------------------------- account switch snapshots */

/** Serializable copy of this device's key material for one account. */
export interface AccountKeySnapshot {
  keys: StoredKeys | null;
  material: CryptoMaterial | null;
}

/** Read the active key slots so they can be stored under an account id. */
export async function snapshotAccountKeys(): Promise<AccountKeySnapshot> {
  const keysRow = await readStoredKeys();
  const material = (await getMeta<CryptoMaterial>("material")) ?? materialCache ?? null;

  return { keys: keysRow, material };
}

/**
 * Make another account's saved keys the active ones, then drop this tab's
 * in-memory copies so the next unlock restores from the freshly written slots.
 */
export async function activateAccountKeys(snapshot: AccountKeySnapshot): Promise<void> {
  session = null;
  materialCache = null;

  if (snapshot.keys) {
    await setMeta("keys", snapshot.keys);
  } else {
    await deleteMeta("keys");
  }

  if (snapshot.material) {
    await setMeta("material", snapshot.material);
  } else {
    await deleteMeta("material");
  }
}

function requireKeys(): UnlockedSession {
  if (!session) {
    throw new Error("The app is locked.");
  }

  return session;
}

/* --------------------------------------------------------- device store */

interface StoredKeys {
  salt: string;
  pub: string;
  pkg: KeyPackage;
}

async function storeKeys(material: Pick<AccountMaterial, "salt" | "pub" | "pkg">): Promise<void> {
  await setMeta("keys", { salt: material.salt, pub: material.pub, pkg: material.pkg });
}

async function readStoredKeys(): Promise<StoredKeys | null> {
  return (await getMeta<StoredKeys>("keys")) ?? null;
}

/** Forget the unlocked keys (used on sign-out; the full wipe clears more). */
export function clearKeys(): void {
  session = null;
  materialCache = null;
  void deleteMeta("keys");
}

/* ------------------------------------------------------------- material */

export interface MaterialFetch {
  material: CryptoMaterial | null;
  /** "server" — fresh from the API; "cache" — offline; "none" — signed out. */
  source: "server" | "cache" | "none";
}

/**
 * The user's wrapped key material: fetched from the server when possible,
 * cached in IndexedDB so a device can still unlock (and decrypt) offline.
 * The source matters — callers must never treat "unreachable" as "absent".
 *
 * On the "server" source the material object is returned even without a
 * salt (it still carries `has_password`, which decides whether provisioning
 * has to set the auth password too).
 */
export async function fetchMaterial(): Promise<MaterialFetch> {
  try {
    const material = await getCryptoMaterial();

    if (material.salt) {
      materialCache = material;
      await setMeta("material", material);
      return { material, source: "server" };
    }

    // The server answered: this account genuinely has no material yet.
    materialCache = null;
    await deleteMeta("material");
    return { material, source: "server" };
  } catch {
    const cached = (await getMeta<CryptoMaterial>("material")) ?? materialCache;

    if (cached?.salt) {
      return { material: cached, source: "cache" };
    }

    return { material: null, source: "none" };
  }
}

async function cachedMaterial(): Promise<CryptoMaterial | null> {
  if (materialCache) {
    return materialCache;
  }

  materialCache = (await getMeta<CryptoMaterial>("material")) ?? null;
  return materialCache;
}

/* -------------------------------------------------------- org handshake */

/**
 * Make sure the session can read the organization's tasks:
 *   • owner — open their wrapped org key, or mint one the first time;
 *   • member — open the owner's grant, or ask for one (→ waiting state).
 */
async function resolveOrgKey(
  mat: CryptoMaterial | null,
  ctx: OrgContext,
): Promise<{ key?: CryptoKey; waiting?: boolean; error?: string }> {
  if (!ctx.inOrg || !session) {
    return {};
  }

  if (ctx.isOwner) {
    if (mat?.org_wrapped) {
      try {
        return { key: await openOrgKey(session.dek, mat.org_wrapped) };
      } catch {
        // The stored key would not open with this device's key. Never mint a
        // replacement here: a new key would orphan every task encrypted under
        // the stored one. Fall through to a fresh server read, then report.
      }
    }

    // Stale-cache guard: the cached material may predate a wrap the server
    // already has (a re-mint would orphan all organization tasks), so ask the
    // server before ever minting.
    const fresh = await fetchMaterial();
    const stored = fresh.material?.org_wrapped;

    if (stored) {
      try {
        return { key: await openOrgKey(session.dek, stored) };
      } catch {
        return { error: "The organization key on file could not be opened." };
      }
    }

    // Truly absent on the server: mint once. saveCryptoMaterial refuses to
    // overwrite an existing wrap, and the session adopts whatever the server
    // actually kept - racing unlocks always converge on one key.
    const { wrapped } = await createOrgKey(session.dek);

    try {
      const saved = await saveCryptoMaterial({ org_wrapped: wrapped });

      if (saved.error) {
        return { error: saved.error };
      }
    } catch {
      return { error: "You are offline - reconnect to set up the organization key." };
    }

    const final = await fetchMaterial();
    const useWrap = final.material?.org_wrapped;

    if (!useWrap) {
      return { error: "The organization key could not be saved." };
    }

    try {
      return { key: await openOrgKey(session.dek, useWrap) };
    } catch {
      return { error: "The organization key could not be opened." };
    }
  }

  // Member.
  if (mat?.org_grant && session) {
    try {
      return { key: await openOrgGrant(session.priv, mat.org_grant) };
    } catch {
      // A stale grant (identity rotated) — the owner re-issues one; below.
    }
  }

  // No metadata writes from the member side: the owner's grant pass keys off
  // "has a public key, no grant" anyway, and a read-merge-write here could
  // race an incoming grant and wipe it (the waiting screen re-appearing
  // after it had already gone away). Just keep waiting — the owner's
  // session or the team page's Activate button delivers the grant, and the
  // retry loop above picks it up.
  return { waiting: true };
}

/** The owner's background pass: hand the org key to anyone still waiting. */
export async function grantPendingMembers(): Promise<number> {
  const mat = session ? (await fetchMaterial()).material : null;

  if (!mat?.org_wrapped || !session?.orgKey) {
    return 0;
  }

  try {
    const needed = await listKeyGrantsNeeded();
    let granted = 0;

    for (const member of needed) {
      const grant = await grantOrgKey(member.pub, session.orgKey);
      const { error } = await grantOrgKeyToMember(member.id, grant);

      if (!error) {
        granted += 1;
      }
    }

    return granted;
  } catch {
    return 0; // offline or signed out — try again next session
  }
}

/* ------------------------------------------------------------- unlocking */

async function finishUnlock(
  opened: { pkg: KeyPackage; keys: { dek: CryptoKey; priv: CryptoKey } },
  salt: string,
  pub: string,
  mat: CryptoMaterial | null,
  ctx: OrgContext,
): Promise<UnlockResult> {
  session = {
    salt,
    pub,
    pkg: opened.pkg,
    dek: opened.keys.dek,
    priv: opened.keys.priv,
  };

  // Persist before the org handshake: the device keeps the package even if
  // the grant has not arrived yet (the waiting screen re-checks for it).
  await storeKeys({ salt, pub, pkg: opened.pkg });

  const org = await resolveOrgKey(mat, ctx);

  if (org.error) {
    session = null;
    return { error: org.error };
  }

  if (org.key) {
    session.orgKey = org.key;
  }

  if (ctx.inOrg && !session.orgKey) {
    const waiting = Boolean(org.waiting);
    session = null;

    return waiting
      ? { error: "Waiting for the organization key.", waiting: true }
      : { error: "Could not open the organization key." };
  }

  if (ctx.isOwner && session.orgKey) {
    void grantPendingMembers();
  }

  return { error: null };
}

/** Unlock with the account password (fetches the wrapped blobs). */
export async function unlockWithPassword(
  password: string,
  ctx: OrgContext,
): Promise<UnlockResult> {
  const fetched = await fetchMaterial();

  if (fetched.source === "none") {
    return { error: "You are offline and this device has no saved keys." };
  }

  const mat = fetched.material;

  if (!mat?.salt || !mat.wrapped) {
    return { error: "This account has no encryption keys yet." };
  }

  let opened: { pkg: KeyPackage; keys: { dek: CryptoKey; priv: CryptoKey } };

  try {
    opened = await openAccountMaterial(password, { salt: mat.salt, wrapped: mat.wrapped });
  } catch {
    return { error: "That password could not unlock this account." };
  }

  return finishUnlock(opened, mat.salt, mat.pub ?? "", mat, ctx);
}

/**
 * Sign-in path for an account created before encryption existed: build the
 * key package from the password they just used and save it. Their old
 * plaintext todos keep working (values without the envelope pass through).
 *
 * Only runs when the server confirms the account has no material — a network
 * hiccup must never be mistaken for "no keys" and overwrite the wrapped blob.
 */
export async function provisionAndUnlock(
  password: string,
  ctx: OrgContext,
): Promise<UnlockResult> {
  const fetched = await fetchMaterial();

  if (fetched.source !== "server") {
    return { error: "Could not reach the server to check this account." };
  }

  if (fetched.material?.salt) {
    // Keys appeared in the meantime — normal unlock instead.
    return unlockWithPassword(password, ctx);
  }

  const material = await createAccountMaterial(password);
  const input = {
    password,
    confirm: password,
    salt: material.salt,
    wrapped: material.wrapped,
    pub: material.pub,
  };
  // No password on the auth user yet (the generated-key screen): install it
  // in the same server action as the material so both land together.
  const saved =
    fetched.material && !fetched.material.has_password
      ? await provisionPassword(input)
      : await saveCryptoMaterial({
          salt: material.salt,
          wrapped: material.wrapped,
          pub: material.pub,
        });

  if (saved.error) {
    return { error: saved.error };
  }

  const mat = (await fetchMaterial()).material;

  return finishUnlock(
    { pkg: material.pkg, keys: material.keys },
    material.salt,
    material.pub,
    mat,
    ctx,
  );
}

/**
 * Restore the keys this device already holds — no password prompt, works
 * offline. Returns false when the device has never unlocked this account.
 */
export async function restoreFromDevice(ctx: OrgContext): Promise<boolean> {
  const stored = await readStoredKeys();

  if (!stored) {
    return false;
  }

  try {
    const dek = await importDek(stored.pkg.dek);
    const priv = await importPrivateKey(stored.pkg.priv);
    const mat = await cachedMaterial();

    session = {
      salt: stored.salt,
      pub: stored.pub,
      pkg: stored.pkg,
      dek,
      priv,
    };

    const org = await resolveOrgKey(mat, ctx);

    if (org.error) {
      session = null;
      return false;
    }

    if (org.key) {
      session.orgKey = org.key;
    }

    if (ctx.inOrg && !session.orgKey) {
      const waiting = Boolean(org.waiting);
      session = null;

      if (waiting) {
        // Surface the waiting state to the gate.
        throw new Error("WAITING");
      }

      return false;
    }

    // No instant grant on restore: the throttled sync interval (and the team
    // page's Activate button) handle new members, which also keeps the
    // button's state deterministic on page load.

    return true;
  } catch (error) {
    session = null;

    if (error instanceof Error && error.message === "WAITING") {
      throw error; // the gate renders its waiting screen
    }

    return false;
  }
}

/** Waiting screen: refetch material in case the owner's grant has landed. */
export async function retryGrant(ctx: OrgContext): Promise<UnlockResult> {
  const stored = await readStoredKeys();

  if (!stored) {
    return { error: "This device is locked." };
  }

  try {
    return await finishUnlock(
      {
        pkg: stored.pkg,
        keys: { dek: await importDek(stored.pkg.dek), priv: await importPrivateKey(stored.pkg.priv) },
      },
      stored.salt,
      stored.pub,
      (await fetchMaterial()).material,
      ctx,
    );
  } catch {
    return { error: "Still waiting for the organization key." };
  }
}

/* ----------------------------------------------------- password changes */

/**
 * Registration (step 1): keep the freshly generated package on this device
 * so step 2 and the app itself can use it without asking again.
 */
export async function persistNewAccount(
  material: Pick<AccountMaterial, "salt" | "pub" | "pkg">,
): Promise<void> {
  await storeKeys(material);
  materialCache = null;
  await deleteMeta("material");
}

/** Backup codes wait on this device until step 2 stores them server-side. */
export async function stashRecoveryCodes(codes: string[]): Promise<void> {
  await setMeta("pending_recovery_codes", codes);
}

export async function takeRecoveryCodes(): Promise<string[] | null> {
  return (await getMeta<string[]>("pending_recovery_codes")) ?? null;
}

export async function clearRecoveryCodes(): Promise<void> {
  await deleteMeta("pending_recovery_codes");
}

// Legacy mnemonic helpers (kept for compatibility).
export async function stashMnemonic(mnemonic: string): Promise<void> {
  await setMeta("pending_mnemonic", mnemonic);
}

export async function takeMnemonic(): Promise<string | null> {
  return (await getMeta<string>("pending_mnemonic")) ?? null;
}

export async function clearMnemonic(): Promise<void> {
  await deleteMeta("pending_mnemonic");
}

/**
 * Recovery blobs for step 2: wrap the key package under each backup code.
 * Returns a JSON array string of wrapped blobs (one per code).
 */
export async function createRecoveryBlobs(codes: string[]): Promise<string | null> {
  const stored = await readStoredKeys();
  if (!stored) return null;
  const wrapped: string[] = [];
  for (const code of codes) {
    const kek = await deriveBackupCodeKek(code, stored.salt);
    wrapped.push(await encryptJson(kek, stored.pkg));
  }
  return JSON.stringify(wrapped);
}

/** Legacy: single recovery blob for a 24-word mnemonic. */
export async function createRecoveryBlob(mnemonic: string): Promise<string | null> {
  const stored = await readStoredKeys();
  if (!stored) return null;
  const kek = await deriveRecoveryKek(mnemonic, stored.salt);
  return encryptJson(kek, stored.pkg);
}

/** Re-wrap the package under a new password (salt kept — recovery depends on it). */
export async function rewrapForPassword(newPassword: string): Promise<{
  salt: string;
  wrapped: string;
} | null> {
  const current = requireKeys();

  return rewrapPackage(current.pkg, newPassword, current.salt);
}

/**
 * Apply the result of a password change that already happened server-side:
 * same package, same salt, so nothing local changes. Kept as an explicit
 * hook so future key rotations have one place to land.
 */
export function passwordChanged(): void {
  void requireKeys();
}

/**
 * Unlock with a backup code (tries all stored wrapped blobs) or a legacy
 * 24-word recovery phrase.
 */
export async function openWithRecoveryCode(
  code: string,
  material: { salt: string; recovery: string },
): Promise<{ pkg: KeyPackage; keys: { dek: CryptoKey; priv: CryptoKey } }> {
  const input = code.trim();

  // Legacy 24-word mnemonic path.
  if (isValidMnemonic(input)) {
    const rec = material.recovery || "";
    if (rec.startsWith("[")) {
      throw new Error("This account uses backup codes, not a recovery phrase.");
    }
    if (!rec) throw new Error("No recovery data on file for this account.");
    return openWithRecovery(input, { salt: material.salt, wrapped: rec });
  }

  // Backup code path.
  if (!isValidBackupCodeFormat(input)) {
    throw new Error("Enter a valid backup code or recovery phrase.");
  }
  let blobs: string[];
  try {
    const parsed = JSON.parse(material.recovery || "[]");
    blobs = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    blobs = [];
  }
  if (blobs.length === 0) {
    throw new Error("No backup codes on file for this account.");
  }
  const normalized = normalizeBackupCode(input);
  for (const blob of blobs) {
    try {
      const kek = await deriveBackupCodeKek(normalized, material.salt);
      const pkg = await decryptJson<KeyPackage>(kek, blob);
      return { pkg, keys: { dek: await importDek(pkg.dek), priv: await importPrivateKey(pkg.priv) } };
    } catch {
      // try next
    }
  }
  throw new Error("That backup code does not work for this account.");
}

/** Legacy alias. */
export async function openWithPhrase(
  mnemonic: string,
  material: { salt: string; wrapped: string },
): Promise<{ pkg: KeyPackage; keys: { dek: CryptoKey; priv: CryptoKey } }> {
  return openWithRecovery(mnemonic, material);
}

export { decryptJson, encryptJson, deriveKek };
