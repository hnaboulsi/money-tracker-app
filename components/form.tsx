"use client";
import { useState, useTransition, type ReactNode } from "react";

export type Result = { error?: string; saved?: Record<string, string> } | void;

// A server-action form that shows the action's error message and, on failure, keeps what was typed
// (React's built-in <form action> resets fields even when the action returns an error).
export function Form({
  action,
  children,
  className,
  closeOnSuccess = false,
}: {
  action: (fd: FormData) => Promise<Result>;
  children: ReactNode;
  className?: string;
  closeOnSuccess?: boolean;
}) {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <form
      className={className}
      // before hydration this posts to the server action (never a GET that puts fields, e.g. a password, in the URL)
      action={action as (fd: FormData) => Promise<void>}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form, (e.nativeEvent as SubmitEvent).submitter);
        start(async () => {
          try {
            const r = await action(fd);
            setError(r?.error);
            if (!r?.error) {
              form.reset();
              if (closeOnSuccess) form.closest("dialog")?.close();
            }
          } catch {
            setError("Could not save. Your edits are still here; try again.");
          }
        });
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {error && (
        <p role="alert" className="basis-full text-sm text-rose-400">
          {error}
        </p>
      )}
    </form>
  );
}
