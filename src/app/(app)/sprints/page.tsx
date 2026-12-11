import type { Metadata } from "next";

import { UpgradeNotice } from "@/components/UpgradeNotice";
import { getCurrentUser } from "@/lib/auth";
import { canUseTeam } from "@/lib/data/billing";
import { safeServer } from "@/lib/netSafe";

import SprintsPageClient from "./SprintsPageClient";

export const metadata: Metadata = { title: "Sprints" };

export default async function SprintsPage() {
  const current = await getCurrentUser();
  const locked = current ? !(await safeServer(() => canUseTeam(current), true)) : false;

  return (
    <>
      {locked ? (
        <UpgradeNotice feature="Sprints" manages={!current!.organization || current!.isOwner} />
      ) : null}
      <SprintsPageClient />
    </>
  );
}
