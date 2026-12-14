import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { AddTodoButton, AddTodoFab } from "@/components/AddTask";
import { ImportDataButton } from "@/components/ImportDataButton";
import { TaskBoard } from "@/components/TaskBoard";
import { getCurrentUser, requireOnboardedUser } from "@/lib/auth";
import { listMembers } from "@/lib/data/profiles";
import { safeServer } from "@/lib/netSafe";
import { firstParam } from "@/lib/utils";

export const metadata: Metadata = { title: "Calendar" };

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const current = await getCurrentUser();
  const guestMode = !current && (await cookies()).get("scrum-guest")?.value === "1";

  if (!current && !guestMode) {
    redirect("/login");
  }

  const user = guestMode ? null : await requireOnboardedUser();
  const org = user?.organization;
  const members = org ? await safeServer(() => listMembers(org.id, org.owner_id), []) : [];

  return (
    <>
      <header className="page-header">
        <div className="page-heading">
          <h1 className="greeting">Calendar</h1>
          <p className="date-line">Your tasks by due date.</p>
        </div>

        <div className="page-header-actions">
          <AddTodoButton returnTo="/calendar" />
        </div>
      </header>

      <AddTodoFab returnTo="/calendar" />

      <ImportDataButton calendarOnly />

      <section className="panel tasks-panel" aria-label="Calendar">
        <TaskBoard
          scope="home"
          page="home"
          q=""
          fixedView="calendar"
          focusId={firstParam((await searchParams).edit)}
          returnTo="/calendar"
          members={members}
          currentUserId={user?.id ?? "guest"}
          canAssign={user?.isOwner ?? false}
          guestMode={guestMode}
        />
      </section>
    </>
  );
}
