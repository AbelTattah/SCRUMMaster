"use server";

/**
 * Account metadata for encryption: the public parts (salt, public key) and,
 * for accounts from before passkeys, the password-wrapped key package and the
 * older organization-key wraps they still open with. Everything here is
 * ciphertext or public. The passkey-era tables live in actions/keyring.ts.
 */
import { revalidatePath } from "next/cache";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export interface CryptoMaterial {
  salt: string | null;
  wrapped: string | null;
  pub: string | null;
  /** Recovery-phrase-wrapped key package (ciphertext). */
  recovery: string | null;
  /** Owner's own organization key, wrapped with their DEK. */
  org_wrapped: string | null;
  /** Member's organization key grant (ECIES to their public key). */
  org_grant: string | null;
  org_pending: boolean;
  has_password: boolean;
  /** Content keys from before a "start over", locked with the current DEK. */
  previous: string | null;
  /**
   * The keys this account had before it started over, kept (never deleted)
   * so its old tasks can still be opened later with the old password, a
   * backup code or the recovery phrase.
   */
  old: {
    salt: string | null;
    wrapped: string | null;
    recovery: string | null;
    pub: string | null;
    org_wrapped: string | null;
    org_grant: string | null;
  };
}

function readMetadata(metadata: Record<string, unknown> | null | undefined) {
  const meta = (metadata ?? {}) as Record<string, unknown>;
  const str = (key: string): string | null => {
    const value = meta[key];
    return typeof value === "string" && value.length > 0 ? value : null;
  };

  return {
    salt: str("crypto_salt"),
    wrapped: str("crypto_wrapped"),
    pub: str("crypto_pub"),
    recovery: str("crypto_recovery"),
    org_wrapped: str("crypto_org_wrapped"),
    org_grant: str("crypto_org_grant"),
    org_pending: meta.crypto_org_pending === true,
    previous: str("crypto_previous"),
    old: {
      salt: str("crypto_old_salt"),
      wrapped: str("crypto_old_wrapped"),
      recovery: str("crypto_old_recovery"),
      pub: str("crypto_old_pub"),
      org_wrapped: str("crypto_old_org_wrapped"),
      org_grant: str("crypto_old_org_grant"),
    },
  };
}

/** The signed-in user's stored key material (ciphertext blobs). */
export async function getCryptoMaterial(): Promise<CryptoMaterial> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ...readMetadata(null), has_password: false };
  }

  const hasPassword = (user.identities ?? []).some(
    (identity) => identity.provider === "email",
  );

  return { ...readMetadata(user.user_metadata), has_password: hasPassword };
}

function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < 8) {
    return "Your password must be at least 8 characters.";
  }

  if (Buffer.byteLength(password, "utf8") > 72) {
    return "Your password is too long (max 72 characters).";
  }

  if (password !== confirm) {
    return "The two passwords do not match.";
  }

  return null;
}

/**
 * Change the sign-in password. The encryption keys do not depend on it
 * (devices, passkeys and the recovery key open them), so nothing else changes.
 */
export async function changePassword(input: {
  current: string;
  next: string;
  confirm: string;
}): Promise<{ error: string | null }> {
  const problem = passwordProblem(input.next, input.confirm);

  if (problem) {
    return { error: problem };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Your session expired. Sign in again." };
  }

  const email = user.email;

  if (!email) {
    return { error: "Your account has no email address." };
  }

  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email,
    password: input.current,
  });

  if (verifyError) {
    return { error: "Your current password is not correct." };
  }

  const { error: passwordError } = await supabase.auth.updateUser({
    password: input.next,
  });

  return { error: passwordError?.message ?? null };
}

/**
 * Set a new password from the reset link. The encryption keys are untouched,
 * so every task stays readable.
 */
export async function resetPassword(input: {
  password: string;
  confirm: string;
}): Promise<{ error: string | null }> {
  const problem = passwordProblem(input.password, input.confirm);

  if (problem) {
    return { error: problem };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "That reset link has expired. Request a new one." };
  }

  const { error: passwordError } = await supabase.auth.updateUser({
    password: input.password,
  });

  return { error: passwordError?.message ?? null };
}

/** First password for an account that signed up with Google. */
export async function setFirstPassword(input: {
  password: string;
  confirm: string;
}): Promise<{ error: string | null }> {
  const problem = passwordProblem(input.password, input.confirm);

  if (problem) {
    return { error: problem };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Sign in first." };
  }

  const { error: passwordError } = await supabase.auth.updateUser({
    password: input.password,
  });

  revalidatePath("/", "layout");
  return { error: passwordError?.message ?? null };
}
