"use client";
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OnboardingPayees } from "./components/OnboardingPayees";
import { OnboardingFunds } from "./components/OnboardingFunds";
import { OnboardingConfiguration } from "./components/OnboardingConfiguration";
import { PettyCashPageHeader } from "./components/PettyCashPageHeader";

export default function PettyCashOnboardingModule({ canSubmitFund, canEditFunds, canDeleteFunds, canEditSettings, canManagePayees }: { canSubmitFund: boolean; canEditFunds: boolean; canDeleteFunds: boolean; canEditSettings: boolean; canManagePayees: boolean }) {
  const [settingsRevision, setSettingsRevision] = useState(0);
  return <section className="space-y-5"><PettyCashPageHeader title="Onboarding" description="Request new funds and maintain registered payees. A new fund stays inactive until it is approved." />
    {canEditSettings && <OnboardingConfiguration onChanged={() => setSettingsRevision(value => value + 1)} />}
    <Tabs defaultValue="funds"><TabsList className="h-auto w-fit max-w-full flex-wrap justify-start gap-1">
      <TabsTrigger value="funds">Fund requests</TabsTrigger>{canManagePayees && <TabsTrigger value="payees">Payees</TabsTrigger>}
    </TabsList>
      <TabsContent value="funds"><OnboardingFunds key={settingsRevision} canSubmit={canSubmitFund} canEdit={canEditFunds} canDelete={canDeleteFunds} /></TabsContent>{canManagePayees && <TabsContent value="payees"><OnboardingPayees /></TabsContent>}
    </Tabs>
  </section>;
}
