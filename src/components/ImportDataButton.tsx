"use client";

import { useRef, useState, type ChangeEvent } from "react";

import { Icon } from "@/components/icons";
import { isIcs, parseIcs, type IcsImport } from "@/lib/ics";
import { importTodosLocal } from "@/lib/sync";

interface ExportRow {
  title?: string;
  [key: string]: unknown;
}

interface ExportPayload {
  exported_at?: string;
  home?: ExportRow[];
  team?: ExportRow[];
}

/** Import a Scrum Master JSON export, or the events of an .ics calendar. */
export function ImportDataButton({ calendarOnly = false }: { calendarOnly?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [payload, setPayload] = useState<ExportPayload | null>(null);
  const [fileName, setFileName] = useState("");
  const [calendar, setCalendar] = useState<IcsImport | null>(null);
  const [includePast, setIncludePast] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  function reset() {
    setPayload(null);
    setCalendar(null);
    setIncludePast(false);
    setFileName("");
    setError(null);
    setMessage(null);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setError(null);
    setMessage(null);

    if (!file) {
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError("That file is too large (max 10 MB).");
      return;
    }

    setPayload(null);
    setCalendar(null);
    setIncludePast(false);

    try {
      const text = await file.text();

      if (isIcs(text)) {
        const found = parseIcs(text);

        if (found.tasks.length + found.past.length === 0) {
          setError("That calendar has no events or to-dos.");
          return;
        }

        setCalendar(found);
        setFileName(file.name);
        return;
      }

      if (calendarOnly) {
        setError("That is not a calendar file. Choose an .ics file.");
        return;
      }

      const parsed = JSON.parse(text) as ExportPayload;

      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.home) && !Array.isArray(parsed.team)) {
        setError("This doesn't look like a Scrum Master export (missing home/team tasks).");
        return;
      }

      setPayload({
        exported_at: parsed.exported_at,
        home: Array.isArray(parsed.home) ? parsed.home : [],
        team: Array.isArray(parsed.team) ? parsed.team : [],
      });
      setFileName(file.name);
    } catch {
      setError("Could not read that file. Choose a JSON export or an .ics calendar.");
    }
  }

  const rows: ExportRow[] = calendar
    ? [...calendar.tasks, ...(includePast ? calendar.past : [])]
    : [...(payload?.home ?? []), ...(payload?.team ?? [])];

  async function doImport() {
    if (rows.length === 0 || busy) {
      return;
    }

    setBusy(true);
    setError(null);
    setMessage(null);

    try {
      const byId = new Map<string, ExportRow>();

      for (const row of rows) {
        const key = typeof row.id === "string" && row.id ? row.id : crypto.randomUUID();
        byId.set(key, row);
      }

      const result = await importTodosLocal([...byId.values()]);

      if (result.error) {
        setError(result.error);
        return;
      }

      setMessage(`Imported ${result.imported} task${result.imported === 1 ? "" : "s"}${result.skipped ? `, skipped ${result.skipped} duplicate/empty` : ""}.`);
      setPayload(null);
      setCalendar(null);
      setFileName("");
      if (inputRef.current) {
        inputRef.current.value = "";
      }
      window.dispatchEvent(new Event("Scrum Master:sync"));
    } catch {
      setError("Could not import data. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="import-data">
      <input
        ref={inputRef}
        type="file"
        accept={calendarOnly ? "text/calendar,.ics" : "application/json,.json,text/calendar,.ics"}
        className="import-file-input"
        onChange={(event) => void onFile(event)}
        aria-label="Choose export file"
      />

      <button
        type="button"
        className="btn-ghost btn-small import-trigger"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
      >
        <Icon name="plus" />
        {calendarOnly ? "Import calendar (.ics)" : "Import data (JSON or .ics)"}
      </button>

      {payload || calendar ? (
        <div className="import-review">
          <p className="import-file-name">{fileName}</p>
          <p className="field-hint">
            {rows.length} task{rows.length === 1 ? "" : "s"} to import
            {payload?.exported_at ? ` · exported ${payload.exported_at.slice(0, 10)}` : ""}
          </p>
          {calendar?.repeating ? (
            <p className="field-hint">
              A repeating event becomes one task, on its next date. Simple repeats carry on when
              you complete it.
            </p>
          ) : null}
          {calendar?.past.length ? (
            <label className="field-hint">
              <input
                type="checkbox"
                checked={includePast}
                onChange={(event) => setIncludePast(event.target.checked)}
                disabled={busy}
              />{" "}
              Include {calendar.past.length} past event{calendar.past.length === 1 ? "" : "s"}
            </label>
          ) : null}
          <div className="import-actions">
            <button type="button" className="btn-small" onClick={() => void doImport()} disabled={busy || rows.length === 0}>
              {busy ? "Importing…" : "Import tasks"}
            </button>
            <button type="button" className="btn-ghost btn-small" onClick={reset} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p className="auth-error" role="alert">{error}</p> : null}
      {message ? <p className="field-hint" role="status">{message}</p> : null}
    </div>
  );
}
