import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createAccountMaterial,
  createOrgKey,
  decryptJson,
  deriveBackupCodeKek,
  encryptField,
  encryptJson,
  grantOrgKey,
  keepUnreadable,
  openAccountMaterial,
  openOrgGrant,
  UNREADABLE,
  decryptField,
} from "@/lib/crypto";
import {
  approvalCode,
  createKeyPackage,
  isKeyPackage,
  isRawAesKey,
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

/* ------------------------------------------------ a fake Supabase backend */

type Row = Record<string, unknown>;

interface Account {
  id: string;
  user_metadata: Record<string, unknown>;
  isOwner: boolean;
  organization: { id: string } | null;
}

const db: Record<string, Row[]> = {};
const UNIQUE: Record<string, string[]> = {
  identity_keys: ["user_id"],
  organization_key_grants: ["organization_id", "user_id"],
};
const fake = { user: null as Account | null, missing: new Set<string>(), password: "correct horse battery" };

class Query implements PromiseLike<{ data: unknown; error: unknown }> {
  private filters: ((row: Row) => boolean)[] = [];
  private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private payload: Row = {};
  private returning = false;
  private limitN: number | null = null;
  private orderKey: string | null = null;

  constructor(private table: string) {}

  select() {
    if (this.op !== "select") this.returning = true;
    return this;
  }
  insert(row: Row) {
    this.op = "insert";
    this.payload = row;
    return this;
  }
  upsert(row: Row) {
    this.op = "upsert";
    this.payload = row;
    return this;
  }
  update(patch: Row) {
    this.op = "update";
    this.payload = patch;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  neq(column: string, value: unknown) {
    this.filters.push((row) => row[column] !== value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  is(column: string, value: unknown) {
    this.filters.push((row) => (row[column] ?? null) === value);
    return this;
  }
  lt(column: string, value: string) {
    this.filters.push((row) => String(row[column]) < value);
    return this;
  }
  gte(column: string, value: string) {
    this.filters.push((row) => String(row[column]) >= value);
    return this;
  }
  order(column: string) {
    this.orderKey = column;
    return this;
  }
  limit(count: number) {
    this.limitN = count;
    return this;
  }
  returns() {
    return this;
  }
  async maybeSingle() {
    const { data, error } = await this.run();
    return { data: Array.isArray(data) ? (data[0] ?? null) : data, error };
  }
  async single() {
    const { data, error } = await this.maybeSingle();
    return data ? { data, error } : { data: null, error: error ?? { code: "PGRST116", message: "no rows" } };
  }
  then<A = { data: unknown; error: unknown }, B = never>(
    resolve?: ((value: { data: unknown; error: unknown }) => A | PromiseLike<A>) | null,
    reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return this.run().then(resolve, reject);
  }

  private async run(): Promise<{ data: unknown; error: unknown }> {
    if (fake.missing.has(this.table)) {
      return { data: null, error: { code: "42P01", message: `relation "${this.table}" does not exist` } };
    }

    const rows = (db[this.table] ??= []);
    const matches = () => rows.filter((row) => this.filters.every((test) => test(row)));
    const unique = UNIQUE[this.table];
    const clash = (row: Row) => unique && rows.find((other) => unique.every((key) => other[key] === row[key]));

    if (this.op === "select") {
      let found = matches().map((row) => ({ ...row }));
      if (this.orderKey) found.sort((a, b) => String(a[this.orderKey!]).localeCompare(String(b[this.orderKey!])));
      if (this.limitN !== null) found = found.slice(0, this.limitN);
      return { data: found, error: null };
    }

    if (this.op === "insert" || this.op === "upsert") {
      const row: Row = {
        id: randomUUID(),
        created_at: new Date().toISOString(),
        ...(this.table === "key_wraps" || this.table === "key_requests" ? { user_id: fake.user?.id } : {}),
        ...this.payload,
      };
      const existing = clash(row);

      if (existing && this.op === "upsert") {
        Object.assign(existing, this.payload);
        return { data: this.returning ? [existing] : null, error: null };
      }

      if (existing) {
        return { data: null, error: { code: "23505", message: "duplicate key value" } };
      }

      rows.push(row);
      return { data: this.returning ? [{ ...row }] : null, error: null };
    }

    if (this.op === "update") {
      for (const row of matches()) Object.assign(row, this.payload);
      return { data: null, error: null };
    }

    const gone = new Set(matches());
    db[this.table] = rows.filter((row) => !gone.has(row));
    return { data: null, error: null };
  }
}

function client() {
  return {
    auth: {
      getUser: async () => ({
        data: { user: fake.user ? { ...fake.user, email: "person@example.com", identities: [] } : null },
      }),
      signInWithPassword: async ({ password }: { email: string; password: string }) =>
        password === fake.password ? { error: null } : { error: { message: "Invalid login credentials" } },
      updateUser: async ({ data }: { data: Record<string, unknown> }) => {
        if (fake.user) {
          const merged = { ...fake.user.user_metadata, ...data };
          for (const [key, value] of Object.entries(merged)) if (value === null) delete merged[key];
          fake.user.user_metadata = merged;
        }
        return { error: null };
      },
    },
    from: (table: string) => new Query(table),
  };
}

const meta = new Map<string, unknown>();

vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => client() }));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => fake.user,
  requireUser: async () => fake.user,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/localdb", () => ({
  getMeta: async (key: string) => meta.get(key),
  setMeta: async (key: string, value: unknown) => void meta.set(key, value),
  deleteMeta: async (key: string) => void meta.delete(key),
}));

function account(overrides: Partial<Account> = {}): Account {
  return { id: randomUUID(), user_metadata: {}, isOwner: false, organization: null, ...overrides };
}

/** A different device: no keys in memory or in its local store. */
async function newDevice() {
  const keys = await import("@/lib/keys");
  keys.clearKeys();
  meta.clear();
}

/** Let fire-and-forget follow-ups (device copies, grants) finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(async () => {
  for (const table of Object.keys(db)) delete db[table];
  fake.missing.clear();
  fake.password = "correct horse battery";
  fake.user = account();
  await newDevice();
});

/* ------------------------------------------------------------- primitives */

describe("key packages", () => {
  it("creates a package whose public key matches its private key", async () => {
    const created = await createKeyPackage();

    expect(isKeyPackage(created.pkg)).toBe(true);
    expect(await publicKeyOf(created.pkg.priv)).toBe(created.pub);
  });

  it("derives the same public key as packages from the password era", async () => {
    const legacy = await createAccountMaterial("correct horse battery");

    expect(await publicKeyOf(legacy.pkg.priv)).toBe(legacy.pub);
  });

  it("rejects malformed packages and keys", async () => {
    const { pkg } = await createKeyPackage();

    expect(isKeyPackage({ ...pkg, v: 2 })).toBe(false);
    expect(isKeyPackage({ ...pkg, dek: "c2hvcnQ=" })).toBe(false);
    expect(isKeyPackage({ ...pkg, priv: "not base64!" })).toBe(false);
    expect(isKeyPackage(null)).toBe(false);
    expect(isRawAesKey(pkg.dek)).toBe(true);
    expect(isRawAesKey("c2hvcnQ=")).toBe(false);
  });
});

describe("locking with a passkey or recovery secret", () => {
  it("opens only with the same secret and purpose", async () => {
    const { pkg } = await createKeyPackage();
    const secret = crypto.getRandomValues(new Uint8Array(32));
    const wrapped = await lockWithSecret(secret, "passkey", pkg);

    expect(await unlockWithSecret(secret, "passkey", wrapped)).toEqual(pkg);
    await expect(unlockWithSecret(secret, "recovery", wrapped)).rejects.toThrow();
    await expect(
      unlockWithSecret(crypto.getRandomValues(new Uint8Array(32)), "passkey", wrapped),
    ).rejects.toThrow();
  });
});

describe("sealing to a new device", () => {
  it("opens only on the device that asked", async () => {
    const { pkg } = await createKeyPackage();
    const device = await newDeviceKeyPair();
    const stranger = await newDeviceKeyPair();
    const sealed = await sealPackage(device.pub, pkg);

    expect(sealed.startsWith("v1.")).toBe(true);
    expect(await openSealedPackage(device.priv, sealed)).toEqual(pkg);
    await expect(openSealedPackage(stranger.priv, sealed)).rejects.toThrow();
  });

  it("shows the same six digits on both devices, different per request", async () => {
    const one = await newDeviceKeyPair();
    const two = await newDeviceKeyPair();
    const code = await approvalCode(one.pub);

    expect(code).toMatch(/^\d{3} \d{3}$/);
    expect(await approvalCode(one.pub)).toBe(code);
    expect(await approvalCode(two.pub)).not.toBe(code);
  });
});

describe("recovery keys", () => {
  it("reads back what it shows, forgiving case, dashes and look-alike letters", () => {
    const { display, secret } = newRecoveryKey();

    expect(display).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(parseRecoveryKey(display)).toEqual(secret);
    expect(parseRecoveryKey(display.toLowerCase().replace(/-/g, " "))).toEqual(secret);
    expect(parseRecoveryKey(display.replace(/0/g, "O").replace(/1/g, "I"))).toEqual(secret);
    expect(parseRecoveryKey("not a key")).toBeNull();
    expect(parseRecoveryKey(display.slice(0, 20))).toBeNull();
  });
});

describe("organization grants", () => {
  it("hand the same key to a teammate's public key", async () => {
    const member = await createKeyPackage();
    const { key } = await (await import("@/lib/crypto")).createOrgKey((await openPackage(member.pkg)).dek);
    const opened = await openOrgGrant((await openPackage(member.pkg)).priv, await grantOrgKey(member.pub, key));
    const secret = await encryptJson(key, { title: "Ship it" });

    expect(await decryptJson(opened, secret)).toEqual({ title: "Ship it" });
  });
});

/* ------------------------------------------------------- server actions */

describe("keyring actions", () => {
  it("treat an account without keys as new, and let exactly one device claim it", async () => {
    const actions = await import("@/app/actions/keyring");
    const first = await createKeyPackage();
    const second = await createKeyPackage();

    expect(await actions.getKeyring()).toMatchObject({
      status: "ok",
      pub: null,
      legacy: false,
      wraps: [],
      fresh: true,
      archived: false,
    });
    expect(await actions.claimIdentity({ pub: first.pub, salt: first.salt })).toEqual({ error: null });
    expect((await actions.claimIdentity({ pub: second.pub, salt: second.salt })).exists).toBe(true);

    const keyring = await actions.getKeyring();
    expect(keyring.status === "ok" && keyring.pub).toBe(first.pub);
  });

  it("never claim over a password-era account", async () => {
    const legacy = await createAccountMaterial("correct horse battery");
    fake.user!.user_metadata = { crypto_salt: legacy.salt, crypto_wrapped: legacy.wrapped, crypto_pub: legacy.pub };
    const actions = await import("@/app/actions/keyring");
    const other = await createKeyPackage();

    expect((await actions.claimIdentity({ pub: other.pub, salt: other.salt })).exists).toBe(true);
    expect((await actions.publishIdentity(other.pub)).error).not.toBeNull();
    expect(await actions.publishIdentity(legacy.pub)).toEqual({ error: null });
    expect(await actions.publishIdentity(legacy.pub)).toEqual({ error: null });
    expect(db.identity_keys).toHaveLength(1);
  });

  it("store only wraps for the current keys, and one recovery key at a time", async () => {
    const actions = await import("@/app/actions/keyring");
    const keys = await createKeyPackage();
    const other = await createKeyPackage();
    await actions.claimIdentity({ pub: keys.pub, salt: keys.salt });
    const wrapped = await lockWithSecret(newRecoveryKey().secret, "recovery", keys.pkg);

    expect((await actions.addKeyWrap({ kind: "recovery", label: "", wrapped, pub: other.pub })).error).not.toBeNull();
    expect((await actions.addKeyWrap({ kind: "passkey", label: "", wrapped, pub: keys.pub })).error).toBe("Invalid key.");
    expect((await actions.addKeyWrap({ kind: "recovery", label: "", wrapped, pub: keys.pub })).error).toBeNull();
    expect((await actions.addKeyWrap({ kind: "recovery", label: "", wrapped, pub: keys.pub })).error).toBeNull();

    const keyring = await actions.getKeyring();
    expect(keyring.status === "ok" && keyring.wraps.map((wrap) => wrap.kind)).toEqual(["recovery"]);
  });

  it("answer a device request once, and forget it after ten minutes", async () => {
    const actions = await import("@/app/actions/keyring");
    const keys = await createKeyPackage();
    const device = await newDeviceKeyPair();
    const { id } = await actions.createKeyRequest({ devicePub: device.pub, label: "Firefox on Linux" });

    expect((await actions.listKeyRequests()).map((request) => request.label)).toEqual(["Firefox on Linux"]);
    expect(await actions.readKeyRequest(id!)).toEqual({ status: "pending" });

    const sealed = await sealPackage(device.pub, keys.pkg);
    await actions.approveKeyRequest(id!, sealed);
    await actions.approveKeyRequest(id!, await sealPackage(device.pub, (await createKeyPackage()).pkg));

    const answer = await actions.readKeyRequest(id!);
    expect(answer.status).toBe("approved");
    expect(await openSealedPackage(device.priv, answer.sealed!)).toEqual(keys.pkg);
    expect(await actions.listKeyRequests()).toEqual([]);

    db.key_requests[0].created_at = new Date(Date.now() - 11 * 60_000).toISOString();
    expect(await actions.readKeyRequest(id!)).toEqual({ status: "gone" });
  });

  it("report the key tables as unavailable instead of treating the account as new", async () => {
    fake.missing.add("identity_keys");
    const actions = await import("@/app/actions/keyring");

    expect(await actions.getKeyring()).toEqual({ status: "unavailable" });
  });
});

/* -------------------------------------------------- the device lifecycle */

describe("opening tasks on devices", () => {
  const ctxFor = (user: Account) => ({
    isOwner: user.isOwner,
    inOrg: Boolean(user.organization),
    orgId: user.organization?.id ?? null,
    userId: user.id,
  });

  it("creates keys on the first device, then opens them elsewhere with the recovery key", async () => {
    const keys = await import("@/lib/keys");
    const ctx = ctxFor(fake.user!);

    expect(await keys.createAccountKeys(ctx)).toEqual({ error: null });
    const contentKey = keys.contentKey()!;
    const secret = await encryptJson(contentKey, { title: "Write the launch post" });
    const created = await keys.createRecoveryKey();
    expect(created.error).toBeNull();
    await settle();

    await newDevice();
    expect(await keys.restoreFromDevice(ctx)).toBe(false);

    const keyring = await keys.loadKeyring();
    expect((await keys.unlockWithRecovery("AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA", keyring, ctx)).error).not.toBeNull();
    expect(await keys.unlockWithRecovery(created.key!.toLowerCase(), keyring, ctx)).toEqual({ error: null });
    expect(await decryptJson(keys.contentKey()!, secret)).toEqual({ title: "Write the launch post" });

    // The device kept its copy: the next start opens silently.
    expect(await keys.restoreFromDevice(ctx)).toBe(true);
  });

  it("approves a new device from one that is open", async () => {
    const keys = await import("@/lib/keys");
    const actions = await import("@/app/actions/keyring");
    const ctx = ctxFor(fake.user!);
    await keys.createAccountKeys(ctx);
    const original = keys.keys()!.pkg;
    await settle();

    const device = await newDeviceKeyPair();
    const { id } = await actions.createKeyRequest({ devicePub: device.pub, label: "Phone" });
    const [request] = await actions.listKeyRequests();

    expect(await keys.approveDevice(request)).toEqual({ error: null });
    const answer = await actions.readKeyRequest(id!);
    expect(await openSealedPackage(device.priv, answer.sealed!)).toEqual(original);
  });

  it("opens a password-era account with its old password and publishes its key", async () => {
    const legacy = await createAccountMaterial("correct horse battery");
    fake.user!.user_metadata = { crypto_salt: legacy.salt, crypto_wrapped: legacy.wrapped, crypto_pub: legacy.pub };
    const keys = await import("@/lib/keys");
    const ctx = ctxFor(fake.user!);

    expect((await keys.unlockWithPassword("wrong password", ctx)).error).not.toBeNull();
    expect(await keys.unlockWithPassword("correct horse battery", ctx)).toEqual({ error: null });
    await keys.publishDeviceIdentity();

    expect(db.identity_keys?.[0]?.pub).toBe(legacy.pub);
  });

  it("shares one organization key: the owner makes it, a teammate is granted it", async () => {
    const keys = await import("@/lib/keys");
    const orgId = randomUUID();
    const owner = account({ isOwner: true, organization: { id: orgId } });
    const member = account({ organization: { id: orgId } });
    db.profiles = [
      { id: owner.id, organization_id: orgId },
      { id: member.id, organization_id: orgId },
    ];
    db.organization_members = [
      { organization_id: orgId, user_id: owner.id },
      { organization_id: orgId, user_id: member.id },
    ];

    fake.user = owner;
    expect(await keys.createAccountKeys(ctxFor(owner))).toEqual({ error: null });
    const orgKey = keys.contentKey()!;
    const secret = await encryptJson(orgKey, { title: "Team task" });
    await settle();
    expect(db.organization_key_grants.map((grant) => grant.user_id)).toEqual([owner.id]);

    // The teammate's first device: keys made, team key not granted yet.
    await newDevice();
    fake.user = member;
    expect(await keys.createAccountKeys(ctxFor(member))).toMatchObject({ waiting: true });

    // The owner's open app hands it over.
    fake.user = owner;
    const [pending] = await (await import("@/app/actions/keyring")).listMembersNeedingOrgKey();
    expect(pending.id).toBe(member.id);
    await (await import("@/app/actions/keyring")).addOrgKeyGrant({
      userId: member.id,
      grant: await grantOrgKey(pending.pub, orgKey),
    });

    fake.user = member;
    expect(await keys.retryOrgKey(ctxFor(member))).toEqual({ error: null });
    expect(await decryptJson(keys.contentKey()!, secret)).toEqual({ title: "Team task" });
  });

  it("opens the keys of every team for someone on several teams", async () => {
    const keys = await import("@/lib/keys");
    const actions = await import("@/app/actions/keyring");
    const teamA = randomUUID();
    const teamB = randomUUID();
    const ownerB = account({ isOwner: true, organization: { id: teamB } });
    // Owns team A (and works in it), and was added to team B as well.
    const member = account({ isOwner: true, organization: { id: teamA } });
    db.organization_members = [
      { organization_id: teamB, user_id: ownerB.id },
      { organization_id: teamA, user_id: member.id },
      { organization_id: teamB, user_id: member.id },
    ];

    fake.user = ownerB;
    expect(await keys.createAccountKeys(ctxFor(ownerB))).toEqual({ error: null });
    const keyB = keys.contentKey()!;
    const secretB = await encryptField(keyB, "Team B task");
    await settle();

    await newDevice();
    fake.user = member;
    expect(await keys.createAccountKeys(ctxFor(member))).toEqual({ error: null });
    await settle();

    // Team B's owner grants their team key to the newcomer.
    fake.user = ownerB;
    const [pending] = await actions.listMembersNeedingOrgKey(teamB);
    expect(pending.id).toBe(member.id);
    await actions.addOrgKeyGrant({
      userId: member.id,
      grant: await grantOrgKey(pending.pub, keyB),
      organizationId: teamB,
    });
    expect(db.organization_key_grants.find((g) => g.user_id === member.id && g.organization_id === teamB)).toBeTruthy();

    // Back in team A, the member's app reads team B's tasks with team B's key.
    fake.user = member;
    expect(await keys.retryOrgKey(ctxFor(member))).toEqual({ error: null });
    await settle();

    expect(keys.activeTeam()).toBe(teamA);
    expect(keys.keyForTeam(teamA)).toBe(keys.contentKey());
    expect(await decryptField(keys.keyForTeam(teamB)!, secretB)).toBe("Team B task");
    expect(keys.readingKeys()).toContain(keys.keyForTeam(teamB));
    // A team whose key never reached this device: no key, so nothing is
    // re-encrypted with the wrong one.
    expect(keys.keyForTeam(randomUUID())).toBeNull();
    expect(keys.keyForTeam(null)).toBe(keys.contentKey());
  });

  it("never makes a second organization key while teammates hold the first", async () => {
    const keys = await import("@/lib/keys");
    const orgId = randomUUID();
    const owner = account({ isOwner: true, organization: { id: orgId } });
    db.organization_key_grants = [
      { organization_id: orgId, user_id: randomUUID(), grant_blob: "v1.AAAA.AAAA", granted_by: owner.id },
    ];

    fake.user = owner;
    expect(await keys.createAccountKeys(ctxFor(owner))).toMatchObject({ waiting: true });
    expect(db.organization_key_grants).toHaveLength(1);
  });

  it("waits for a teammate when the owner's password-era team key can't be opened", async () => {
    const keys = await import("@/lib/keys");
    const lost = await createAccountMaterial("an old password");
    const orgId = randomUUID();
    const owner = account({ isOwner: true, organization: { id: orgId } });
    owner.user_metadata = { crypto_org_wrapped: lost.wrapped };

    fake.user = owner;
    expect(await keys.createAccountKeys(ctxFor(owner))).toMatchObject({ waiting: true });
    expect(db.organization_key_grants ?? []).toHaveLength(0);
  });

  it("publishes a waiting password-era member's key so teammates can grant to it", async () => {
    const keys = await import("@/lib/keys");
    const legacy = await createAccountMaterial("correct horse battery");
    const member = account({ organization: { id: randomUUID() } });
    member.user_metadata = { crypto_salt: legacy.salt, crypto_wrapped: legacy.wrapped, crypto_pub: legacy.pub };

    fake.user = member;
    expect(await keys.unlockWithPassword("correct horse battery", ctxFor(member))).toMatchObject({ waiting: true });
    expect(keys.keys()).toBeNull();
    await keys.publishDeviceIdentity();
    expect(db.identity_keys?.[0]).toMatchObject({ user_id: member.id, pub: legacy.pub });
  });
});

/* -------------------------------------- old accounts never lose their tasks */

describe("password-era accounts", () => {
  const ctxFor = (user: Account) => ({
    isOwner: user.isOwner,
    inOrg: Boolean(user.organization),
    orgId: user.organization?.id ?? null,
    userId: user.id,
  });

  /** An account from before passkeys, with backup codes. */
  async function legacyAccount(password = "correct horse battery") {
    const legacy = await createAccountMaterial(password);
    const code = "abcd2345efgh";
    const backup = await encryptJson(await deriveBackupCodeKek(code, legacy.salt), legacy.pkg);
    fake.user!.user_metadata = {
      crypto_salt: legacy.salt,
      crypto_wrapped: legacy.wrapped,
      crypto_pub: legacy.pub,
      crypto_recovery: JSON.stringify([backup]),
    };
    return { legacy, code };
  }

  it("never writes the unreadable placeholder over real text", async () => {
    const { pkg } = await createKeyPackage();
    const stored = await encryptField((await openPackage(pkg)).dek, "Quarterly plan");

    expect(keepUnreadable(UNREADABLE, stored)).toBe(stored);
    expect(keepUnreadable(` ${UNREADABLE} `, stored)).toBe(stored);
    expect(keepUnreadable("A real edit", stored)).toBeNull();
    expect(keepUnreadable(UNREADABLE, "legacy plaintext")).toBeNull();
  });

  it("are never treated as new, even with only a salt and backup codes", async () => {
    const { legacy } = await legacyAccount();
    fake.user!.user_metadata = { crypto_salt: legacy.salt, crypto_recovery: "[]" };
    const actions = await import("@/app/actions/keyring");
    const other = await createKeyPackage();

    expect((await actions.getKeyring()) as { fresh?: boolean }).toMatchObject({ fresh: false });
    expect((await actions.claimIdentity({ pub: other.pub, salt: other.salt })).exists).toBe(true);
    expect(fake.user!.user_metadata.crypto_salt).toBe(legacy.salt);
  });

  it("keep the password copy locked with the current password after a change", async () => {
    const { legacy, code } = await legacyAccount();
    const keys = await import("@/lib/keys");
    expect(await keys.unlockWithPassword("correct horse battery", ctxFor(fake.user!))).toEqual({ error: null });

    fake.password = "a brand new password";
    expect(await keys.keepPasswordCopyCurrent("a wrong guess")).toBe(false);
    expect(await keys.keepPasswordCopyCurrent("a brand new password", "correct horse battery")).toBe(true);

    const wrapped = fake.user!.user_metadata.crypto_wrapped as string;
    expect((await openAccountMaterial("a brand new password", { salt: legacy.salt, wrapped })).pkg).toEqual(legacy.pkg);
    // Same salt, so the backup codes still open the keys.
    const opened = await keys.openWithRecoveryCode(code, {
      salt: fake.user!.user_metadata.crypto_salt as string,
      recovery: fake.user!.user_metadata.crypto_recovery as string,
    });
    expect(opened.pkg).toEqual(legacy.pkg);
  });

  it("re-lock the copy with the new password on a device that still holds the keys (after a reset)", async () => {
    const { legacy } = await legacyAccount();
    const keys = await import("@/lib/keys");
    await keys.unlockWithPassword("correct horse battery", ctxFor(fake.user!));

    fake.password = "reset to this";
    expect(await keys.keepPasswordCopyCurrent("reset to this")).toBe(true);
    const wrapped = fake.user!.user_metadata.crypto_wrapped as string;
    expect((await openAccountMaterial("reset to this", { salt: legacy.salt, wrapped })).pkg).toEqual(legacy.pkg);
  });

  it("keep everything when starting over, and open the old tasks again later", async () => {
    const { legacy, code } = await legacyAccount();
    const keys = await import("@/lib/keys");
    const ctx = ctxFor(fake.user!);
    const oldTask = await encryptField((await openPackage(legacy.pkg)).dek, "Tax return notes");

    expect(await keys.startFresh(ctx)).toEqual({ error: null });
    const meta = fake.user!.user_metadata;
    expect(meta.crypto_wrapped).toBeUndefined();
    expect(meta.crypto_old_wrapped).toBe(legacy.wrapped);
    expect(meta.crypto_old_salt).toBe(legacy.salt);
    expect(meta.crypto_old_recovery).toBeTruthy();
    expect(await decryptField(keys.contentKey(), oldTask)).toBe(UNREADABLE);

    const keyring = await keys.loadKeyring();
    expect(keyring).toMatchObject({ status: "ok", archived: true, legacy: false });
    expect((await keys.openOlderTasks("not it", keyring)).error).not.toBeNull();
    expect(await keys.openOlderTasks(code, keyring)).toEqual({ error: null });

    const readable = await Promise.all(keys.previousKeys().map((key) => decryptField(key, oldTask)));
    expect(readable).toContain("Tax return notes");

    // Another device of the account gets the recovered keys too.
    const stored = fake.user!.user_metadata.crypto_previous as string;
    const recovered = await decryptJson<{ keys: string[] }>(keys.keys()!.dek, stored);
    expect(recovered.keys).toContain(legacy.pkg.dek);
  });

  it("archive only the first start-over, so the password-era keys are never replaced", async () => {
    const { legacy } = await legacyAccount();
    const keys = await import("@/lib/keys");
    const ctx = ctxFor(fake.user!);

    await keys.startFresh(ctx);
    await keys.startFresh(ctx);
    expect(fake.user!.user_metadata.crypto_old_wrapped).toBe(legacy.wrapped);
  });

  it("use this device's copy even when the account has no public key on file", async () => {
    const { legacy } = await legacyAccount();
    delete fake.user!.user_metadata.crypto_pub;
    const keys = await import("@/lib/keys");
    const ctx = ctxFor(fake.user!);

    meta.set("keys", { salt: legacy.salt, pub: legacy.pub, pkg: legacy.pkg });
    expect(await keys.restoreFromDevice(ctx)).toBe(true);

    keys.clearKeys();
    meta.set("keys", { salt: "c29tZW9uZSBlbHNl", pub: legacy.pub, pkg: legacy.pkg });
    expect(await keys.restoreFromDevice(ctx)).toBe(false);
  });

  it("open a member's team key from the account when the device has no cached copy", async () => {
    const { legacy } = await legacyAccount();
    const owner = await createKeyPackage();
    const { key: orgKey } = await createOrgKey((await openPackage(owner.pkg)).dek);
    const member = fake.user!;
    member.organization = { id: randomUUID() };
    member.user_metadata.crypto_org_grant = await grantOrgKey(legacy.pub, orgKey);
    const keys = await import("@/lib/keys");
    const teamTask = await encryptJson(orgKey, { title: "Team roadmap" });

    meta.set("keys", { salt: legacy.salt, pub: legacy.pub, pkg: legacy.pkg, userId: member.id });
    expect(await keys.restoreFromDevice(ctxFor(member))).toBe(true);
    expect(await decryptJson(keys.contentKey()!, teamTask)).toEqual({ title: "Team roadmap" });
  });

  it("report a team-key problem on a device with the keys instead of asking to open them", async () => {
    const owner = account({ isOwner: true, organization: { id: randomUUID() } });
    fake.user = owner;
    const keys = await import("@/lib/keys");
    const created = await createKeyPackage();
    owner.user_metadata = { crypto_salt: created.salt, crypto_pub: created.pub };
    fake.missing.add("organization_key_grants");

    meta.set("keys", { salt: created.salt, pub: created.pub, pkg: created.pkg, userId: owner.id });
    await expect(keys.restoreFromDevice(ctxFor(owner))).rejects.toBeInstanceOf(keys.DeviceKeysError);
  });
});
