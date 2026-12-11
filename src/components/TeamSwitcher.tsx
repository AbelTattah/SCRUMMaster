"use client";

/**
 * Under the workspace name: which team the app is working in. People who
 * belong to several teams pick another one here; the page then reloads so
 * the tasks and the team's encryption key start over in the chosen team.
 */
import { useState } from "react";

import { switchOrganization } from "@/app/actions/team";
import { flush } from "@/lib/sync";
import type { CurrentUser } from "@/lib/types";

export function TeamSwitcher({ user }: { user: CurrentUser }) {
  const teams = user.organizations ?? [];
  const activeId = user.organization?.id ?? "";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (teams.length < 2) {
    return <small>Workspace</small>;
  }

  async function choose(organizationId: string) {
    if (!organizationId || organizationId === activeId) {
      return;
    }

    setPending(true);
    setError(null);

    // Send waiting changes first; each carries its own team, so this is only
    // about not leaving work queued across the reload.
    await flush().catch(() => undefined);

    const result = await switchOrganization(organizationId);

    if (result.error) {
      setError(result.error);
      setPending(false);
      return;
    }

    window.location.assign("/");
  }

  return (
    <>
      <label className="team-switcher">
        <select
          value={activeId}
          disabled={pending}
          onChange={(event) => void choose(event.target.value)}
          aria-label="Switch team"
          title="Switch team"
        >
          {teams.map((team) => (
            <option key={team.id} value={team.id}>
              {team.name}
              {team.owner_id === user.id ? " (yours)" : ""}
            </option>
          ))}
        </select>
      </label>
      {error ? (
        <small className="team-switcher-error" role="alert">
          {error}
        </small>
      ) : null}
    </>
  );
}
