"use client";

/**
 * Transient confirmations with an optional Undo. `toast()` can be called from
 * anywhere on the client; one <Toaster /> in the app shell renders them.
 */
import { useEffect, useState } from "react";

const TOAST_EVENT = "Scrum Master:toast";
const LIFETIME_MS = 6000;

interface ToastItem {
  id: number;
  message: string;
  undo?: () => void;
}

let nextId = 1;

export function toast(message: string, undo?: () => void): void {
  window.dispatchEvent(
    new CustomEvent<ToastItem>(TOAST_EVENT, { detail: { id: nextId++, message, undo } }),
  );
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    function onToast(event: Event) {
      const item = (event as CustomEvent<ToastItem>).detail;
      setItems((current) => [...current.slice(-2), item]);
      window.setTimeout(
        () => setItems((current) => current.filter((other) => other.id !== item.id)),
        LIFETIME_MS,
      );
    }

    window.addEventListener(TOAST_EVENT, onToast);

    return () => window.removeEventListener(TOAST_EVENT, onToast);
  }, []);

  return (
    <div className="toaster" role="status" aria-live="polite">
      {items.map((item) => (
        <div className="toaster-item" key={item.id}>
          <span>{item.message}</span>
          {item.undo ? (
            <button
              type="button"
              onClick={() => {
                item.undo!();
                setItems((current) => current.filter((other) => other.id !== item.id));
              }}
            >
              Undo
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
