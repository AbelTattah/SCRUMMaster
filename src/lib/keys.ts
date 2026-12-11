/**
 * Session key lifecycle — end-to-end encrypted.
 *
 * Each account has a key package { DEK, identity private key } that only
 * exists unencrypted on the user's own devices: in memory, and in IndexedDB
 * for silent, offline starts (wiped on sign-out). The server keeps copies it
 * cannot open (actions/keyring.ts):
 *
 *   • locked by a passkey (WebAuthn PRF secret) — opens on a new device with
 *     one Face ID / fingerprint / Windows Hello prompt;
 *   • sealed to a new device's public key when a signed-in device approves it;
 *   • locked by a recovery key the user saved;
 *   • (accounts from before passkeys) locked by their old password.
 *
 * Organization tasks use one organization key, granted to each member locked
 * to their public key. Any member who holds it grants newcomers.
 */
import {
  createOrgKey,
  deriveBackupCodeKek,
  bytesToB64,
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
import {
  approvalCode,
  createKeyPackage,
  lockWithSecret,
  newDeviceKeyPair,
  newRecoveryKey,
  openPackage,
  openSealedPackage,
  parseRecoveryKey,
  publicKeyOf,
  sealPackage,
  unlockWithSecret,
} from "@/lib/keyPackage";
import { getMeta, setMeta, deleteMeta } from "@/lib/localdb";
import { createPasskeyWrap, deviceLabel, openWithPasskey } from "@/lib/passkeys";
import { getCryptoMaterial, type CryptoMaterial } from "@/app/actions/crypto";
import {
  addKeyWrap,
  addOrgKeyGrant,
  approveKeyRequest,
  claimIdentity,
  createKeyRequest,
  deleteKeyRequest,
  getKeyring,
  getOrgKeyState,
  listMembersNeedingOrgKey,
  listMyOrgKeyGrants,
  publishIdentity,
  readKeyRequest,
  resetIdentity,
  savePasswordCopy,
  savePreviousKeys,
  type KeyRequest,
  type Keyring,
  type KeyWrap,
  type OrgKeyState,
} from "@/app/actions/keyring";

export { approvalCode };
export type { Keyring, KeyRequest, KeyWrap };

export interface UnlockedSession {
  salt: string;
  pub: string;
  pkg: KeyPackage;
  dek: CryptoKey;
  priv: CryptoKey;
  /** Present for organization members. */
  orgKey?: CryptoKey;
}

export interface OrgContext {
  isOwner: boolean;
  inOrg: boolean;
  /** Lets this device keep its copy of the organization key for offline use. */
  orgId?: string | null;
  /** The signed-in account: this device's key copy is tagged with it. */
  userId?: string;
}

export type UnlockResult = { error: string | null; waiting?: boolean };

let session: UnlockedSession | null = null;

/**
 * Content keys from before a "start over" that the user opened again (old
 * password, backup code, old recovery key or passkey). Only used to read
 * old tasks — and to re-encrypt them under the current key.
 */
let previous: CryptoKey[] = [];

export function previousKeys(): CryptoKey[] {
  return previous;
}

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
 * Keys of every team this person belongs to, by organization id (the active
 * team's included). Tasks remember their team, so a task is always encrypted
 * with its own team's key, whichever team is open.
 */
const teamKeys = new Map<string, CryptoKey>();
let activeTeamId: string | null = null;

/** The team the app is working in right now. */
export function activeTeam(): string | null {
  return activeTeamId;
}

/**
 * The key for content of the given team; null means a personal task, which
 * uses the current content key. Returns null when that team's key has not
 * reached this device (the task must not be re-encrypted with another key).
 */
export function keyForTeam(orgId: string | null | undefined): CryptoKey | null {
  if (!session) {
    return null;
  }

  if (!orgId) {
    return contentKey();
  }

  if (orgId === activeTeamId && session.orgKey) {
    return session.orgKey;
  }

  return teamKeys.get(orgId) ?? null;
}

/** Every key that may open task content, most likely first. */
export function readingKeys(): CryptoKey[] {
  const all = [session?.orgKey, session?.dek, ...teamKeys.values(), ...previous];

  return all.filter((key, index): key is CryptoKey => Boolean(key) && all.indexOf(key) === index);
}

/** Teams whose key this device holds (for granting newcomers). */
export function heldTeamKeys(): [string, CryptoKey][] {
  return [...teamKeys.entries()];
}

/**
 * The key that encrypts task content: the organization key inside an
 * organization, the personal data key otherwise.
 */
export function contentKey(): CryptoKey | null {
  return session?.orgKey ?? session?.dek ?? null;
}

export function isUnlocked(): boolean {
  return session !== null;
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
  previous = [];
  teamKeys.clear();
  activeTeamId = null;
  void deleteMeta(TEAM_KEYS_CACHE);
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

/* --------------------------------------------------------- device store */

interface StoredKeys {
  salt: string;
  pub: string;
  pkg: KeyPackage;
  /** Whose keys these are (absent on copies saved by older builds). */
  userId?: string;
}

const ORG_KEY_CACHE = "org_key";
/** Device copies of the user's other teams' keys: { [orgId]: raw key }. */
const TEAM_KEYS_CACHE = "team_keys";
const ORG_SELF_GRANTED = "org_self_granted";
const IDENTITY_PUBLISHED = "identity_published";

async function storeKeys(
  material: Pick<AccountMaterial, "salt" | "pub" | "pkg">,
  userId?: string,
): Promise<void> {
  await setMeta("keys", { salt: material.salt, pub: material.pub, pkg: material.pkg, userId });
}

async function readStoredKeys(): Promise<StoredKeys | null> {
  return (await getMeta<StoredKeys>("keys")) ?? null;
}

/** Forget the unlocked keys (used on sign-out; the full wipe clears more). */
export function clearKeys(): void {
  session = null;
  previous = [];
  teamKeys.clear();
  activeTeamId = null;
  materialCache = null;
  void deleteMeta("keys");
  void deleteMeta(ORG_KEY_CACHE);
  void deleteMeta(TEAM_KEYS_CACHE);
}

/* ------------------------------------------------------------- material */

export interface MaterialFetch {
  material: CryptoMaterial | null;
  /** "server" — fresh from the API; "cache" — offline; "none" — signed out. */
  source: "server" | "cache" | "none";
}

/**
 * The account's key metadata (public key, salt, password-era wraps): fetched
 * from the server when possible, cached in IndexedDB for offline starts. The
 * source matters — callers must never treat "unreachable" as "absent".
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

/** Everything a new device needs to open the keys (all of it locked). */
export async function loadKeyring(): Promise<Keyring> {
  try {
    return await getKeyring();
  } catch {
    return { status: "unavailable" };
  }
}

/* ------------------------------------------------------ organization key */

async function rawKey(key: CryptoKey): Promise<string> {
  return bytesToB64(new Uint8Array(await crypto.subtle.exportKey("raw", key)));
}

/** This device's own ways in: an older wrap or grant, or the cached copy. */
async function openLocalOrgKey(mat: CryptoMaterial | null, ctx: OrgContext): Promise<CryptoKey | null> {
  if (!session) {
    return null;
  }

  try {
    if (ctx.isOwner && mat?.org_wrapped) {
      return await openOrgKey(session.dek, mat.org_wrapped);
    }

    if (!ctx.isOwner && mat?.org_grant) {
      return await openOrgGrant(session.priv, mat.org_grant);
    }
  } catch {
    // A wrap or grant from older keys — try the other ways in.
  }

  const cached = await getMeta<{ orgId: string; key: string }>(ORG_KEY_CACHE);

  if (ctx.orgId && cached?.orgId === ctx.orgId) {
    try {
      return await importDek(cached.key);
    } catch {
      // fall through
    }
  }

  // A team this device opened before, while another team was active.
  const copies = await getMeta<Record<string, string>>(TEAM_KEYS_CACHE);

  if (ctx.orgId && copies?.[ctx.orgId]) {
    try {
      return await importDek(copies[ctx.orgId]);
    } catch {
      // fall through
    }
  }

  return null;
}

/**
 * Open the keys of all the user's teams: device copies first (offline), then
 * the grants on the server. Lets tasks from every team be read and edited
 * with their own key, whichever team is active.
 */
async function loadTeamKeys(ctx: OrgContext): Promise<void> {
  const current = session;

  if (!current) {
    return;
  }

  activeTeamId = ctx.orgId ?? null;
  teamKeys.clear();

  if (current.orgKey && ctx.orgId) {
    teamKeys.set(ctx.orgId, current.orgKey);
  }

  const copies = (await getMeta<Record<string, string>>(TEAM_KEYS_CACHE)) ?? {};

  for (const [orgId, raw] of Object.entries(copies)) {
    if (!teamKeys.has(orgId)) {
      try {
        teamKeys.set(orgId, await importDek(raw));
      } catch {
        // a damaged copy — the server grant below replaces it
      }
    }
  }

  let grants: { organizationId: string; grant: string }[] = [];

  try {
    grants = await listMyOrgKeyGrants();
  } catch {
    // offline — the device copies are all there is
  }

  if (session !== current) {
    return; // locked or switched accounts meanwhile
  }

  const fresh: Record<string, string> = {};

  for (const { organizationId, grant } of grants) {
    try {
      const key = teamKeys.get(organizationId) ?? (await openOrgGrant(current.priv, grant));

      teamKeys.set(organizationId, key);
      fresh[organizationId] = await rawKey(key);
    } catch {
      // a grant for keys this account no longer has — a teammate grants again
    }
  }

  if (grants.length > 0) {
    // The server's list is the truth: copies of teams the user left go.
    await setMeta(TEAM_KEYS_CACHE, fresh);
  }

  void import("@/lib/sync").then((sync) => sync.refreshViews()).catch(() => undefined);
  void grantPendingMembers();
}

/**
 * With the organization key open: keep a device copy, make sure the owner's
 * own grant is stored (how the key survives a lost device), and hand it to
 * any teammate still waiting.
 */
async function afterOrgKey(key: CryptoKey, ctx: OrgContext): Promise<void> {
  if (!session || !ctx.orgId) {
    return;
  }

  try {
    await setMeta(ORG_KEY_CACHE, { orgId: ctx.orgId, key: await rawKey(key) });

    const marker = `${ctx.orgId}:${session.pub}`;

    if (ctx.isOwner && ctx.userId && (await getMeta<string>(ORG_SELF_GRANTED)) !== marker) {
      const grant = await grantOrgKey(session.pub, key);
      const { error } = await addOrgKeyGrant({ userId: ctx.userId, grant });

      if (!error) {
        await setMeta(ORG_SELF_GRANTED, marker);
      }
    }
  } catch {
    // offline — the next unlock tries again
  }

  void grantPendingMembers();
}

/**
 * The owner's first organization key, stored as the owner's own grant. The
 * grant table's primary key lets only one of the owner's devices win a race;
 * the others adopt the stored key — so there is never a second key that
 * would orphan tasks encrypted under the first.
 */
async function mintOrgKey(ctx: OrgContext): Promise<{ key?: CryptoKey; error?: string; waiting?: boolean }> {
  const current = session;

  if (!current || !ctx.userId) {
    return { error: "The app is locked." };
  }

  // A password-era organization key (wrapped with the owner's DEK).
  const fresh = await fetchMaterial();

  if (fresh.material?.org_wrapped) {
    try {
      return { key: await openOrgKey(current.dek, fresh.material.org_wrapped) };
    } catch {
      // Wrapped with keys this owner no longer has (they started over): the
      // key lives on with teammates, and one of them grants it back.
      return { waiting: true };
    }
  }

  if (fresh.source !== "server") {
    return { error: "You are offline - reconnect to set up the organization key." };
  }

  try {
    const { key } = await createOrgKey(current.dek);
    const saved = await addOrgKeyGrant({ userId: ctx.userId, grant: await grantOrgKey(current.pub, key) });

    if (saved.error) {
      return { error: saved.error };
    }

    const state = await getOrgKeyState();

    if (state.status !== "ok" || !state.myGrant) {
      return { error: "The organization key could not be saved." };
    }

    await setMeta(ORG_SELF_GRANTED, `${ctx.orgId}:${current.pub}`);
    return { key: await openOrgGrant(current.priv, state.myGrant) };
  } catch {
    return { error: "You are offline - reconnect to set up the organization key." };
  }
}

/** Make sure the session can read the organization's tasks. */
async function resolveOrgKey(
  mat: CryptoMaterial | null,
  ctx: OrgContext,
): Promise<{ key?: CryptoKey; waiting?: boolean; error?: string }> {
  if (!ctx.inOrg || !session) {
    return {};
  }

  let local = await openLocalOrgKey(mat, ctx);

  if (!local) {
    // The device's cached account data may predate the copy that opens it
    // (a password-era grant, say): check the account before waiting.
    const fresh = await fetchMaterial();

    if (fresh.source === "server" && fresh.material) {
      local = await openLocalOrgKey(fresh.material, ctx);
    }
  }

  if (local) {
    void afterOrgKey(local, ctx);
    return { key: local };
  }

  let state: OrgKeyState;

  try {
    state = await getOrgKeyState();
  } catch {
    state = { status: "unavailable" };
  }

  if (state.status === "ok" && state.myGrant) {
    try {
      const key = await openOrgGrant(session.priv, state.myGrant);
      void afterOrgKey(key, ctx);
      return { key };
    } catch {
      // A grant for older keys — a teammate grants again.
    }
  }

  if (!ctx.isOwner) {
    return { waiting: true };
  }

  // The key exists with teammates (say, after the owner started over): one of
  // them grants it back. Never mint a second key next to it.
  if (state.status === "ok" && state.anyGrant) {
    return { waiting: true };
  }

  const minted = await mintOrgKey(ctx);

  if (minted.key) {
    void afterOrgKey(minted.key, ctx);
  }

  return minted;
}

let granting = false;

/** Any member holding the organization key grants it to teammates still waiting. */
export async function grantPendingMembers(): Promise<number> {
  const current = session;

  if (!current?.orgKey || granting) {
    return 0;
  }

  granting = true;

  try {
    let granted = 0;
    // The active team, plus any other team whose key this device holds, so
    // newcomers are not left waiting while their teammates work elsewhere.
    const teams = new Map<string | undefined, CryptoKey>([[undefined, current.orgKey]]);

    for (const [orgId, key] of teamKeys) {
      if (orgId !== activeTeamId) {
        teams.set(orgId, key);
      }
    }

    for (const [organizationId, key] of teams) {
      const needed = await listMembersNeedingOrgKey(organizationId);

      for (const member of needed) {
        const grant = await grantOrgKey(member.pub, key);
        const { error } = await addOrgKeyGrant({ userId: member.id, grant, organizationId });

        if (!error) {
          granted += 1;
        }
      }
    }

    return granted;
  } catch {
    return 0; // offline or signed out — try again later
  } finally {
    granting = false;
  }
}

/** Grant the organization key to one teammate right away (team page). */
export async function grantMember(memberId: string, pub: string): Promise<{ error: string | null }> {
  if (!session?.orgKey) {
    return { error: "Open your tasks on this device first." };
  }

  try {
    return await addOrgKeyGrant({ userId: memberId, grant: await grantOrgKey(pub, session.orgKey) });
  } catch {
    return { error: "Could not share the key. Try again." };
  }
}

/* ------------------------------------------------------------- unlocking */

async function finishUnlock(
  pkg: KeyPackage,
  salt: string,
  pub: string,
  mat: CryptoMaterial | null,
  ctx: OrgContext,
): Promise<UnlockResult> {
  const opened = await openPackage(pkg);

  session = { salt, pub, pkg, dek: opened.dek, priv: opened.priv };

  // Persist before the org handshake: the device keeps the package even if
  // the organization key has not been granted yet.
  await storeKeys({ salt, pub, pkg }, ctx.userId);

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

  void loadPreviousKeys();
  void loadTeamKeys(ctx);
  return { error: null };
}

/** Open the recovered older content keys (if any) with the current DEK. */
async function loadPreviousKeys(): Promise<void> {
  const current = session;

  if (!current) {
    return;
  }

  const blob = (await fetchMaterial()).material?.previous;

  if (!blob || session !== current) {
    return;
  }

  try {
    const stored = await decryptJson<{ v: 1; keys: string[] }>(current.dek, blob);
    previous = await Promise.all(stored.keys.map((raw) => importDek(raw)));
    void import("@/lib/sync").then((sync) => sync.migrateLegacyRows()).catch(() => undefined);
  } catch {
    // Locked with keys from before another start-over — nothing to read.
  }
}

/** Open a package that came from the account's locked copies. */
async function openFromAccount(pkg: KeyPackage, keyring: Keyring, ctx: OrgContext): Promise<UnlockResult> {
  if (keyring.status !== "ok" || !keyring.pub) {
    return { error: "Could not reach your account. Check your connection." };
  }

  if ((await publicKeyOf(pkg.priv)) !== keyring.pub) {
    return { error: "Those keys belong to an older setup of this account." };
  }

  return finishUnlock(pkg, keyring.salt ?? "", keyring.pub, (await fetchMaterial()).material, ctx);
}

/**
 * A brand-new account: create its keys on this device. `exists` means
 * another device created them first — this one has to be approved instead.
 */
export async function createAccountKeys(ctx: OrgContext): Promise<UnlockResult & { exists?: boolean }> {
  const created = await createKeyPackage();
  let claimed: Awaited<ReturnType<typeof claimIdentity>>;

  try {
    claimed = await claimIdentity({ pub: created.pub, salt: created.salt });
  } catch {
    return { error: "Could not reach the server. Check your connection." };
  }

  if (claimed.error) {
    return { error: claimed.error, exists: claimed.exists };
  }

  await setMeta(IDENTITY_PUBLISHED, created.pub);

  return finishUnlock(created.pkg, created.salt, created.pub, (await fetchMaterial()).material, ctx);
}

/**
 * Password-era accounts: publish the public key so teammates can grant to it
 * — also while still waiting for the organization key (no open session then,
 * so the device copy supplies it).
 */
export async function publishDeviceIdentity(): Promise<void> {
  const pub = session?.pub ?? (await readStoredKeys())?.pub;

  if (!pub || (await getMeta<string>(IDENTITY_PUBLISHED)) === pub) {
    return;
  }

  try {
    const { error } = await publishIdentity(pub);

    if (!error) {
      await setMeta(IDENTITY_PUBLISHED, pub);
    }
  } catch {
    // offline — next start
  }
}

/** One passkey prompt. Throws PasskeyError with a message for the user. */
export async function unlockWithPasskey(keyring: Keyring, ctx: OrgContext): Promise<UnlockResult> {
  if (keyring.status !== "ok") {
    return { error: "Could not reach your account. Check your connection." };
  }

  const pkg = await openWithPasskey(keyring.wraps.filter((wrap) => wrap.kind === "passkey"));

  return openFromAccount(pkg, keyring, ctx);
}

/** A recovery key, or a backup code / recovery phrase from before passkeys. */
export async function unlockWithRecovery(input: string, keyring: Keyring, ctx: OrgContext): Promise<UnlockResult> {
  if (keyring.status !== "ok") {
    return { error: "Could not reach your account. Check your connection." };
  }

  const secret = parseRecoveryKey(input);

  if (secret) {
    for (const wrap of keyring.wraps.filter((candidate) => candidate.kind === "recovery")) {
      try {
        return await openFromAccount(await unlockWithSecret(secret, "recovery", wrap.wrapped), keyring, ctx);
      } catch {
        // try the next one
      }
    }

    if (!keyring.recovery) {
      return { error: "That recovery key doesn't match this account." };
    }
    // Fall through: it may be a password-era backup code after all.
  }

  if (keyring.recovery && keyring.salt) {
    try {
      const opened = await openWithRecoveryCode(input, { salt: keyring.salt, recovery: keyring.recovery });
      return await openFromAccount(opened.pkg, keyring, ctx);
    } catch (error) {
      return { error: error instanceof Error ? error.message : "That code doesn't match this account." };
    }
  }

  return { error: "Enter your recovery key — eight groups of four characters." };
}

/** Password-era accounts: unlock with the old password (fetches the wrapped package). */
export async function unlockWithPassword(password: string, ctx: OrgContext): Promise<UnlockResult> {
  const fetched = await fetchMaterial();

  if (fetched.source === "none") {
    return { error: "You are offline and this device has no saved keys." };
  }

  const mat = fetched.material;

  if (!mat?.salt || !mat.wrapped) {
    return { error: "This account has no password-locked keys." };
  }

  let opened: { pkg: KeyPackage };

  try {
    opened = await openAccountMaterial(password, { salt: mat.salt, wrapped: mat.wrapped });
  } catch {
    return { error: "That password could not unlock your tasks." };
  }

  return finishUnlock(opened.pkg, mat.salt, mat.pub ?? "", mat, ctx);
}

/* -------------------------------------------------------- device approval */

export interface ApprovalRequest {
  /** Shown on this device; the approving device must show the same digits. */
  code: string;
  result: Promise<UnlockResult>;
  cancel: () => void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Ask a signed-in device for the keys. The answer is sealed to a key pair
 * that only exists in this tab, so the server cannot open it.
 */
export async function requestDeviceApproval(
  keyring: Keyring,
  ctx: OrgContext,
): Promise<ApprovalRequest | { error: string }> {
  const device = await newDeviceKeyPair();
  let created: Awaited<ReturnType<typeof createKeyRequest>>;

  try {
    created = await createKeyRequest({ devicePub: device.pub, label: deviceLabel() });
  } catch {
    return { error: "Could not reach the server. Check your connection." };
  }

  const id = created.id;

  if (!id) {
    return { error: created.error ?? "Could not start the approval." };
  }

  let cancelled = false;

  const result = (async (): Promise<UnlockResult> => {
    while (!cancelled) {
      await sleep(3000);

      if (cancelled) {
        break;
      }

      const state = await readKeyRequest(id).catch(() => ({ status: "pending" as const, sealed: undefined }));

      if (state.status === "gone") {
        return { error: "The request expired. Start again." };
      }

      if (state.status === "approved" && state.sealed) {
        void deleteKeyRequest(id);

        try {
          return await openFromAccount(await openSealedPackage(device.priv, state.sealed), keyring, ctx);
        } catch {
          return { error: "The approval could not be opened. Try again." };
        }
      }
    }

    void deleteKeyRequest(id);
    return { error: null };
  })();

  return {
    code: await approvalCode(device.pub),
    result,
    cancel: () => {
      cancelled = true;
    },
  };
}

/** On a signed-in device: send the keys to an approved new device. */
export async function approveDevice(request: KeyRequest): Promise<{ error: string | null }> {
  if (!session) {
    return { error: "Open your tasks on this device first." };
  }

  try {
    return await approveKeyRequest(request.id, await sealPackage(request.device_pub, session.pkg));
  } catch {
    return { error: "Could not send the keys. Try again." };
  }
}

export async function denyDevice(request: KeyRequest): Promise<void> {
  await deleteKeyRequest(request.id).catch(() => undefined);
}

/* --------------------------------------------- passkeys and recovery key */

/** Lock the open keys with a new passkey (one or two biometric prompts). */
export async function addPasskey(
  user: { id: string; email: string; name: string },
  existing: KeyWrap[],
): Promise<{ error: string | null }> {
  const current = session;

  if (!current) {
    return { error: "Open your tasks on this device first." };
  }

  const wrap = await createPasskeyWrap(
    current.pkg,
    user,
    existing.filter((item) => item.kind === "passkey" && item.credential_id).map((item) => item.credential_id!),
  );

  return addKeyWrap({
    kind: "passkey",
    label: wrap.label,
    credentialId: wrap.credentialId,
    prfSalt: wrap.prfSalt,
    wrapped: wrap.wrapped,
    pub: current.pub,
  });
}

/** A new recovery key (replaces any older one). Shown to the user once. */
export async function createRecoveryKey(): Promise<{ key: string | null; error: string | null }> {
  const current = session;

  if (!current) {
    return { key: null, error: "Open your tasks on this device first." };
  }

  const { display, secret } = newRecoveryKey();
  const saved = await addKeyWrap({
    kind: "recovery",
    label: "Recovery key",
    wrapped: await lockWithSecret(secret, "recovery", current.pkg),
    pub: current.pub,
  });

  return saved.error ? { key: null, error: saved.error } : { key: display, error: null };
}

/**
 * Every way into the old keys is lost: start over with new ones. Tasks
 * encrypted under the old keys stay unreadable.
 */
export async function startFresh(ctx: OrgContext): Promise<UnlockResult> {
  const created = await createKeyPackage();
  let reset: { error: string | null };

  try {
    reset = await resetIdentity({ pub: created.pub, salt: created.salt });
  } catch {
    return { error: "Could not reach the server. Check your connection and try again." };
  }

  if (reset.error) {
    return { error: reset.error };
  }

  await setMeta(IDENTITY_PUBLISHED, created.pub);
  await deleteMeta(ORG_SELF_GRANTED);

  return finishUnlock(created.pkg, created.salt, created.pub, (await fetchMaterial()).material, ctx);
}

/* --------------------------------------------------------- this device */

/**
 * Restore the keys this device already holds — no prompt, works offline.
 * Returns false when the device has never opened this account.
 */
export async function restoreFromDevice(ctx: OrgContext): Promise<boolean> {
  const stored = await readStoredKeys();

  if (!stored || !(await slotBelongsHere(stored, ctx))) {
    return false;
  }

  try {
    const opened = await openPackage(stored.pkg);
    const mat = await cachedMaterial();

    session = { salt: stored.salt, pub: stored.pub, pkg: stored.pkg, dek: opened.dek, priv: opened.priv };

    const org = await resolveOrgKey(mat, ctx);

    if (org.error) {
      // This device does hold the account's keys — never send the user to
      // the "open your tasks" dialog (and its start-over) over a team-key
      // hiccup. The gate shows the problem with Try again.
      session = null;
      throw new DeviceKeysError(org.error);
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

      throw new DeviceKeysError("Could not open your team's key. Try again.");
    }

    void loadPreviousKeys();
    void loadTeamKeys(ctx);
    return true;
  } catch (error) {
    session = null;

    if (error instanceof DeviceKeysError || (error instanceof Error && error.message === "WAITING")) {
      throw error; // the gate renders its notice
    }

    return false;
  }
}

/** The device holds this account's keys, but something else failed. */
export class DeviceKeysError extends Error {}

/** Waiting for the organization key: try again with this device's keys. */
export async function retryOrgKey(ctx: OrgContext): Promise<UnlockResult> {
  const stored = await readStoredKeys();

  if (!stored) {
    return { error: "This device is locked." };
  }

  try {
    return await finishUnlock(stored.pkg, stored.salt, stored.pub, (await fetchMaterial()).material, ctx);
  } catch {
    return { error: "Still waiting for the organization key.", waiting: true };
  }
}

/**
 * The device copy may hold another account's keys (a session that ended
 * without signing out). Using them would encrypt this account's tasks with
 * the wrong key, so copies are tagged with their account; untagged copies
 * from older builds are checked against the account once, when online.
 */
async function slotBelongsHere(stored: StoredKeys, ctx: OrgContext): Promise<boolean> {
  if (!ctx.userId) {
    return true;
  }

  if (stored.userId) {
    return stored.userId === ctx.userId;
  }

  const fetched = await fetchMaterial();

  if (fetched.source !== "server") {
    return true; // offline: keep working from the device
  }

  const material = fetched.material;
  const ours = material?.pub
    ? material.pub === stored.pub
    : Boolean(material?.salt) && material?.salt === stored.salt; // very old accounts without a public key on file

  if (!ours) {
    return false;
  }

  await storeKeys(stored, ctx.userId);
  return true;
}

/* ------------------------------------------- password-era accounts */

/**
 * Keep a password-era account's password-locked copy of the keys locked with
 * its current password, so signing in with the password keeps opening the
 * tasks on a new device after a password change or reset. Uses the open
 * keys, or `previous` (the password before a change) to open the copy.
 * Returns true when the copy opens with `password` afterwards.
 */
export async function keepPasswordCopyCurrent(password: string, previousPassword?: string): Promise<boolean> {
  try {
    const fetched = await fetchMaterial();
    const mat = fetched.material;

    if (fetched.source !== "server" || !mat?.wrapped || !mat.salt) {
      return false;
    }

    try {
      await openAccountMaterial(password, { salt: mat.salt, wrapped: mat.wrapped });
      return true; // already current
    } catch {
      // re-lock below
    }

    let pkg: KeyPackage | null = session?.pkg ?? null;

    if (!pkg && previousPassword) {
      try {
        pkg = (await openAccountMaterial(previousPassword, { salt: mat.salt, wrapped: mat.wrapped })).pkg;
      } catch {
        pkg = null;
      }
    }

    if (!pkg) {
      return false;
    }

    const pub = await publicKeyOf(pkg.priv);

    if (mat.pub && mat.pub !== pub) {
      return false; // open keys are not the ones the copy holds
    }

    // Same salt: the backup codes are derived with it.
    const { wrapped } = await rewrapPackage(pkg, password, mat.salt);
    const saved = await savePasswordCopy({ password, wrapped, pub });

    if (saved.error) {
      return false;
    }

    await fetchMaterial();
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------ tasks from before a start-over */

/** What can open the keys from before a "start over". */
export function hasOlderKeys(keyring: Keyring, material: CryptoMaterial | null): boolean {
  return (
    (keyring.status === "ok" && (keyring.archived || keyring.oldWraps.length > 0)) ||
    Boolean(material?.old.wrapped || material?.old.recovery)
  );
}

async function keepOlderKeys(oldPkg: KeyPackage, old: CryptoMaterial["old"]): Promise<{ error: string | null }> {
  const current = session;

  if (!current) {
    return { error: "Open your tasks on this device first." };
  }

  const opened = await openPackage(oldPkg);
  const raws = [oldPkg.dek];

  // The team key a solo owner had, or a member's old grant.
  try {
    if (old.org_wrapped) raws.push(await rawKey(await openOrgKey(opened.dek, old.org_wrapped)));
  } catch {
    // not this package's
  }

  try {
    if (old.org_grant) raws.push(await rawKey(await openOrgGrant(opened.priv, old.org_grant)));
  } catch {
    // not this package's
  }

  const known = await Promise.all(previous.map((key) => rawKey(key)));
  const all = Array.from(new Set([...known, ...raws]));
  const saved = await savePreviousKeys({ blob: await encryptJson(current.dek, { v: 1, keys: all }), pub: current.pub });

  if (saved.error) {
    return saved;
  }

  previous = await Promise.all(all.map((raw) => importDek(raw)));
  await fetchMaterial().catch(() => undefined);

  // Re-encrypt under the current key as they sync (best effort: the keys
  // are saved either way, and every sync runs this pass again).
  void import("@/lib/sync")
    .then((sync) => sync.migrateLegacyRows())
    .catch(() => undefined);

  return { error: null };
}

/**
 * Open the tasks from before a "start over" with the old password, a backup
 * code or recovery phrase, or an old recovery key. They are re-encrypted
 * under the current key as they sync.
 */
export async function openOlderTasks(input: string, keyring: Keyring): Promise<{ error: string | null }> {
  const fetched = await fetchMaterial();
  const old = fetched.material?.old;
  const text = input.trim();

  if (!old || !text) {
    return { error: "Enter your old password, a backup code or your old recovery key." };
  }

  const candidates: (() => Promise<KeyPackage>)[] = [];

  if (old.salt && old.wrapped) {
    candidates.push(async () => (await openAccountMaterial(text, { salt: old.salt!, wrapped: old.wrapped! })).pkg);
  }

  if (old.salt && old.recovery) {
    candidates.push(async () => (await openWithRecoveryCode(text, { salt: old.salt!, recovery: old.recovery! })).pkg);
  }

  const secret = parseRecoveryKey(text);

  if (secret && keyring.status === "ok") {
    for (const wrap of keyring.oldWraps.filter((item) => item.kind === "recovery")) {
      candidates.push(() => unlockWithSecret(secret, "recovery", wrap.wrapped));
    }
  }

  let opened: KeyPackage | null = null;

  for (const attempt of candidates) {
    try {
      opened = await attempt();
      break;
    } catch {
      // try the next way in
    }
  }

  if (!opened) {
    return { error: "That doesn't open the older keys. Try another password or code." };
  }

  return keepOlderKeys(opened, old);
}

/** The same with a passkey from before the "start over". */
export async function openOlderTasksWithPasskey(keyring: Keyring): Promise<{ error: string | null }> {
  if (keyring.status !== "ok") {
    return { error: "Could not reach your account. Check your connection." };
  }

  const pkg = await openWithPasskey(keyring.oldWraps.filter((wrap) => wrap.kind === "passkey"));
  const old = (await fetchMaterial()).material?.old ?? {
    salt: null,
    wrapped: null,
    recovery: null,
    pub: null,
    org_wrapped: null,
    org_grant: null,
  };

  return keepOlderKeys(pkg, old);
}

/**
 * Password-era backup codes (all stored wrapped blobs are tried) or a legacy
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
    throw new Error("Enter a valid recovery key or backup code.");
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
