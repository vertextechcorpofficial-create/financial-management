import { redirect } from "next/navigation";
import AgreementsModule from "@/modules/financial-management/consignment/AgreementsModule";
import { authorizeAgreements } from "@/modules/financial-management/consignment/agreements/server/access";
import { AgreementFailure } from "@/modules/financial-management/consignment/agreements/server/directus";

export default async function Page() {
  try {
    await authorizeAgreements();
  } catch (error) {
    if (error instanceof AgreementFailure && error.status === 401) redirect("/login?next=/fm/consignment/agreements");
    if (error instanceof AgreementFailure && error.status === 403) redirect("/fm");
    throw error;
  }
  return <AgreementsModule />;
}
