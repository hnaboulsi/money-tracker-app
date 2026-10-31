import { db, must } from "@/lib/supabase";
import { dateIn, fmtDate } from "@/lib/money";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { saveProgram, removeRecord } from "@/app/actions";
import { FlightsLedger } from "./flights-ledger";
import { PageHeader, GroupedList, Row, IconTile } from "@/components/ui";
import { LazyDetails, AddPanel, EditPanel, OverflowMenu } from "@/components/disclosure";

export default async function Points({ searchParams }: PageProps<"/points">) {
  const params = await searchParams,
    programs = must(
      await (await db()).from("points_programs").select("*").order("balance", { ascending: false }),
    );
  const updated = programs
    .map((p) => p.balance_updated_at)
    .sort()
    .at(-1);
  const group = (name: string) =>
    /capital one|american express|amex|chase/i.test(name)
      ? "Bank points"
      : /hilton|hyatt|marriott|radisson|ihg|wyndham|accor|choice/i.test(name)
        ? "Hotels"
        : "Airlines";
  const fields = (p?: (typeof programs)[number]) => (
    <>
      <input type="hidden" name="id" value={p?.id ?? ""} />
      <label className="label">
        Program
        <input name="name" required defaultValue={p?.name} className="input" />
      </label>
      <label className="label">
        Balance
        <input
          name="balance"
          inputMode="numeric"
          defaultValue={p?.balance ?? 0}
          className="input"
        />
      </label>
      <label className="label">
        Expires
        <input name="expires_on" type="date" defaultValue={p?.expires_on ?? ""} className="input" />
      </label>
    </>
  );
  return (
    <div className="ui-page ui-dashboard">
      <PageHeader
        title="Points"
        summary={
          programs.length ? (
            <>
              You hold{" "}
              <strong>
                {programs.length} point and mile balance{programs.length === 1 ? "" : "s"}
              </strong>
              {updated ? <>, last updated {fmtDate(dateIn(new Date(updated)))}</> : ""}.
            </>
          ) : (
            <>No point or mile balances yet.</>
          )
        }
        actions={
          <AddPanel label="+ Add program">
            <Form closeOnSuccess action={saveProgram} className="ui-form">
              {fields()}
              <button className="ui-button ui-button-primary">Add program</button>
            </Form>
          </AddPanel>
        }
      />
      {["Bank points", "Airlines", "Hotels"].map((title) => {
        const rows = programs.filter((p) => group(p.name) === title);
        return (
          rows.length > 0 && (
            <GroupedList key={title} title={title}>
              {rows.map((p) => (
                <LazyDetails
                  key={p.id}
                  id={`program-${p.id}`}
                  summary={
                    <Row
                      tile={
                        <IconTile
                          name={p.name}
                          kind={
                            group(p.name) === "Bank points"
                              ? "bankPoints"
                              : group(p.name) === "Hotels"
                                ? "hotel"
                                : "flight"
                          }
                        />
                      }
                      title={p.name}
                      value={p.balance.toLocaleString("en-US")}
                      caption={p.expires_on ? `Expires ${fmtDate(p.expires_on)}` : undefined}
                      trailing
                    />
                  }
                >
                  <EditPanel
                    form={
                      <AutoForm manual action={saveProgram} className="ui-form">
                        {fields(p)}
                      </AutoForm>
                    }
                    actions={
                      <OverflowMenu>
                        <Form action={removeRecord}>
                          <input type="hidden" name="table" value="points_programs" />
                          <input type="hidden" name="id" value={p.id} />
                          <button className="ui-destructive">Remove program</button>
                        </Form>
                      </OverflowMenu>
                    }
                  >
                    {p.memo && <p className="ui-secondary">{p.memo}</p>}
                  </EditPanel>
                </LazyDetails>
              ))}
            </GroupedList>
          )
        );
      })}
      <FlightsLedger
        flight={typeof params.flight === "string" ? params.flight : undefined}
        status={
          params.review === "1"
            ? "review"
            : typeof params.status === "string" &&
                ["upcoming", "flown", "cancelled", "review"].includes(params.status)
              ? (params.status as "upcoming" | "flown" | "cancelled" | "review")
              : "auto"
        }
        program={typeof params.program === "string" ? params.program : ""}
      />
    </div>
  );
}
