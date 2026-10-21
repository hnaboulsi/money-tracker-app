"use client";
import "./globals.css";

// Last resort when the app's own layout fails (for example the sidebar's accounts query). Replaces the root layout, so it
// brings its own <html>/<body> and the app's styles. "Try again" re-fetches from the server. Browser tests look for
// "Something went wrong" to detect error screens, so keep that phrase in both error headings.
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="en" className="antialiased">
      <body className="app-shell min-h-dvh font-sans">
        <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
          <h1 className="text-3xl font-semibold">Something went wrong loading Money</h1>
          <p className="text-muted">
            Nothing was changed. This is usually a brief connection or server problem.
          </p>
          {error.digest && <p className="text-xs text-muted">Reference {error.digest}</p>}
          <button type="button" onClick={() => retry()} className="ui-button ui-button-primary">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
