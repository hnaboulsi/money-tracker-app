import Link from "next/link";

// A deleted or mistyped record inside the app (e.g. /t/<id>); keeps the app's navigation.
export default function NotFound() {
  return (
    <div className="ui-page">
      <section className="ui-card flex flex-col gap-3">
        <h1 className="text-lg font-semibold">Not found</h1>
        <p role="alert" className="ui-secondary">
          This page doesn’t exist. It may have been deleted; deleted records can be restored from
          Archive.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/" className="ui-button">
            Transactions
          </Link>
          <Link href="/archive" className="ui-button">
            Archive
          </Link>
        </div>
      </section>
    </div>
  );
}
