import Link from "next/link";

// Unmatched URLs: Next's default 404 doesn't use the app's styles.
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="text-muted">That address doesn’t match anything in Money.</p>
      <Link href="/" className="btn btn-primary">
        Go to Transactions
      </Link>
    </main>
  );
}
