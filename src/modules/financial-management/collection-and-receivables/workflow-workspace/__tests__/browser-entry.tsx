import React from "react";
import { createRoot } from "react-dom/client";
import { CollectionFollowUpsModule as CollectionFollowUpsPage } from "../../collection-follow-ups";
import { SubscriptionPlansModule as SubscriptionPlansPage } from "../../subscription-plans";
import { PeriodCloseEclModule as PeriodCloseEclPage } from "../../period-close-ecl";

const Page = location.pathname.endsWith("subscription-plans")
  ? SubscriptionPlansPage
  : location.pathname.endsWith("period-close-ecl")
    ? PeriodCloseEclPage
    : CollectionFollowUpsPage;

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Page />
  </React.StrictMode>,
);
