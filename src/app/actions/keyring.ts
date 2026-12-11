"use server";

/**
 * End-to-end encrypted keyring. Everything stored here is public (identity
 * keys) or locked (passkey and recovery-key wraps, device-request answers,
 * organization-key grants) — the server cannot open any of it. All reads and
 * writes go through the signed-in user's own session, so row-level security
 * applies and the desktop app needs no service-role key.
 */
import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;
const SEALED = /^v1\.[A-Za-z0-9+/]+={0,2}\.[A-Za-z0-9+/]+={0,2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_LIFETIME_MS = 10 * 60_000;

function isB64(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max && B64.test(value);
}

function isSealed(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && SEALED.test(value);
}

function cleanLabel(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 80) : "";
}

function readMeta(metadata: Record<string, unknown> | null | undefined) {
  const meta = (metadata ?? {}) as Record<string, unknown>;
  const str = (key: string): string | null => {
    const value = meta[key];
    return typeof value === "string" && value.length > 0 ? value : null;
  };

  return {
    pub: str("crypto_pub"),
    salt: str("crypto_salt"),
    wrapped: str("crypto_wrapped"),
    recovery: str("crypto_recovery"),
    archived: Boolean(str("crypto_old_wrapped") || str("crypto_old_recovery") || str("crypto_old_org_grant")),
  };
}

/** Any trace of keys from before passkeys: such an account is never "new". */
function hasPasswordEraKeys(meta: ReturnType<typeof readMeta>): boolean {
  return Boolean(meta.pub || meta.wrapped || meta.salt || meta.recovery);
}

async function session() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return { supabase, user };
}

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>;

/** The account's current public key: the identity table first, then metadata. */
async function currentPub(supabase: Supabase, userId: string, metaPub: string | null) {
  const { data, error } = await supabase
    .from("identity_keys")
    .select("pub")
    .eq("user_id", userId)
    .maybeSingle<{ pub: string }>();

  if (error) {
    return { error };
  }

  return { pub: data?.pub ?? metaPub };
}

/* ----------------------------------------------------------------- keyring */

export interface KeyWrap {
  id: string;
  kind: "passkey" | "recovery";
  label: string;
  credential_id: string | null;
  prf_salt: string | null;
  pub: string;
  wrapped: string;
  created_at: string;
}

export type Keyring =
  | {
      status: "ok";
      /** null: this account has no keys yet. */
      pub: string | null;
      salt: string | null;
      /** A password-wrapped package from before passkeys (opens with the old password). */
      legacy: boolean;
      /** Backup-code blobs from before passkeys. */
      recovery: string | null;
      wraps: KeyWrap[];
      /** No keys of any kind, from any era: the first device creates them. */
      fresh: boolean;
      /** Keys from before a "start over" are kept and can still open old tasks. */
      archived: boolean;
      /** Passkey / recovery-key wraps of keys from before a "start over". */
      oldWraps: KeyWrap[];
      /** The key tables are missing: only password-era unlocking works. */
      limited?: boolean;
    }
  | { status: "unavailable" };

/** Everything a device needs to open the account's keys — all of it locked. */
export async function getKeyring(): Promise<Keyring> {
  try {
    const { supabase, user } = await session();

    if (!user) {
      return { status: "unavailable" };
    }

    const meta = readMeta(user.user_metadata);
    const [identity, wraps] = await Promise.all([
      currentPub(supabase, user.id, meta.pub),
      supabase
        .from("key_wraps")
        .select("id,kind,label,credential_id,prf_salt,pub,wrapped,created_at")
        .eq("user_id", user.id)
        .order("created_at")
        .returns<KeyWrap[]>(),
    ]);

    if ("error" in identity || wraps.error) {
      // The key tables are not there yet: password-era accounts still open
      // the old way; nothing else can be decided.
      return meta.wrapped
        ? {
            status: "ok",
            pub: meta.pub,
            salt: meta.salt,
            legacy: true,
            recovery: meta.recovery,
            wraps: [],
            fresh: false,
            archived: meta.archived,
            oldWraps: [],
            limited: true,
          }
        : { status: "unavailable" };
    }

    const all = wraps.data ?? [];

    return {
      status: "ok",
      pub: identity.pub,
      salt: meta.salt,
      legacy: Boolean(meta.wrapped),
      recovery: meta.recovery,
      wraps: all.filter((wrap) => wrap.pub === identity.pub),
      fresh: !identity.pub && !hasPasswordEraKeys(meta) && all.length === 0,
      archived: meta.archived,
      oldWraps: all.filter((wrap) => wrap.pub !== identity.pub),
    };
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * A brand-new account registers the public key its first device generated.
 * Refused when the account already has keys (another device got there
 * first) — that device's keys must then be approved over.
 */
export async function claimIdentity(input: {
  pub: string;
  salt: string;
}): Promise<{ error: string | null; exists?: boolean }> {
  if (!isB64(input.pub, 128) || !isB64(input.salt, 64)) {
    return { error: "Invalid key." };
  }

  const { supabase, user } = await session();

  if (!user) {
    return { error: "Sign in first." };
  }

  const meta = readMeta(user.user_metadata);

  // Never over an account that has (or had) keys: replacing its salt alone
  // would stop its backup codes from working.
  if (hasPasswordEraKeys(meta) || meta.archived) {
    return { error: "This account already has keys.", exists: true };
  }

  const { error } = await supabase.from("identity_keys").insert({ user_id: user.id, pub: input.pub });

  if (error) {
    return error.code === "23505"
      ? { error: "This account already has keys.", exists: true }
      : { error: error.message };
  }

  const { error: metaError } = await supabase.auth.updateUser({
    data: { crypto_pub: input.pub, crypto_salt: input.salt },
  });

  return { error: metaError?.message ?? null };
}

/** Accounts from before passkeys: publish the public key teammates grant to. */
export async function publishIdentity(pub: string): Promise<{ error: string | null }> {
  if (!isB64(pub, 128)) {
    return { error: "Invalid key." };
  }

  const { supabase, user } = await session();

  if (!user) {
    return { error: "Sign in first." };
  }

  const meta = readMeta(user.user_metadata);

  if (meta.pub && meta.pub !== pub) {
    return { error: "These keys belong to an older setup of this account." };
  }

  if (!meta.pub && !meta.wrapped) {
    return { error: "This account has no keys to publish." };
  }

  const { error } = await supabase.from("identity_keys").insert({ user_id: user.id, pub });

  if (error && error.code !== "23505") {
    return { error: error.message };
  }

  if (error) {
    const stored = await currentPub(supabase, user.id, meta.pub);

    if ("error" in stored || stored.pub !== pub) {
      return { error: "These keys belong to an older setup of this account." };
    }
  }

  if (!meta.pub) {
    await supabase.auth.updateUser({ data: { crypto_pub: pub } });
  }

  return { error: null };
}

/** Store a passkey- or recovery-key-locked copy of the package. */
export async function addKeyWrap(input: {
  kind: "passkey" | "recovery";
  label: string;
  credentialId?: string;
  prfSalt?: string;
  wrapped: string;
  pub: string;
}): Promise<{ error: string | null; id?: string }> {
  const passkey = input.kind === "passkey";

  if (
    (input.kind !== "passkey" && input.kind !== "recovery") ||
    !isB64(input.wrapped, 4096) ||
    !isB64(input.pub, 128) ||
    (passkey &&
      (typeof input.credentialId !== "string" ||
        input.credentialId.length > 512 ||
        !B64URL.test(input.credentialId) ||
        !isB64(input.prfSalt, 64)))
  ) {
    return { error: "Invalid key." };
  }

  const { supabase, user } = await session();

  if (!user) {
    return { error: "Sign in first." };
  }

  const stored = await currentPub(supabase, user.id, readMeta(user.user_metadata).pub);

  if ("error" in stored || stored.pub !== input.pub) {
    return { error: "Your keys changed on another device. Reload the page and try again." };
  }

  if (!passkey) {
    // One recovery key at a time: a new one replaces the old.
    await supabase.from("key_wraps").delete().eq("user_id", user.id).eq("kind", "recovery");
  }

  const { data, error } = await supabase
    .from("key_wraps")
    .insert({
      user_id: user.id,
      kind: input.kind,
      label: cleanLabel(input.label) || (passkey ? "Passkey" : "Recovery key"),
      credential_id: passkey ? input.credentialId : null,
      prf_salt: passkey ? input.prfSalt : null,
      pub: input.pub,
      wrapped: input.wrapped,
    })
    .select("id")
    .single<{ id: string }>();

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/account");
  return { error: null, id: data.id };
}

export async function removeKeyWrap(id: string): Promise<{ error: string | null }> {
  if (!UUID.test(id)) {
    return { error: "Invalid key." };
  }

  const { supabase, user } = await session();

  if (!user) {
    return { error: "Sign in first." };
  }

  const { error } = await supabase.from("key_wraps").delete().eq("id", id).eq("user_id", user.id);

  revalidatePath("/account");
  return { error: error?.message ?? null };
}

/**
 * Start over with new keys (every way into the old ones is lost). Old
 * passkey wraps, backup codes, grants and requests are dropped; teammates
 * grant the organization key to the new public key again.
 */
export async function resetIdentity(input: { pub: string; salt: string }): Promise<{ error: string | null }> {
  if (!isB64(input.pub, 128) || !isB64(input.salt, 64)) {
    return { error: "Invalid key." };
  }

  const current = await getCurrentUser();

  if (!current) {
    return { error: "Sign in first." };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Sign in first." };
  }

  const raw = (user.user_metadata ?? {}) as Record<string, unknown>;
  const has = (key: string) => typeof raw[key] === "string" && (raw[key] as string).length > 0;
  const { data: ownGrants } = await supabase
    .from("organization_key_grants")
    .select("grant_blob")
    .eq("user_id", current.id)
    .limit(1);

  // Passkey and recovery-key wraps of the old keys stay (getKeyring hides
  // them); only the grant (it blocks a new one) and pending requests go.
  const results = await Promise.all([
    supabase.from("organization_key_grants").delete().eq("user_id", current.id),
    supabase.from("key_requests").delete().eq("user_id", current.id),
    supabase
      .from("identity_keys")
      .upsert({ user_id: current.id, pub: input.pub, updated_at: new Date().toISOString() }),
  ]);
  const failed = results.find((result) => result.error);

  if (failed?.error) {
    return { error: failed.error.message };
  }

  const patch: Record<string, unknown> = {
    crypto_pub: input.pub,
    crypto_salt: input.salt,
    crypto_wrapped: null,
    crypto_recovery: null,
    crypto_org_grant: null,
    // Locked with the old DEK, which is gone.
    crypto_previous: null,
  };

  // Nothing is ever deleted: the password-era keys (and the team key copies
  // they open) move aside, so the old password, a backup code or the recovery
  // phrase can still open the old tasks later. The first archive is kept —
  // it is the one with the password-era keys.
  if (!has("crypto_old_wrapped") && !has("crypto_old_recovery")) {
    if (has("crypto_wrapped") || has("crypto_recovery")) {
      patch.crypto_old_salt = raw.crypto_salt ?? null;
      patch.crypto_old_wrapped = raw.crypto_wrapped ?? null;
      patch.crypto_old_recovery = raw.crypto_recovery ?? null;
      patch.crypto_old_pub = raw.crypto_pub ?? null;
    }
  }

  if (!has("crypto_old_org_grant")) {
    const grant = (ownGrants as { grant_blob: string }[] | null)?.[0]?.grant_blob ?? raw.crypto_org_grant;

    if (typeof grant === "string" && grant) {
      patch.crypto_old_org_grant = grant;
    }
  }

  // An owner's own wrap cannot be opened any more. With teammates, keep it:
  // they hold the key (as a grant, or a password-era copy) and one of them
  // grants it back — minting a new key would split the team. A solo owner's
  // key is simply lost, and a new one is made.
  if (current.isOwner && current.organization) {
    const orgId = current.organization.id;
    const [grants, teammates] = await Promise.all([
      supabase.from("organization_key_grants").select("user_id").eq("organization_id", orgId).limit(1),
      supabase
        .from("organization_members")
        .select("user_id")
        .eq("organization_id", orgId)
        .neq("user_id", current.id)
        .limit(1),
    ]);

    if (!grants.error && !teammates.error && !grants.data?.length && !teammates.data?.length) {
      if (has("crypto_org_wrapped") && !has("crypto_old_org_wrapped")) {
        patch.crypto_old_org_wrapped = raw.crypto_org_wrapped;
      }
      patch.crypto_org_wrapped = null;
    }
  }

  const { error } = await supabase.auth.updateUser({ data: patch });

  revalidatePath("/", "layout");
  return { error: error?.message ?? null };
}

/**
 * Password-era accounts: keep the password-locked copy of the keys locked
 * with the account's current password (after a change or a reset), so
 * signing in with the password keeps opening the tasks on new devices. The
 * copy is made on the device; the server only checks that the password
 * really is the account's password and that the copy is of its own keys.
 */
export async function savePasswordCopy(input: {
  password: string;
  wrapped: string;
  pub: string;
}): Promise<{ error: string | null }> {
  if (
    typeof input.password !== "string" ||
    input.password.length === 0 ||
    input.password.length > 200 ||
    !isB64(input.wrapped, 4096) ||
    !isB64(input.pub, 128)
  ) {
    return { error: "Invalid key." };
  }

  const { supabase, user } = await session();

  if (!user?.email) {
    return { error: "Sign in first." };
  }

  const meta = readMeta(user.user_metadata);

  if (!meta.wrapped) {
    return { error: "This account has no password-locked keys." };
  }

  if (meta.pub && meta.pub !== input.pub) {
    return { error: "These keys belong to an older setup of this account." };
  }

  const stored = await currentPub(supabase, user.id, meta.pub);

  if (!("error" in stored) && stored.pub && stored.pub !== input.pub) {
    return { error: "These keys belong to an older setup of this account." };
  }

  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: user.email,
    password: input.password,
  });

  if (verifyError) {
    return { error: "That is not this account's password." };
  }

  const { error } = await supabase.auth.updateUser({ data: { crypto_wrapped: input.wrapped } });

  return { error: error?.message ?? null };
}

/** Content keys recovered from before a "start over", locked with the current DEK. */
export async function savePreviousKeys(input: { blob: string; pub: string }): Promise<{ error: string | null }> {
  if (!isB64(input.blob, 8192) || !isB64(input.pub, 128)) {
    return { error: "Invalid key." };
  }

  const { supabase, user } = await session();

  if (!user) {
    return { error: "Sign in first." };
  }

  const stored = await currentPub(supabase, user.id, readMeta(user.user_metadata).pub);

  if ("error" in stored || stored.pub !== input.pub) {
    return { error: "Your keys changed on another device. Reload the page and try again." };
  }

  const { error } = await supabase.auth.updateUser({ data: { crypto_previous: input.blob } });

  return { error: error?.message ?? null };
}

/* -------------------------------------------------------- device approval */

export interface KeyRequest {
  id: string;
  device_pub: string;
  label: string;
  created_at: string;
}

function freshSince(): string {
  return new Date(Date.now() - REQUEST_LIFETIME_MS).toISOString();
}

/** A new device asks for the keys; the answer will be sealed to devicePub. */
export async function createKeyRequest(input: {
  devicePub: string;
  label: string;
}): Promise<{ id: string | null; error: string | null }> {
  if (!isB64(input.devicePub, 128)) {
    return { id: null, error: "Invalid key." };
  }

  const { supabase, user } = await session();

  if (!user) {
    return { id: null, error: "Sign in first." };
  }

  const { data, error } = await supabase
    .from("key_requests")
    .insert({ user_id: user.id, device_pub: input.devicePub, label: cleanLabel(input.label) })
    .select("id")
    .single<{ id: string }>();

  return error ? { id: null, error: error.message } : { id: data.id, error: null };
}

/** The new device checks whether its request was answered. */
export async function readKeyRequest(
  id: string,
): Promise<{ status: "pending" | "approved" | "gone"; sealed?: string }> {
  if (!UUID.test(id)) {
    return { status: "gone" };
  }

  const { supabase, user } = await session();

  if (!user) {
    return { status: "gone" };
  }

  const { data } = await supabase
    .from("key_requests")
    .select("sealed,created_at")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle<{ sealed: string | null; created_at: string }>();

  if (!data || new Date(data.created_at).getTime() < Date.now() - REQUEST_LIFETIME_MS) {
    return { status: "gone" };
  }

  return data.sealed ? { status: "approved", sealed: data.sealed } : { status: "pending" };
}

/** Signed-in devices look for new devices waiting for approval. */
export async function listKeyRequests(): Promise<KeyRequest[]> {
  try {
    const { supabase, user } = await session();

    if (!user) {
      return [];
    }

    await supabase.from("key_requests").delete().eq("user_id", user.id).lt("created_at", freshSince());

    const { data } = await supabase
      .from("key_requests")
      .select("id,device_pub,label,created_at")
      .eq("user_id", user.id)
      .is("sealed", null)
      .gte("created_at", freshSince())
      .order("created_at")
      .returns<KeyRequest[]>();

    return data ?? [];
  } catch {
    return [];
  }
}

export async function approveKeyRequest(id: string, sealed: string): Promise<{ error: string | null }> {
  if (!UUID.test(id) || !isSealed(sealed, 4096)) {
    return { error: "Invalid request." };
  }

  const { supabase, user } = await session();

  if (!user) {
    return { error: "Sign in first." };
  }

  const { error } = await supabase
    .from("key_requests")
    .update({ sealed })
    .eq("id", id)
    .eq("user_id", user.id)
    .is("sealed", null);

  return { error: error?.message ?? null };
}

export async function deleteKeyRequest(id: string): Promise<void> {
  if (!UUID.test(id)) {
    return;
  }

  const { supabase, user } = await session();

  if (user) {
    await supabase.from("key_requests").delete().eq("id", id).eq("user_id", user.id);
  }
}

/* ------------------------------------------------------ organization key */

export type OrgKeyState =
  | {
      status: "ok";
      orgId: string;
      /** The organization key locked to my public key, if someone granted it. */
      myGrant: string | null;
      /** Whether anyone in the organization holds a grant (the key exists). */
      anyGrant: boolean;
    }
  | { status: "none" }
  | { status: "unavailable" };

export async function getOrgKeyState(): Promise<OrgKeyState> {
  try {
    const current = await getCurrentUser();

    if (!current?.organization) {
      return { status: "none" };
    }

    const supabase = await createServerSupabaseClient();
    const orgId = current.organization.id;
    const [mine, any] = await Promise.all([
      supabase
        .from("organization_key_grants")
        .select("grant_blob")
        .eq("organization_id", orgId)
        .eq("user_id", current.id)
        .maybeSingle<{ grant_blob: string }>(),
      supabase.from("organization_key_grants").select("user_id").eq("organization_id", orgId).limit(1),
    ]);

    if (mine.error || any.error) {
      return { status: "unavailable" };
    }

    return {
      status: "ok",
      orgId,
      myGrant: mine.data?.grant_blob ?? null,
      anyGrant: Boolean(any.data?.length),
    };
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * Every team key granted to me, one per team I belong to. Opening them lets
 * this device read tasks from all of my teams, not just the active one.
 */
export async function listMyOrgKeyGrants(): Promise<{ organizationId: string; grant: string }[]> {
  try {
    const current = await getCurrentUser();

    if (!current) {
      return [];
    }

    const { data, error } = await (await createServerSupabaseClient())
      .from("organization_key_grants")
      .select("organization_id,grant_blob")
      .eq("user_id", current.id);

    if (error) {
      return [];
    }

    return (data ?? []).map((row: { organization_id: string; grant_blob: string }) => ({
      organizationId: row.organization_id,
      grant: row.grant_blob,
    }));
  } catch {
    return [];
  }
}

/**
 * Grant a team's key (locked to their public key) to a member, or the owner
 * to themself. Defaults to the active team; row level security checks that
 * both people belong to the team.
 */
export async function addOrgKeyGrant(input: {
  userId: string;
  grant: string;
  organizationId?: string;
}): Promise<{ error: string | null }> {
  if (
    !UUID.test(input.userId) ||
    !isSealed(input.grant, 2048) ||
    (input.organizationId !== undefined && !UUID.test(input.organizationId))
  ) {
    return { error: "Invalid grant." };
  }

  const current = await getCurrentUser();
  const organizationId = input.organizationId ?? current?.organization?.id;

  if (!current || !organizationId) {
    return { error: "You are not in an organization." };
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.from("organization_key_grants").insert({
    organization_id: organizationId,
    user_id: input.userId,
    grant_blob: input.grant,
    granted_by: current.id,
  });

  // 23505: someone already granted them — nothing to do.
  return { error: error && error.code !== "23505" ? error.message : null };
}

/** Teammates (of the active team, or of the given one) who have a public key but no grant yet. */
export async function listMembersNeedingOrgKey(organizationId?: string): Promise<{ id: string; pub: string }[]> {
  try {
    const current = await getCurrentUser();
    const orgId = organizationId ?? current?.organization?.id;

    if (!current || !orgId || !UUID.test(orgId)) {
      return [];
    }

    const supabase = await createServerSupabaseClient();
    // Row level security only shows memberships of teams the caller is on.
    const { data: members } = await supabase
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", orgId)
      .neq("user_id", current.id);
    const ids = (members ?? []).map((member: { user_id: string }) => member.user_id);

    if (ids.length === 0) {
      return [];
    }

    const [identities, grants] = await Promise.all([
      supabase.from("identity_keys").select("user_id,pub").in("user_id", ids),
      supabase.from("organization_key_grants").select("user_id").eq("organization_id", orgId),
    ]);

    if (identities.error || grants.error) {
      return [];
    }

    const granted = new Set((grants.data ?? []).map((row: { user_id: string }) => row.user_id));

    return (identities.data ?? [])
      .filter((row: { user_id: string; pub: string }) => !granted.has(row.user_id))
      .map((row: { user_id: string; pub: string }) => ({ id: row.user_id, pub: row.pub }));
  } catch {
    return [];
  }
}
