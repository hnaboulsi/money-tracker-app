import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { icons, iconForName, type IconName } from "@/lib/icon-map";
import { fmt } from "@/lib/money";

// summary: one plain sentence under the title saying what the page's numbers mean right now, key figures in <strong>.
export function PageHeader({
  title,
  back,
  actions,
  caption,
  summary,
}: {
  title: string;
  back?: { href: string; label: string };
  actions?: ReactNode;
  caption?: ReactNode;
  summary?: ReactNode;
}) {
  return (
    <header className="ui-page-header">
      <div>
        {back && (
          <Link className="ui-back-link" href={back.href}>
            ← {back.label}
          </Link>
        )}
        <h1>{title}</h1>
        {caption && <p className="ui-caption">{caption}</p>}
        {summary && <p className="ui-summary">{summary}</p>}
      </div>
      {actions && <div className="ui-actions">{actions}</div>}
    </header>
  );
}

// A row of headline figures. Each card: a small label, the figure, and an optional comparison line colored
// by whether the change is good or bad for you (not by its sign).
export function KpiRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="ui-kpis" aria-label={label}>
      {children}
    </section>
  );
}

// valueTone colors the figure itself when the figure is the change (an unrealized gain).
export function Kpi({
  label,
  value,
  compare,
  tone = "neutral",
  valueTone = "neutral",
}: {
  label: ReactNode;
  value: ReactNode;
  compare?: ReactNode;
  tone?: "good" | "bad" | "neutral";
  valueTone?: "good" | "bad" | "neutral";
}) {
  return (
    <div className="ui-kpi">
      <p className="ui-kpi-label">{label}</p>
      <p className={`ui-kpi-value is-${valueTone}`}>{value}</p>
      {compare != null && compare !== false && (
        <p className={`ui-kpi-compare is-${tone}`}>{compare}</p>
      )}
    </div>
  );
}

export function HeroValue({ cents }: { cents: number }) {
  const [dollars, fraction] = (Math.abs(cents) / 100)
    .toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .split(".");
  return (
    <span className="ui-hero-value" aria-label={fmt(cents)}>
      <span aria-hidden="true">
        {cents < 0 ? "−" : ""}${dollars}
      </span>
      <span className="ui-hero-cents" aria-hidden="true">
        .{fraction}
      </span>
    </span>
  );
}

export function Hero({
  label,
  cents,
  children,
  subline,
}: {
  label: string;
  cents?: number;
  children?: ReactNode;
  subline?: ReactNode;
}) {
  return (
    <section className="ui-hero">
      <p className="ui-secondary">{label}</p>
      {cents != null ? <HeroValue cents={cents} /> : children}
      {subline && <div className="ui-secondary">{subline}</div>}
    </section>
  );
}

export function GroupedList({
  title,
  total,
  action,
  children,
  compact = false,
}: {
  title?: ReactNode;
  total?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <section className="ui-group" aria-label={typeof title === "string" ? title : undefined}>
      {(title || action || total) && (
        <header className="ui-section-header">
          <h2>{title}</h2>
          <span>{total}</span>
          {action}
        </header>
      )}
      <div className={`ui-list${compact ? " ui-compact" : ""}`}>{children}</div>
    </section>
  );
}

export function IconTile({
  name,
  kind,
  color = "var(--ui-gray)",
  badge = false,
}: {
  name: string;
  kind?: IconName;
  color?: string;
  badge?: boolean;
}) {
  const symbol = kind ?? iconForName(name),
    Icon = icons[symbol],
    Badge = icons.refund;
  return (
    <span
      aria-hidden="true"
      data-icon={symbol}
      className="ui-icon-tile"
      style={{ "--tile-color": color } as CSSProperties}
    >
      <Icon size={18} strokeWidth={1.75} focusable="false" />
      {badge && symbol !== "refund" && (
        <span className="ui-icon-badge">
          <Badge size={10} strokeWidth={2.25} focusable="false" />
        </span>
      )}
    </span>
  );
}

export function CardArt({ color, closed = false }: { color?: string | null; closed?: boolean }) {
  return (
    <span
      className={`ui-card-art${closed ? " ui-dim" : ""}`}
      aria-hidden="true"
      style={{ background: color ?? "var(--ui-gray)" }}
    />
  );
}

export function Row({
  tile,
  title,
  subtitle,
  value,
  caption,
  href,
  trailing,
  note,
  className = "",
}: {
  tile?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  value?: ReactNode;
  caption?: ReactNode;
  href?: string;
  trailing?: boolean;
  note?: ReactNode;
  className?: string;
}) {
  const body = (
    <>
      {tile}
      <span className="ui-row-copy">
        <span className="ui-row-title">{title}</span>
        {subtitle && <span className="ui-row-subtitle">{subtitle}</span>}
        {note && <span className="ui-caption ui-truncate">{note}</span>}
      </span>
      {(value != null || caption) && (
        <span className="ui-row-right">
          <span className="ui-row-value">{value}</span>
          {caption && <span className="ui-caption">{caption}</span>}
        </span>
      )}
      {(trailing ?? !!href) && <span className="ui-chevron" aria-hidden="true" />}
    </>
  );
  return href ? (
    <Link href={href} className={`ui-row ${className}`}>
      {body}
    </Link>
  ) : (
    <span className={`ui-row ${className}`}>{body}</span>
  );
}

export function StatusPill({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "green" | "orange" | "red" | "neutral";
}) {
  return <span className={`ui-status ui-status-${tone}`}>{children}</span>;
}

export function SegmentedControl({
  label,
  options,
  children,
}: {
  label: string;
  options?: { label: ReactNode; href: string; selected?: boolean }[];
  children?: ReactNode;
}) {
  return (
    <nav className="ui-segments" aria-label={label}>
      {options?.map((o, i) => (
        <Link key={i} href={o.href} scroll={false} aria-current={o.selected ? "page" : undefined}>
          {o.label}
        </Link>
      ))}
      {children}
    </nav>
  );
}

export function Ledger({
  items,
  total,
}: {
  items: { label: ReactNode; cents?: number; value?: ReactNode; note?: ReactNode }[];
  total?: { label: string; cents: number };
}) {
  return (
    <dl className="ui-ledger">
      {items.map((r, i) => (
        <div key={i}>
          <dt>
            {r.label}
            {r.note && <span className="ui-caption">{r.note}</span>}
          </dt>
          <dd>{r.cents == null ? r.value : fmt(r.cents)}</dd>
        </div>
      ))}
      {total && (
        <div className="ui-ledger-total">
          <dt>{total.label}</dt>
          <dd>{fmt(total.cents)}</dd>
        </div>
      )}
    </dl>
  );
}
