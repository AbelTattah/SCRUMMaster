import { createAdminClient, hasAdminKey } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { Member, Profile, ScrumRole } from "@/lib/types";

/**
 * Look up any account by email. Callers use it to decide whether an email is
 * taken or whom to invite, so it must see past row level security: a user's
 * own session can only read their own profile and their organization's, which
 * made every other account look unregistered. Auth stores emails lowercased,
 * and an exact match keeps %, _ and * from acting as wildcards.
 */
export async function findProfileByEmail(email: string): Promise<Profile | null> {
  const client = hasAdminKey() ? createAdminClient() : await createServerSupabaseClient();
  const { data } = await client
    .from("profiles")
    .select("*")
    .eq("email", email.trim().toLowerCase())
    .maybeSingle<Profile>();

  return data ?? null;
}

export async function updateProfile(
  id: string,
  values: Partial<Pick<Profile, "name" | "avatar_url" | "organization_id" | "onboarding_complete">>,
): Promise<{ error: string | null }> {
  // Membership is blocked for user sessions by a database trigger, so those
  // writes use the service role. Callers must have authorized them first.
  const client =
    "organization_id" in values ? createAdminClient() : await createServerSupabaseClient();
  const { error } = await client.from("profiles").update(values).eq("id", id);

  return { error: error?.message ?? null };
}

export async function updateNotificationPreferences(
  id: string,
  values: Pick<Profile, "notify_browser" | "notify_email" | "notify_lead_minutes">,
): Promise<{ error: string | null }> {
  const { error } = await (await createServerSupabaseClient()).from("profiles").update(values).eq("id", id);

  return { error: error?.message ?? null };
}

export async function setOrganization(
  id: string,
  organizationId: string | null,
): Promise<{ error: string | null }> {
  return updateProfile(id, { organization_id: organizationId });
}

export async function listMembers(organizationId: string, ownerId: string): Promise<Member[]> {
  const admin = await createServerSupabaseClient();

  const { data: memberships } = await admin
    .from("organization_members")
    .select("scrum_role, profile:profiles(id,name,email,avatar_url,xp,invited_at)")
    .eq("organization_id", organizationId);

  // The Scrum role belongs to the membership: it differs from team to team.
  const profiles = ((memberships ?? []) as unknown as {
    scrum_role: string | null;
    profile: Record<string, unknown> | null;
  }[])
    .filter((row) => row.profile)
    .map((row): Record<string, unknown> => ({ ...row.profile!, scrum_role: row.scrum_role }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

  if (profiles.length === 0) {
    return [];
  }

  const ids = profiles.map((profile) => profile.id as string);

  const { data: todos } = await admin
    .from("todos")
    .select("user_id,completed")
    .in("user_id", ids);

  const counts = new Map<string, { total: number; completed: number }>();

  for (const todo of todos ?? []) {
    const id = todo.user_id as string;
    const entry = counts.get(id) ?? { total: 0, completed: 0 };

    entry.total += 1;
    if (todo.completed) {
      entry.completed += 1;
    }
    counts.set(id, entry);
  }

  return profiles
    .map((profile) => {
      const entry = counts.get(profile.id as string) ?? { total: 0, completed: 0 };

      return {
        id: profile.id as string,
        name: profile.name as string,
        email: profile.email as string,
        avatar_url: (profile.avatar_url as string | null) ?? null,
        is_owner: profile.id === ownerId,
        scrum_role: (profile.scrum_role as ScrumRole | null) ?? null,
        todo_count: entry.total,
        completed_count: entry.completed,
        xp: Number(profile.xp ?? 0),
        invited_at: (profile.invited_at as string | null) ?? null,
      };
    })
    .sort((a, b) => Number(b.is_owner) - Number(a.is_owner) || a.name.localeCompare(b.name));
}

/**
 * Everyone with email or browser alerts on. The digest has no signed-in user,
 * so row level security would hide every account from a session client.
 */
export async function notificationRecipients(): Promise<Profile[]> {
  const { data } = await createAdminClient()
    .from("profiles")
    .select("*")
    .or("notify_email.eq.true,notify_browser.eq.true")
    .order("created_at", { ascending: true });

  return (data ?? []) as Profile[];
}
