import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: { exchangeCodeForSession: async () => ({ error: null }) },
  }),
}));

describe("Google sign-in callback", () => {
  it("leaves guest mode, so the new session is used", async () => {
    const { GET } = await import("@/app/auth/callback/route");
    const response = await GET(new Request("http://localhost:3000/auth/callback?code=abc"));

    expect(response.headers.get("location")).toBe("/");
    expect(response.headers.get("set-cookie")).toContain("scrum-guest=;");
  });

  it("never sends people to the server's internal address", async () => {
    const { GET } = await import("@/app/auth/callback/route");
    const response = await GET(new Request("http://localhost:3000/auth/callback"));

    expect(response.headers.get("location")).toMatch(/^\/login\?error=/);
  });
});
