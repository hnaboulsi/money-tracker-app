"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

// A page that failed to load (a dropped connection, a slow or failed database call). "Try again" re-fetches the page
// from the server (retry), rather than re-rendering the same failed result (reset). The tabs and sidebar stay usable.
export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    console.error("App error:", error);
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [error]);

  return (
    <div className="ui-page">
      <section className="ui-card flex flex-col gap-3" role="alert">
        <h1 className="text-lg font-semibold">Something went wrong loading this page</h1>
        <p className="ui-secondary">
          {offline
            ? "You appear to be offline. Reconnect, then try again."
            : "Nothing was changed. This is usually a brief connection or server problem."}
        </p>
        {error.message && !offline && (
          <p className="ui-caption wrap-anywhere">
            {error.message}
            {error.digest && ` · ${error.digest}`}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => retry()} className="ui-button ui-button-primary">
            Try again
          </button>
          <Link href="/" className="ui-button">
            Transactions
          </Link>
        </div>
      </section>
    </div>
  );
}
