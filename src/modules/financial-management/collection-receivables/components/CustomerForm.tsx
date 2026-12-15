"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type {
  Address,
  ARState,
  Customer,
  CustomerInput,
  Cycle,
  SubscriptionInput,
} from "../types";
import { blankCustomer } from "../domain/engine";
import {
  CheckField,
  Field,
  FormGrid,
  MoneyField,
  SearchSelect,
  SelectField,
  TextField,
} from "./controls";

const STEPS = [
  "Identity",
  "Address & Geotag",
  "Tax Profile",
  "Contacts",
  "Billing & Payment",
  "Review",
];
export function CustomerForm({
  state,
  current,
  onSave,
  busy,
}: {
  state: ARState;
  current?: Customer;
  onSave: (
    input: CustomerInput,
    subscription?: Omit<SubscriptionInput, "customerId">,
  ) => Promise<void>;
  busy: boolean;
}) {
  const [input, setInput] = useState<CustomerInput>(current || blankCustomer());
  const [step, setStep] = useState(0);
  const [createSub, setCreateSub] = useState(false);
  const [subscription, setSubscription] = useState<
    Omit<SubscriptionInput, "customerId">
  >({
    planId: "",
    cycle: 1,
    start: state.businessDate,
    rate: 0,
    pricingNote: "",
  });
  const change = <K extends keyof CustomerInput>(
    key: K,
    value: CustomerInput[K],
  ) => setInput((previous) => ({ ...previous, [key]: value }));
  const addressFields = (key: "address" | "billingAddress") => (
    <FormGrid>
      {(
        [
          "region",
          "province",
          "city",
          "barangay",
          "street",
          "unit",
          "zip",
          "landmark",
        ] as const
      ).map((field) => (
        <TextField
          key={field}
          label={`${key === "billingAddress" ? "Billing " : ""}${field}`}
          value={input[key][field]}
          onChange={(value) => change(key, { ...input[key], [field]: value })}
        />
      ))}
      {(["latitude", "longitude"] as const).map((field) => (
        <TextField
          key={field}
          label={field}
          type="number"
          value={
            input[key][field] === undefined ? "" : String(input[key][field])
          }
          onChange={(value) =>
            change(key, {
              ...input[key],
              [field]: value === "" ? undefined : Number(value),
            } as Address)
          }
        />
      ))}
    </FormGrid>
  );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(input, createSub ? subscription : undefined);
      }}
      className="space-y-5"
    >
      <ol className="flex flex-wrap gap-2">
        {STEPS.map((title, index) => (
          <li key={title}>
            <Button
              type="button"
              variant={step === index ? "default" : "outline"}
              size="sm"
              onClick={() => setStep(index)}
            >
              {index + 1}. {title}
            </Button>
          </li>
        ))}
      </ol>
      {step === 0 && (
        <FormGrid>
          <SearchSelect
            label="Customer type"
            value={input.customerType}
            options={[
              "Corporation",
              "Partnership",
              "Sole Proprietorship",
              "Individual (non-business)",
              "Government Agency / GOCC",
              "Non-Stock Non-Profit",
              "Cooperative",
            ].map((value) => ({ value, label: value }))}
            onChange={(value) => change("customerType", value)}
          />
          <TextField
            label="Registered name *"
            value={input.name}
            onChange={(v) => change("name", v)}
          />
          <TextField
            label="Trade name"
            value={input.tradeName}
            onChange={(v) => change("tradeName", v)}
          />
          <TextField
            label="SEC / registration no. (optional)"
            value={input.registrationNo}
            onChange={(v) => change("registrationNo", v)}
          />
          <TextField
            label="Industry"
            value={input.industry}
            onChange={(v) => change("industry", v)}
          />
          <TextField
            label="Line of business"
            value={input.businessLine}
            onChange={(v) => change("businessLine", v)}
          />
          <TextField
            label="Year started"
            type="number"
            value={
              input.yearStarted === undefined ? "" : String(input.yearStarted)
            }
            onChange={(v) => change("yearStarted", v ? Number(v) : undefined)}
          />
        </FormGrid>
      )}
      {step === 1 && (
        <div className="space-y-4">
          <p className="text-sm text-slate-500">
            Enter registered address. PSGC lookup is not connected; coordinates
            are optional.
          </p>
          {addressFields("address")}
          <CheckField
            label="Billing same as registered address"
            checked={input.billingSame}
            onChange={(v) => change("billingSame", v)}
          />
          {!input.billingSame && addressFields("billingAddress")}
        </div>
      )}
      {step === 2 && (
        <FormGrid>
          <SearchSelect
            label="BIR registration"
            value={input.birRegistration}
            options={[
              { value: "VAT", label: "VAT-registered" },
              { value: "NONVAT", label: "Non-VAT" },
            ]}
            onChange={(v) =>
              change("birRegistration", v as CustomerInput["birRegistration"])
            }
          />
          <TextField
            label="TIN (000-000-000-00000, optional)"
            value={input.tin}
            onChange={(v) => change("tin", v)}
          />
          <TextField
            label="RDO code"
            value={input.rdo}
            onChange={(v) => change("rdo", v)}
          />
          <SearchSelect
            label="VAT treatment of sales"
            value={input.vat}
            options={[
              { value: "VAT", label: "VATable" },
              { value: "ZERO", label: "Zero-rated" },
              { value: "EXEMPT", label: "Exempt" },
            ]}
            onChange={(v) => change("vat", v as CustomerInput["vat"])}
          />
          {input.vat !== "VAT" && (
            <>
              <TextField
                label="Legal basis *"
                value={input.legalBasis}
                onChange={(v) => change("legalBasis", v)}
              />
              <TextField
                label="Certificate valid until *"
                type="date"
                value={input.certificateUntil}
                onChange={(v) => change("certificateUntil", v)}
              />
            </>
          )}
          <CheckField
            label="Withholding agent"
            checked={input.withholdingAgent}
            onChange={(v) => change("withholdingAgent", v)}
          />
          <SearchSelect
            label="Default ATC"
            value={input.atc}
            options={["WC158", "WC160", "WC100"].map((value) => ({
              value,
              label: value,
            }))}
            onChange={(v) => change("atc", v)}
          />
        </FormGrid>
      )}
      {step === 3 && (
        <FormGrid>
          <TextField
            label="AP contact name"
            value={input.contactName}
            onChange={(v) => change("contactName", v)}
          />
          <TextField
            label="Position"
            value={input.contactPosition}
            onChange={(v) => change("contactPosition", v)}
          />
          <TextField
            label="Email"
            type="email"
            value={input.email}
            onChange={(v) => change("email", v)}
          />
          <TextField
            label="Mobile"
            value={input.mobile}
            onChange={(v) => change("mobile", v)}
          />
        </FormGrid>
      )}
      {step === 4 && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-5">
            {(["ONE_TIME", "SUBSCRIPTION"] as const).map((value) => (
              <CheckField
                key={value}
                label={
                  value === "ONE_TIME"
                    ? "One-time sales / services"
                    : "Subscription"
                }
                checked={input.billingTypes.includes(value)}
                onChange={(checked) =>
                  change(
                    "billingTypes",
                    checked
                      ? [...input.billingTypes, value]
                      : input.billingTypes.filter((t) => t !== value),
                  )
                }
              />
            ))}
          </div>
          <FormGrid>
            <SearchSelect
              label="Payment terms"
              value={input.terms === null ? "" : String(input.terms)}
              options={[0, 7, 15, 30, 45, 60].map((n) => ({
                value: String(n),
                label: n === 0 ? "Due on receipt" : `Net ${n}`,
              }))}
              onChange={(v) => change("terms", v === "" ? null : Number(v))}
            />
            <MoneyField
              label="Credit limit (blank / 0 = no limit)"
              value={input.creditLimit}
              nullable
              onChange={(v) => change("creditLimit", v)}
            />
            <TextField
              label="Account owner"
              value={input.owner}
              onChange={(v) => change("owner", v)}
            />
            <SearchSelect
              label="Overpayment policy"
              value={input.overpayment || ""}
              options={["CREDIT", "REFUND", "INCOME", "ASK"].map((value) => ({
                value,
                label: value === "ASK" ? "Cashier decides" : value,
              }))}
              onChange={(v) =>
                change(
                  "overpayment",
                  v ? (v as CustomerInput["overpayment"]) : null,
                )
              }
            />
            <MoneyField
              label="Small overpayment to income threshold"
              value={input.smallOverpayment}
              nullable
              onChange={(v) => change("smallOverpayment", v)}
            />
            <TextField
              label="Monthly penalty % (blank = company 2%)"
              value={
                input.penaltyBps === null ? "" : String(input.penaltyBps / 100)
              }
              onChange={(v) =>
                change(
                  "penaltyBps",
                  v === "" ? null : Number((Number(v) * 100).toFixed(8)),
                )
              }
            />
            <MoneyField
              label="Returned-check charge (blank = PHP 1,000)"
              value={input.bounceFee}
              nullable
              onChange={(v) => change("bounceFee", v)}
            />
            <SearchSelect
              label="Discount type"
              value={input.discount?.type || ""}
              options={[
                { value: "NONE", label: "No discount" },
                { value: "PERCENT", label: "Percentage per line" },
                { value: "FIXED", label: "Fixed amount per line" },
              ]}
              onChange={(v) =>
                change(
                  "discount",
                  v
                    ? {
                        type: v as "NONE" | "PERCENT" | "FIXED",
                        value: 0,
                        applies: ["SALES", "SERVICE", "SUBSCRIPTION"],
                      }
                    : null,
                )
              }
            />
            {input.discount?.type === "PERCENT" && (
              <TextField
                label="Discount %"
                value={String(input.discount.value)}
                onChange={(v) =>
                  change("discount", { ...input.discount!, value: Number(v) })
                }
              />
            )}
            {input.discount?.type === "FIXED" && (
              <MoneyField
                label="Discount amount per line"
                value={input.discount.value}
                onChange={(v) =>
                  change("discount", { ...input.discount!, value: v ?? 0 })
                }
              />
            )}
            <TextField
              label="Grace days before suspension (blank = 7)"
              type="number"
              value={input.grace === null ? "" : String(input.grace)}
              onChange={(v) => change("grace", v === "" ? null : Number(v))}
            />
            <SearchSelect
              label="Invoice delivery"
              value={input.invoiceDelivery}
              options={["Email", "Printed / courier", "Both"].map((value) => ({
                value,
                label: value,
              }))}
              onChange={(v) => change("invoiceDelivery", v)}
            />
            <SearchSelect
              label="SOA delivery"
              value={input.soaDelivery}
              options={["Email", "Printed / courier", "Both"].map((value) => ({
                value,
                label: value,
              }))}
              onChange={(v) => change("soaDelivery", v)}
            />
          </FormGrid>
          <CheckField
            label="Partial payments allowed"
            checked={input.partial}
            onChange={(v) => change("partial", v)}
          />
          <CheckField
            label="Automatically apply credits to subscription bills"
            checked={input.autoApply}
            onChange={(v) => change("autoApply", v)}
          />
          {input.discount && (
            <Field label="Discount applies to">
              <div className="flex flex-wrap gap-4">
                {(["SALES", "SERVICE", "SUBSCRIPTION"] as const).map((kind) => (
                  <CheckField
                    key={kind}
                    label={kind}
                    checked={input.discount!.applies.includes(kind)}
                    onChange={(on) =>
                      change("discount", {
                        ...input.discount!,
                        applies: on
                          ? [...input.discount!.applies, kind]
                          : input.discount!.applies.filter((k) => k !== kind),
                      })
                    }
                  />
                ))}
              </div>
            </Field>
          )}
          {!current && input.billingTypes.includes("SUBSCRIPTION") && (
            <>
              <CheckField
                label="Create initial subscription as Draft"
                checked={createSub}
                onChange={setCreateSub}
              />
              {createSub && (
                <FormGrid>
                  <SearchSelect
                    label="Initial plan"
                    value={subscription.planId}
                    options={state.plans
                      .filter((p) => p.status === "Active")
                      .map((p) => ({ value: p.id, label: p.name }))}
                    onChange={(planId) => {
                      const plan = state.plans.find((p) => p.id === planId);
                      setSubscription({
                        ...subscription,
                        planId,
                        rate: (plan?.monthlyPrice || 0) * subscription.cycle,
                      });
                    }}
                  />
                  <SelectField
                    label="Cycle"
                    value={String(subscription.cycle)}
                    options={[1, 3, 6, 12].map((n) => ({
                      value: String(n),
                      label: `${n} month(s)`,
                    }))}
                    onChange={(v) =>
                      setSubscription({
                        ...subscription,
                        cycle: Number(v) as Cycle,
                      })
                    }
                  />
                  <TextField
                    label="Start date"
                    type="date"
                    value={subscription.start}
                    onChange={(v) =>
                      setSubscription({ ...subscription, start: v })
                    }
                  />
                  <MoneyField
                    key={`${subscription.planId}-${subscription.cycle}`}
                    label="Cycle amount VAT-inclusive"
                    value={subscription.rate}
                    onChange={(v) =>
                      setSubscription({ ...subscription, rate: v ?? 0 })
                    }
                  />
                  <TextField
                    label="Pricing note"
                    value={subscription.pricingNote}
                    onChange={(v) =>
                      setSubscription({ ...subscription, pricingNote: v })
                    }
                  />
                </FormGrid>
              )}
            </>
          )}
        </div>
      )}
      {step === 5 && (
        <div className="space-y-3 rounded-xl bg-slate-50 p-5 text-sm">
          <h3 className="font-semibold">
            {input.name || "Registered name missing"}
          </h3>
          <p>
            {input.customerType} | {input.tin || "No TIN entered"} | {input.vat}
          </p>
          <p>
            {input.address.street}, {input.address.barangay},{" "}
            {input.address.city}
          </p>
          <p>
            Billing: {input.billingTypes.join(", ") || "Not selected"}. Terms:{" "}
            {input.terms === null ? "Not selected" : input.terms}. Owner:{" "}
            {input.owner || "Not selected"}.
          </p>
          <p>
            {input.email} | {input.mobile}
          </p>
          <p>
            New customers become Active immediately. Initial subscriptions
            remain Draft until independently approved.
          </p>
        </div>
      )}
      <div className="flex justify-between border-t pt-4">
        <Button
          type="button"
          variant="outline"
          disabled={!step}
          onClick={() => setStep(step - 1)}
        >
          Back
        </Button>
        {step < 5 ? (
          <Button type="button" onClick={() => setStep(step + 1)}>
            Continue
          </Button>
        ) : (
          <Button disabled={busy} type="submit">
            {current ? "Save Customer" : "Create Customer"}
          </Button>
        )}
      </div>
    </form>
  );
}
