import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";

import { SupportForm } from "@/components/SupportForm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Support" };

/**
 * Open to everyone, including people who cannot sign in. Signed-in users and
 * guests see it inside the app shell; signed-out visitors get no shell from the
 * layout, so the page brings its own header.
 */
export default async function SupportPage() {
  const current = await getCurrentUser();
  const isGuest = !current && (await cookies()).get("scrum-guest")?.value === "1";

  const content = (
    <>
      <header className="page-header">
        <div className="page-heading">
          <h1 className="greeting">Support</h1>
          <p className="date-line">Tell us what you need help with and we will reply by email.</p>
        </div>
      </header>

      <div className="profile-grid profile-grid--single" style={{ maxWidth: 720 }}>
        <Card>
          <CardHeader>
            <CardTitle>Send a request</CardTitle>
          </CardHeader>
          <CardContent>
            <SupportForm name={current?.profile.name} email={current?.profile.email} />
          </CardContent>
        </Card>
      </div>
    </>
  );

  if (current || isGuest) {
    return content;
  }

  return (
    <main style={{ width: "100%", maxWidth: 760, margin: "0 auto", padding: "24px 20px 48px" }}>
      <Link href="/" aria-label="Scrum Master home" className="mb-6 inline-block">
        <img src="/logo-wordmark.png" alt="Scrum Master" className="h-8 w-auto dark:hidden" />
        <img src="/logo-wordmark-white.png" alt="Scrum Master" className="hidden h-8 w-auto dark:block" />
      </Link>
      {content}
    </main>
  );
}
