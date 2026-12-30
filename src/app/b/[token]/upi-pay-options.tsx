"use client";

import { useState } from "react";

// The customer picks the UPI app, rather than the phone sending a plain upi:// link to
// its default app (often WhatsApp). The UPI id can also be copied, for any other app.
export function UpiPayOptions({ links, upiId }: { links: Array<{ app: string; href: string }>; upiId: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(upiId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="w-full sm:w-auto">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-accent bg-accent px-4 text-sm font-semibold text-accent-contrast hover:bg-accent-hover sm:w-auto"
      >
        Pay with UPI
      </button>
      {open ? (
        <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg border border-surface-border bg-surface p-2 sm:grid-cols-4">
          {links.map((link) => (
            <a
              key={link.app}
              href={link.href}
              className="inline-flex h-10 items-center justify-center rounded-lg border border-surface-border-strong bg-surface px-3 text-sm font-medium text-text-primary hover:bg-surface-muted"
            >
              {link.app}
            </a>
          ))}
          <button
            type="button"
            onClick={copy}
            className="col-span-2 inline-flex h-10 items-center justify-center rounded-lg border border-surface-border-strong bg-surface px-3 text-sm font-medium text-text-secondary hover:bg-surface-muted sm:col-span-4"
          >
            {copied ? "UPI ID copied" : `Copy UPI ID: ${upiId}`}
          </button>
        </div>
      ) : null}
    </div>
  );
}
