// Small status labels shown on transaction rows and the detail page.
type T = {
  pending?: boolean;
  stale?: boolean;
  matched_at?: string | null;
  refund_of?: string | null;
  ious?: { count: number }[];
};

export function Badges({ t }: { t: T }) {
  const b = [
    t.stale ? "dropped by bank" : t.pending && "pending",
    t.matched_at && "matched",
    t.refund_of && "refund",
    t.ious?.[0]?.count && "IOU",
  ].filter(Boolean) as string[];
  return b.map((x) => (
    <span key={x} className="badge">
      {x}
    </span>
  ));
}
