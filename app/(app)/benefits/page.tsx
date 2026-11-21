import { Followups } from "@/components/followups";
import { PageHeader } from "@/components/ui";

export default function Benefits() {
  return (
    <div className="ui-page">
      <PageHeader title="Expected refunds & reimbursements" />
      <Followups />
    </div>
  );
}
