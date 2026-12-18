import { redirect } from "next/navigation";
import PoliciesModule from "@/modules/financial-management/consignment/policies/PoliciesModule";
import { authorizePolicies } from "@/modules/financial-management/consignment/policies/server/access";
import { PolicyFailure } from "@/modules/financial-management/consignment/policies/server/directus";

export default async function Page() {
  try {
    await authorizePolicies();
  } catch (error) {
    if (error instanceof PolicyFailure && error.status === 401) redirect("/login?next=/fm/consignment/policies");
    if (error instanceof PolicyFailure && error.status === 403) redirect("/fm");
    throw error;
  }
  return <PoliciesModule />;
}
