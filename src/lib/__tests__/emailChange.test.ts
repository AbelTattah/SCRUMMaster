import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUserById: vi.fn(),
  updateUserById: vi.fn(),
  profileUpdate: vi.fn(),
  updateProfile: vi.fn(),
  findProfileByEmail: vi.fn(),
  sendMail: vi.fn(),
  hasAdminKey: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  hasAdminKey: mocks.hasAdminKey,
  createAdminClient: () => ({
    auth: {
      admin: { getUserById: mocks.getUserById, updateUserById: mocks.updateUserById },
    },
    from: () => ({
      update: (values: unknown) => ({ eq: async () => mocks.profileUpdate(values) }),
    }),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: async () => ({}) }));
vi.mock("@/lib/data/profiles", () => ({
  findProfileByEmail: mocks.findProfileByEmail,
  updateProfile: mocks.updateProfile,
  setOrganization: vi.fn(),
}));
vi.mock("@/lib/mail", () => ({ sendMail: mocks.sendMail }));
vi.mock("@/lib/auth", () => ({
  requireOnboardedUser: async () => ({
    id: "user-1",
    email: "old@example.com",
    profile: { name: "Ama", email: "old@example.com" },
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(url);
  },
}));

import { updateProfileAction } from "@/app/actions/profile";
import {
  applyEmailChange,
  createEmailChangeToken,
  readEmailChangeToken,
} from "@/lib/emailChange";

const change = { userId: "user-1", from: "old@example.com", to: "new@example.com" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  mocks.hasAdminKey.mockReturnValue(true);
  mocks.findProfileByEmail.mockResolvedValue(null);
  mocks.updateProfile.mockResolvedValue({ error: null });
  mocks.sendMail.mockResolvedValue({ ok: true, transport: "log" });
  mocks.getUserById.mockResolvedValue({ data: { user: { email: "old@example.com" } } });
  mocks.updateUserById.mockResolvedValue({ error: null });
  mocks.profileUpdate.mockReturnValue({ error: null });
});

/** Submit the account form and return where it redirected to. */
async function submit(email: string): Promise<string> {
  const form = new FormData();
  form.set("name", "Ama");
  form.set("email", email);

  const error = await updateProfileAction(form).then(
    () => null,
    (thrown: Error) => thrown,
  );

  return decodeURIComponent(error?.message ?? "");
}

describe("asking for a new email", () => {
  it("stores nothing and tells the user to check their inbox", async () => {
    const location = await submit("New@Example.com");

    expect(location).toContain("notice=Check your inbox");
    expect(mocks.updateUserById).not.toHaveBeenCalled();
    expect(mocks.profileUpdate).not.toHaveBeenCalled();
    expect(mocks.updateProfile).toHaveBeenCalledWith("user-1", { name: "Ama" });
  });

  it("sends a working link to the new address only", async () => {
    await submit("new@example.com");

    expect(mocks.sendMail).toHaveBeenCalledTimes(1);
    const message = mocks.sendMail.mock.calls[0][0];
    expect(message.to).toBe("new@example.com");

    const token = /token=([\w.-]+)/.exec(message.text)?.[1] ?? "";
    expect(readEmailChangeToken(token)).toMatchObject(change);
  });

  it("sends nothing when only the name changes", async () => {
    expect(await submit("old@example.com")).toContain("notice=Profile updated.");
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("refuses an address another account uses", async () => {
    mocks.findProfileByEmail.mockResolvedValue({ id: "user-2" });

    expect(await submit("new@example.com")).toContain("error=That email is already registered");
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("reports a mail failure", async () => {
    mocks.sendMail.mockResolvedValue({ ok: false, transport: "smtp", error: "down" });

    expect(await submit("new@example.com")).toContain("error=The confirmation email could not be sent");
    expect(mocks.updateUserById).not.toHaveBeenCalled();
  });

  it("is sent to the website when there is no service key", async () => {
    mocks.hasAdminKey.mockReturnValue(false);

    expect(await submit("new@example.com")).toContain("error=Change your email on the Scrum Master website.");
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });
});

describe("confirming a new email", () => {
  it("updates the auth email and the profile together", async () => {
    expect(await applyEmailChange(createEmailChangeToken(change))).toEqual({ error: null });
    expect(mocks.updateUserById).toHaveBeenCalledWith("user-1", {
      email: "new@example.com",
      email_confirm: true,
    });
    expect(mocks.profileUpdate).toHaveBeenCalledWith({ email: "new@example.com" });
  });

  const valid = () => createEmailChangeToken(change);

  it.each([
    ["an empty token", () => ""],
    ["a made-up token", () => "abc.def"],
    ["an expired token", () => createEmailChangeToken(change, Date.now() - 2 * 60 * 60 * 1000)],
    [
      "an edited token",
      () => {
        const forged = Buffer.from(
          JSON.stringify({ ...change, to: "victim@example.com", expiresAt: Date.now() + 1000 }),
        ).toString("base64url");

        return `${forged}.${valid().split(".")[1]}`;
      },
    ],
  ])("rejects %s", async (_label, token) => {
    expect((await applyEmailChange(token())).error).toBeTruthy();
    expect(mocks.updateUserById).not.toHaveBeenCalled();
  });

  it("rejects a link once the account email has moved on", async () => {
    mocks.getUserById.mockResolvedValue({ data: { user: { email: "other@example.com" } } });

    expect((await applyEmailChange(valid())).error).toBeTruthy();
    expect(mocks.updateUserById).not.toHaveBeenCalled();
  });

  it("rejects an address that was registered in the meantime", async () => {
    mocks.findProfileByEmail.mockResolvedValue({ id: "user-2" });

    expect((await applyEmailChange(valid())).error).toContain("already registered");
    expect(mocks.updateUserById).not.toHaveBeenCalled();
  });

  it("leaves the profile alone when the auth update fails", async () => {
    mocks.updateUserById.mockResolvedValue({ error: { message: "nope" } });

    expect(await applyEmailChange(valid())).toEqual({ error: "nope" });
    expect(mocks.profileUpdate).not.toHaveBeenCalled();
  });
});
