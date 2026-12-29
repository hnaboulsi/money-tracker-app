import { AccentProvider } from "@/components/accent";
import { accentPreference, ACCENT_COOKIE } from "@/lib/accent";
import { Suspense } from "react";
import { BackLink } from "@/components/back-link";
import { DemoBanner } from "@/components/demo-banner";
import { DEMO } from "@/lib/demo";
import { MainNav, TopTabs } from "@/components/main-nav";
import { NavFeedback } from "@/components/nav-feedback";
import { ScrollReset } from "@/components/scroll-reset";
import { accountBalances, db } from "@/lib/supabase";
import { cardColors } from "@/lib/ledger-rows";
import { netWorth } from "@/lib/net-worth";
import { groupAccounts } from "@/lib/accounts";
import { AccountSidebar, SidebarPlaceholder } from "@/components/account-sidebar";
import { LEDGER_BANNER, SIDEBAR_PREFERENCE, ledgerBannerLines } from "@/lib/layout-cookies";
import { PagePlaceholder, PlaceholderHints } from "@/components/page-placeholder";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { SyncProvider } from "./more/sync-button";

async function Sidebar({ collapsed }: { collapsed: boolean }) {
  let data;
  try {
    data = await Promise.all([accountBalances(), netWorth(false), db().then(cardColors)]);
  } catch (error) {
    // A failed accounts query should not take the whole app down with it: the page itself still loads, and the sidebar
    // says what happened. Next's own control flow (redirect to sign in, not found) still goes through.
    unstable_rethrow(error);
    console.error("Account sidebar failed to load:", error);
    return <SidebarPlaceholder collapsed={collapsed} failed />;
  }
  const [accounts, history, colors] = data;
  return (
    <AccountSidebar
      initialCollapsed={collapsed}
      netWorth={history.points.at(-1)}
      groups={groupAccounts(
        accounts.map((a) => ({
          id: a.id!,
          name: a.name!,
          kind: a.kind!,
          balance_cents: a.balance_cents ?? 0,
          balance_source: a.balance_source ?? undefined,
          balance_complete: a.balance_complete ?? false,
          balance_estimated: a.balance_estimated ?? false,
          hidden: a.hidden ?? false,
          color: colors[a.name!],
        })),
      )}
    />
  );
}

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const jar = await cookies();
  const collapsed = jar.get(SIDEBAR_PREFERENCE)?.value === "1";
  return (
    <AccentProvider initial={accentPreference(jar.get(ACCENT_COOKIE)?.value)}>
      <SyncProvider available={!DEMO}>
        {/* One shell for every page, so moving between tabs never swaps the app's base styles. */}
        <div className="app-shell flex min-h-dvh">
          <Suspense fallback={<SidebarPlaceholder collapsed={collapsed} />}>
            <Sidebar collapsed={collapsed} />
          </Suspense>
          <main className="min-w-0 flex-1 px-4 pt-[calc(4.25rem+env(safe-area-inset-top))] pb-[calc(6rem+env(safe-area-inset-bottom))] lg:p-6">
            {DEMO && <DemoBanner />}
            <Suspense fallback={null}>
              <TopTabs />
            </Suspense>
            <PlaceholderHints ledgerBanner={ledgerBannerLines(jar.get(LEDGER_BANNER)?.value)}>
              <Suspense
                fallback={
                  <BackLink>
                    <PagePlaceholder />
                  </BackLink>
                }
              >
                <BackLink>{children}</BackLink>
              </Suspense>
            </PlaceholderHints>
          </main>
        </div>
        <Suspense fallback={null}>
          <MainNav />
        </Suspense>
        <Suspense fallback={null}>
          <NavFeedback />
        </Suspense>
        <ScrollReset />
      </SyncProvider>
    </AccentProvider>
  );
}
