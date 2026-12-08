"use client";

/**
 * Slim workspace banner inviting people to enable real-time alerts. It asks
 * once: closing it or answering is remembered on this device, and it never
 * shows where the browser has already been given an answer.
 */
import Link from "next/link";
import { useEffect, useState } from "react";

import { Icon } from "@/components/icons";

const DISMISS_KEY = "scrum-master.notif-banner-dismissed";
const SNOOZE_KEY = "scrum-master.notif-banner-snoozed";
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

function remember(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // storage blocked — nothing to remember with
  }
}

export function NotificationsBanner() {
  const [visible, setVisible] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    // Granted or blocked already (or unsupported): there is nothing to ask.
    if (!("Notification" in window) || window.Notification.permission !== "default") {
      return;
    }

    try {
      const dismissed = window.localStorage.getItem(DISMISS_KEY) === "1";
      const snoozedAt = Number(window.localStorage.getItem(SNOOZE_KEY) ?? 0);
      setVisible(!dismissed && Date.now() - snoozedAt >= SNOOZE_MS);
    } catch {
      // Without storage a dismissal could not stick, so stay quiet.
    }
  }, []);

  function close() {
    setVisible(false);
    remember(DISMISS_KEY, "1");
  }

  function snooze() {
    setVisible(false);
    remember(SNOOZE_KEY, String(Date.now()));
  }

  async function enable() {
    remember(DISMISS_KEY, "1");

    try {
      if ((await window.Notification.requestPermission()) === "granted") {
        setDone(true);
        return;
      }
    } catch {
      // Settings still offers the full controls.
    }

    setVisible(false);
  }

  if (!visible) {
    return null;
  }

  return (
    <div className="notice-banner" role="status">
      <span className="notice-banner-icon">
        <Icon name="bell" />
      </span>

      <p className="notice-banner-text">
        {done ? (
          "Notifications enabled — finish setup in Settings."
        ) : (
          <>Don&rsquo;t let important updates slip by. Enable real-time notifications.</>
        )}
      </p>

      <div className="notice-banner-actions">
        {done ? (
          <Link className="notice-btn" href="/settings" onClick={() => setVisible(false)}>
            Finish in Settings
          </Link>
        ) : (
          <>
            <button type="button" className="notice-btn" onClick={() => void enable()}>
              Get notifications
            </button>
            <button type="button" className="notice-btn notice-btn--ghost" onClick={snooze}>
              Snooze
            </button>
          </>
        )}
      </div>

      <button type="button" className="notice-close" onClick={close} aria-label="Dismiss">
        ×
      </button>
    </div>
  );
}
