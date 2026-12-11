"use client";

/** Shows a new recovery key once, with copy and download. */
import { useState } from "react";

export function RecoveryKeyReveal({ value, email }: { value: string; email?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked — the key is selectable.
    }
  }

  function download() {
    const text = [
      "Scrum Master recovery key",
      email ? `Account: ${email}` : null,
      "",
      value,
      "",
      "This key opens your encrypted tasks if you lose every device and passkey.",
      "Keep it somewhere safe and private. Scrum Master cannot recover it for you.",
      "",
    ]
      .filter((line) => line !== null)
      .join("\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");

    link.href = url;
    link.download = "scrum-master-recovery-key.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="recovery-reveal">
      <code className="recovery-key">{value}</code>
      <div className="recovery-reveal-actions">
        <button type="button" className="btn-ghost btn-small" onClick={() => void copy()}>
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="btn-ghost btn-small" onClick={download}>
          Download
        </button>
      </div>
    </div>
  );
}
