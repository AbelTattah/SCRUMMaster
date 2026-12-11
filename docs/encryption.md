# Scrum Master — Encryption & Offline-First Architecture

Task content (titles, blockers, details, attachments) is **end-to-end
encrypted**: it is encrypted in the browser with AES-256-GCM before it
reaches Supabase, and the keys exist unencrypted only on the user's own
devices. The server stores ciphertext, public keys, and *locked* copies of
the keys that it cannot open. Nobody operating the service — including a
database administrator — can read task content.

There is still no extra password. A new device opens the keys with:

- a **passkey** — one Face ID / fingerprint / Windows Hello / phone prompt
  (WebAuthn PRF extension);
- **approval from a signed-in device**, confirmed by a matching 6-digit code
  (also the path for the desktop app, where passkeys may not be available);
- a **recovery key** the user saved (optional).

The cost of end-to-end encryption: someone who loses every device, every
passkey and the recovery key loses their old tasks. Nobody can recover them.

The same encrypted dataset is mirrored locally in IndexedDB, so the app is
instant and fully usable with no network.

---

## 1. Key hierarchy

```mermaid
flowchart TB
    PKG["Key package { DEK, identity private key }<br/>(only on the user's devices)"]
    PKG --> DEK["DEK — content key<br/>(personal accounts)"]
    PKG --> PRIV["ECDH P-256 private key<br/>(opens team-key grants and device answers)"]

    G["organization_key_grants<br/>team key locked to each member's public key"] -->|"opened with PRIV"| ORG["Organization key"]

    DEK -->|"AES-GCM"| TASK_P["Personal task text"]
    ORG -->|"AES-GCM"| TASK_O["Organization task text"]
```

| Piece | Algorithm | Stored on the server as | Who can open it |
|---|---|---|---|
| Key package `{dek, priv}` | random AES-256 + ECDH P-256 | never in the clear | the user's devices |
| Passkey wrap | AES-GCM under HKDF(PRF secret, "passkey-v1") | `key_wraps` (kind `passkey`, credential id, PRF salt) | whoever holds that passkey |
| Recovery wrap | AES-GCM under HKDF(160-bit recovery key, "recovery-v1") | `key_wraps` (kind `recovery`, one at a time) | whoever has the recovery key |
| Device answer | ECIES (ephemeral ECDH P-256 → HKDF → AES-GCM) to the new device's one-time key | `key_requests.sealed` (expires after 10 min) | only the device that asked |
| Identity public key | ECDH P-256 | `identity_keys` (plain, by design) | public — teammates lock the team key to it |
| Organization key | random AES-256, ECIES to each member's public key | `organization_key_grants` (one row per member) | that member's devices |
| Task title / blocker / details | AES-GCM under DEK **or** org key | `todos.*` | ciphertext only |
| Legacy password wrap | AES-GCM under PBKDF2(password) | `user_metadata.crypto_wrapped` | the old password (accounts from before passkeys) |

**Task field envelope** (what a row actually stores):

```
enc:v1:Zm9vYmFy…            ←  "enc:v1:" + base64( 12-byte IV ‖ AES-GCM(ciphertext ‖ 16-byte tag) )
```

Values **without** the `enc:v1:` prefix are legacy plaintext from builds
before encryption — they keep rendering as-is and are transparently
re-encrypted on the next sync (see §5, migration pass).

---

## 2. Who holds which key

```mermaid
flowchart LR
    subgraph Device["Device (browser / Electron)"]
      IDB["IndexedDB 'scrum-master'<br/>key package (tagged with the user id) · team key copy · encrypted mirror · outbox"]
      MEM["Unlocked session (memory)"]
    end
    subgraph Server["Supabase (cannot open any key)"]
      KW["key_wraps · key_requests ·<br/>organization_key_grants (locked)"]
      IK["identity_keys (public)"]
      TD["todos (ciphertext)"]
    end

    IDB -.->|"fast path, works offline"| MEM
    KW -->|"opened on the device by passkey,<br/>approval or recovery key"| MEM
    MEM -->|"encrypt"| TD
    MEM -->|"decrypt at display"| IDB
```

- **Unlocked keys live in memory + IndexedDB** (this device only) so return
  visits and offline starts open silently; sign-out drains the outbox, then
  wipes both. The device copy is tagged with its account, so a copy left by
  another account is never used.
- Every key table is read and written with the user's own session under
  row-level security (`supabase/migrations/20261211020000_e2ee_keys.sql`),
  so the desktop app needs no service-role key.

---

## 3. The organization key

One random organization key lets the owner and every member open the
organization's tasks.

1. The owner's first unlock mints it on their device and stores it as the
   owner's own grant (locked to the owner's public key). The grant table's
   primary key `(organization_id, user_id)` lets only one of the owner's
   devices win a race; the others adopt the stored key. Organizations from
   before passkeys keep using the owner's DEK-wrapped copy
   (`crypto_org_wrapped`), which is also turned into a grant on first open.
2. **Any member who holds the key grants it to newcomers.** Their open app
   checks every minute for teammates who have a public key and no grant,
   locks the key to each one's public key, and stores the grant. The team
   page's Activate button does the same on the spot. The newcomer's app
   checks back every 15 seconds and opens their tasks when the grant lands.
3. Grants cannot be updated (a replaced grant could swap in a different key),
   and an owner never mints a second key while any grant exists.
4. Leaving or being removed from the organization deletes the member's grant
   (database trigger), so new devices of theirs never receive the key. A
   device that already opened it keeps what it decrypted — inherent to a
   shared key; the data layer stops sending them the organization's rows.

---

## 4. Opening the keys on a device (`CryptoGate`)

```mermaid
flowchart TD
    S["Signed in (password or Google)"] --> D{"this device holds<br/>this account's keys?"}
    D -->|yes| OPEN["Open silently (works offline)"]
    D -->|no| K["getKeyring()"]
    K -->|"no keys anywhere (new account)"| NEW["Create the package on this device ·<br/>claim the public key · suggest a passkey"]
    K -->|"password-era account and the<br/>sign-in form passed the password"| LEG["Open the old wrap · publish the public key ·<br/>suggest a passkey"]
    K -->|"keys exist"| ASK["Dialog: passkey · approve from another device ·<br/>recovery key · old password (legacy) · start over"]
    K -->|unreachable| RETRY["Notice with Try again — never treated as 'no keys'"]
```

- **New accounts** — sign-up asks for nothing key-related. The first device
  generates the package and claims the account's public key
  (`identity_keys` insert; a second device racing it gets "exists" and is
  approved instead). Then a one-time prompt offers to add a passkey, or a
  recovery key where passkeys can't unlock encryption.
- **Device approval** — the new device makes a one-time ECDH key pair, posts
  its public half (`key_requests`) and shows a 6-digit code derived from it.
  Signed-in devices poll for requests every 10 seconds while visible and show
  the same code; approving seals the package to that public key. The code is
  what stops a request planted on the server from being approved by mistake.
- **Every opened package is checked** against the account's public key before
  it is used, so stale wraps from before a reset are never trusted.
- **Accounts from before passkeys** still open with their old password (once),
  then publish their public key so teammates can grant to it.
- **Start over** is the last resort when every way in is lost: new keys,
  all old wraps, grants and requests dropped, and teammates grant the team
  key again. Tasks encrypted under the old keys stay unreadable.

---

## 5. Offline-first sync loop

```mermaid
flowchart TD
    U["UI edit (title · time · toggle · blocker · delete)"] --> EN["Encrypt with contentKey<br/>orgKey ?? DEK"]
    EN --> LOC["Write to IndexedDB mirror<br/>→ list re-renders instantly"]
    LOC --> OUT["Outbox op (coalesced, full row state,<br/>idempotent — one per todo)"]
    OUT -->|"online · interval · focus"| PUSH["pushTodos() server action<br/>same authz rules as the inline editors"]
    PUSH -->|"per-op ack"| DONE["op dropped · dirty cleared"]
    PUSH -->|reject| ERR["op dropped · inline banner · re-pull"]

    START["App start / 'online' event"] --> PULL["pull: loadTodosSync / loadTeamTodosSync"]
    PULL --> MERGE["Merge: server rows land unless<br/>this device has pending local changes"]
    MERGE --> MIG["migrateLegacyRows(): any plaintext row<br/>→ re-encrypt with current key → enqueue push"]
    MIG --> DONE
```

| Property | Behaviour |
|---|---|
| Writes while offline | Applied locally, queued, flushed on reconnect — never lost |
| Conflicts | Last successful push wins; a device with pending ops keeps its own copy until pushed |
| Idempotency | Ops carry full row state and coalesce per todo → safe to retry |
| Search / tab filters | Client-side over decrypted text (the server *cannot* search ciphertext) |
| Sign-out | Best-effort drain → wipe mirror, outbox, keys → session ends |

## 6. Where decryption happens (display boundary only)

| Surface | Behaviour |
|---|---|
| Home & team lists (`TaskBoard`) | Mirror rows decrypted on load; server passes ciphertext |
| Row editing (`TaskRow`, composer, toggle) | Encrypts before local write; the server only receives ciphertext |
| Reports | `ReportClient` decrypts rows; **PDF is generated in the browser with jsPDF** (server code never decrypts titles) |
| Bell popup / notifications page / OS alerts | `decorateNotification()` decrypts title and composes `Blocked — …` client-side |
| Digest email & web push | **Counts only** ("3 overdue") — server code never decrypts titles |
| Sidebar counts, nudge logic, scheduling | Plaintext *metadata* only (completed, times, created_at) — unchanged |

## 7. Password & recovery flows

The password is only for signing in. Changing it, resetting it from the
emailed link, or adding one to a Google account never touches the keys, so
every task stays readable. (Password-era accounts: the old wrap keeps opening
with the password it was made with, until a passkey or recovery key is added.)

Account → Encryption lists the passkeys and the recovery key; adding either
happens on a device where the tasks are open, because the package is locked
right there before anything is sent.

## 8. Accepted tradeoffs (by design)

- ❌ **No recovery by us** — losing every device, passkey and recovery key
  loses the old tasks. The UI says so wherever recovery comes up.
- ❌ **No server-side text search** — filtering runs on decrypted data in
  the client (the dataset per user is small by design).
- ❌ **No task titles in server-generated email/push** — digests carry counts
  and a link; titles appear only in client-decrypted surfaces.
- ⚠️ **Public keys are served by the server** — a compromised server could
  hand out a wrong public key so that a teammate grants the team key to it.
  There is no key-verification ("safety number") step yet; device approval
  is protected by its 6-digit code.
- ⚠️ **Passkey support varies** — PRF needs a recent browser and platform
  authenticator; the desktop app and some browsers fall back to device
  approval and the recovery key.
- ✅ **Org access preserved** — the organization key keeps org-wide views,
  assignments and reports working.
- ✅ **Offline** — full read/write with no network; background sync when
  back.

---

*Implementation: `src/lib/crypto.ts` (primitives), `src/lib/keyPackage.ts`
(package locks, device sealing, approval codes, recovery keys),
`src/lib/passkeys.ts` (WebAuthn PRF), `src/lib/keys.ts` (lifecycle + team key),
`src/app/actions/keyring.ts` (key tables, user-scoped), `src/lib/localdb.ts`
(mirror/outbox), `src/lib/sync.ts` (encrypt → local → push, migration),
`src/components/CryptoGate.tsx` and `src/components/encryption/*` (dialogs),
`supabase/migrations/20261211020000_e2ee_keys.sql` (key tables + RLS).*
