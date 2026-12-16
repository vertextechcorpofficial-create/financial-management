"use client";

import * as React from "react";
import { useForm, type FieldPath } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form } from "@/components/ui/form";
import { ScrollArea } from "@/components/ui/scroll-area";
import type {
  CustomerFullProfile,
  CustomerMasterlistLookups,
} from "../types";
import {
  CustomerCreateSchema,
  CustomerUpdateSchema,
  getBlankCustomerFormValues,
  type CustomerFormValues,
} from "../schemas/customerMasterlist.schema";
import {
  ApiClientError,
  createCustomerApi,
  updateCustomerApi,
} from "../providers/fetchProvider";
import { bpsToPctInput, centavosToPhpInput } from "../utils/formatters";
import { Step1Identity } from "./wizard-steps/Step1Identity";
import { Step2AddressGeotag } from "./wizard-steps/Step2AddressGeotag";
import { Step3TaxProfile } from "./wizard-steps/Step3TaxProfile";
import { Step4Contacts } from "./wizard-steps/Step4Contacts";
import { Step5BillingPayment } from "./wizard-steps/Step5BillingPayment";
import { Step6ReviewSubmit } from "./wizard-steps/Step6ReviewSubmit";

interface CustomerRegistrationWizardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  editProfile: CustomerFullProfile | null;
  lookups: CustomerMasterlistLookups;
  onSuccess: (customerId: number) => void;
}

const WIZARD_STEPS = [
  { key: "identity", title: "Identity" },
  { key: "address", title: "Address & geotag" },
  { key: "tax", title: "Tax profile" },
  { key: "contacts", title: "Contacts" },
  { key: "billing", title: "Billing & payment" },
  { key: "review", title: "Review & submit" },
] as const;

const STEP_VALIDATION_FIELDS: Array<Array<FieldPath<CustomerFormValues>>> = [
  [
    "customerType",
    "registeredName",
    "tradeName",
    "registrationNo",
    "industry",
    "lineOfBusiness",
    "yearInBusiness",
  ],
  [
    "registeredAddress",
    "googleMapsLink",
    "latitude",
    "longitude",
    "billingSameAsRegistered",
    "billingAddress",
  ],
  [
    "birRegistration",
    "tin",
    "rdoCode",
    "vatTreatment",
    "vatExemptionLegalBasis",
    "vatCertificateValidUntil",
    "isWithholdingAgent",
    "defaultAtc",
  ],
  ["apContactName", "apContactPosition", "apContactEmail", "apContactMobile"],
  [
    "billingType",
    "paymentTerms",
    "creditLimitPhp",
    "discountMode",
    "discountValue",
    "discountAppliesTo",
    "partialPaymentsAllowed",
    "overpaymentPolicy",
    "smallOverpaymentThresholdPhp",
    "latePenaltyRatePct",
    "returnedCheckChargePhp",
    "invoiceSoaDelivery",
    "accountOwnerId",
    "gracePeriodDays",
    "autoApplyCredits",
    "subscriptionDraft",
  ],
  [],
];

function mapProfileToFormValues(profile: CustomerFullProfile): CustomerFormValues {
  const blank = getBlankCustomerFormValues();
  const discountVal =
    profile.discountMode === "PERCENT"
      ? bpsToPctInput(profile.discountValueCentsOrBps)
      : profile.discountMode === "FIXED"
        ? centavosToPhpInput(profile.discountValueCentsOrBps)
        : "";

  return {
    ...blank,
    customerType: profile.customerType || "",
    registeredName: profile.registeredName || "",
    tradeName: profile.tradeName || "",
    registrationNo: profile.registrationNo || "",
    industry: profile.industry || "",
    lineOfBusiness: profile.lineOfBusiness || "",
    yearInBusiness:
      profile.yearInBusiness !== null ? String(profile.yearInBusiness) : "",

    registeredAddress: { ...profile.registeredAddress },
    googleMapsLink: profile.googleMapsLink || "",
    latitude: profile.latitude !== null ? String(profile.latitude) : "",
    longitude: profile.longitude !== null ? String(profile.longitude) : "",
    billingSameAsRegistered: profile.billingSameAsRegistered,
    billingAddress: { ...profile.billingAddress },

    birRegistration: profile.birRegistration || "",
    tin: profile.tinFormatted || "",
    rdoCode: profile.rdoCode || "",
    vatTreatment: profile.vatTreatment || "",
    vatExemptionLegalBasis: profile.vatExemptionLegalBasis || "",
    vatCertificateValidUntil: profile.vatCertificateValidUntil || "",
    isWithholdingAgent: profile.isWithholdingAgent,
    defaultAtc: profile.defaultAtc || "",

    apContactName: profile.apContactName || "",
    apContactPosition: profile.apContactPosition || "",
    apContactEmail: profile.apContactEmail || "",
    apContactMobile: profile.apContactMobile || "",

    billingType: profile.billingType || "",
    paymentTerms: profile.paymentTerms || "",
    creditLimitPhp: centavosToPhpInput(profile.creditLimitCents),
    discountMode: profile.discountMode || "",
    discountValue: discountVal,
    discountAppliesTo: profile.discountAppliesTo || [],
    partialPaymentsAllowed: profile.partialPaymentsAllowed,
    overpaymentPolicy: profile.overpaymentPolicy || "",
    smallOverpaymentThresholdPhp: centavosToPhpInput(
      profile.smallOverpaymentThresholdCents,
    ),
    latePenaltyRatePct: bpsToPctInput(profile.latePenaltyRateBps),
    returnedCheckChargePhp: centavosToPhpInput(profile.returnedCheckChargeCents),
    invoiceSoaDelivery: profile.invoiceSoaDelivery || "",
    accountOwnerId:
      profile.accountOwnerId !== null ? String(profile.accountOwnerId) : "",
    gracePeriodDays:
      profile.gracePeriodDays !== null ? String(profile.gracePeriodDays) : "",
    autoApplyCredits: profile.autoApplyCredits,
  };
}

export function CustomerRegistrationWizardDialog({
  open,
  onOpenChange,
  mode,
  editProfile,
  lookups,
  onSuccess,
}: CustomerRegistrationWizardDialogProps) {
  const [step, setStep] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [apiError, setApiError] = React.useState<string | null>(null);

  const schema =
    mode === "create" ? CustomerCreateSchema : CustomerUpdateSchema;

  const form = useForm<CustomerFormValues>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(schema) as any,
    defaultValues: getBlankCustomerFormValues(),
  });

  React.useEffect(() => {
    if (open) {
      setStep(0);
      setApiError(null);
      if (mode === "edit" && editProfile) {
        form.reset(mapProfileToFormValues(editProfile));
      } else {
        form.reset(getBlankCustomerFormValues());
      }
    }
  }, [open, mode, editProfile, form]);

  const validateCurrentStep = async (): Promise<boolean> => {
    const fields = STEP_VALIDATION_FIELDS[step];
    if (!fields || fields.length === 0) return true;

    const valid = await form.trigger(fields);
    if (!valid) return false;

    // Cross-field checks per step (since superRefine runs on full form submit)
    if (step === 2) {
      const vt = form.getValues("vatTreatment");
      if (vt === "ZERO_RATED" || vt === "EXEMPT") {
        let ok = true;
        if (!form.getValues("vatExemptionLegalBasis").trim()) {
          form.setError("vatExemptionLegalBasis", {
            message: "Legal basis is required when not VATable.",
          });
          ok = false;
        }
        if (!form.getValues("vatCertificateValidUntil").trim()) {
          form.setError("vatCertificateValidUntil", {
            message: "Certificate validity date is required.",
          });
          ok = false;
        }
        if (!ok) return false;
      }
    }

    if (step === 4) {
      const bt = form.getValues("billingType");
      if (!bt) {
        form.setError("billingType", {
          message: "At least one billing type is required.",
        });
        return false;
      }

      const dm = form.getValues("discountMode");
      const dv = Number(form.getValues("discountValue").replace(/,/g, ""));
      if (dm === "PERCENT" && (!Number.isFinite(dv) || dv <= 0 || dv > 100)) {
        form.setError("discountValue", {
          message: "Enter a percentage between 0.01% and 100%.",
        });
        return false;
      }
      if (dm === "FIXED" && (!Number.isFinite(dv) || dv <= 0)) {
        form.setError("discountValue", {
          message: "Enter a fixed discount amount greater than ₱0.",
        });
        return false;
      }

      if (mode === "create" && (bt === "SUBSCRIPTION" || bt === "BOTH")) {
        const sub = form.getValues("subscriptionDraft");
        let ok = true;
        if (!sub?.planId) {
          form.setError("subscriptionDraft.planId", {
            message: "Select a subscription plan.",
          });
          ok = false;
        }
        if (!sub?.billingCycle) {
          form.setError("subscriptionDraft.billingCycle", {
            message: "Select a billing cycle.",
          });
          ok = false;
        }
        if (!sub?.startDate) {
          form.setError("subscriptionDraft.startDate", {
            message: "Select a start date.",
          });
          ok = false;
        }
        if (!ok) return false;
      }
    }

    return true;
  };

  const handleNext = async () => {
    setApiError(null);
    const ok = await validateCurrentStep();
    if (ok && step < WIZARD_STEPS.length - 1) {
      setStep((s) => s + 1);
    }
  };

  const handleSubmitForm = async (values: CustomerFormValues) => {
    setSubmitting(true);
    setApiError(null);

    try {
      if (mode === "create") {
        const res = await createCustomerApi(values);
        toast.success(
          res.draftSubscriptionNo
            ? `Customer ${res.customerCode} created as Active (Draft subscription ${res.draftSubscriptionNo} saved).`
            : `Customer ${res.customerCode} created as Active.`,
        );
        onOpenChange(false);
        onSuccess(res.customerId);
      } else if (editProfile) {
        const res = await updateCustomerApi(editProfile.id, values);
        toast.success(
          res.changesCount > 0
            ? `Saved ${res.changesCount} field update(s) to customer history.`
            : "Customer profile saved.",
        );
        onOpenChange(false);
        onSuccess(editProfile.id);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to save customer record.";
      setApiError(msg);
      if (
        err instanceof ApiClientError &&
        (err.status === 409 || msg.toLowerCase().includes("tin"))
      ) {
        setStep(2);
        form.setError("tin", { message: msg });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-6 py-4">
          <DialogTitle className="text-base font-bold">
            {mode === "create"
              ? "New customer registration"
              : `Edit customer · ${editProfile?.customerCode || ""}`}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Step {step + 1} of {WIZARD_STEPS.length}:{" "}
            <span className="font-medium text-foreground">
              {WIZARD_STEPS[step].title}
            </span>
          </DialogDescription>

          {/* 6-Step Progress Bar */}
          <div className="mt-3 grid grid-cols-6 gap-1.5 pt-1">
            {WIZARD_STEPS.map((s, idx) => {
              const isDone = idx < step;
              const isCurrent = idx === step;
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => {
                    if (idx < step || mode === "edit") setStep(idx);
                  }}
                  className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-[11px] transition-colors ${
                    isCurrent
                      ? "border-teal-600 bg-teal-600/10 font-semibold text-teal-700 dark:text-teal-300"
                      : isDone
                        ? "cursor-pointer border-emerald-500/40 bg-emerald-500/5 text-foreground"
                        : mode === "edit"
                          ? "cursor-pointer bg-muted/30 text-muted-foreground hover:bg-muted/60"
                          : "cursor-default bg-muted/20 text-muted-foreground"
                  }`}
                >
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] ${
                      isDone
                        ? "bg-emerald-600 text-white"
                        : isCurrent
                          ? "bg-teal-600 text-white"
                          : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {isDone ? <Check className="h-2.5 w-2.5" /> : idx + 1}
                  </span>
                  <span className="hidden truncate sm:inline">{s.title}</span>
                </button>
              );
            })}
          </div>
        </DialogHeader>

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(handleSubmitForm)}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="space-y-4 px-6 py-4">
                {apiError ? (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription className="text-xs">
                      {apiError}
                    </AlertDescription>
                  </Alert>
                ) : null}

                {step === 0 ? <Step1Identity form={form} /> : null}
                {step === 1 ? <Step2AddressGeotag form={form} /> : null}
                {step === 2 ? (
                  <Step3TaxProfile
                    form={form}
                    atcOptions={lookups.atcOptions}
                  />
                ) : null}
                {step === 3 ? <Step4Contacts form={form} /> : null}
                {step === 4 ? (
                  <Step5BillingPayment
                    form={form}
                    mode={mode}
                    accountOwners={lookups.accountOwners}
                    subscriptionPlans={lookups.subscriptionPlans}
                  />
                ) : null}
                {step === 5 ? (
                  <Step6ReviewSubmit
                    form={form}
                    mode={mode}
                    accountOwners={lookups.accountOwners}
                    subscriptionPlans={lookups.subscriptionPlans}
                    onJumpToStep={setStep}
                  />
                ) : null}
              </div>
            </div>

            <DialogFooter className="flex items-center justify-between border-t bg-muted/20 px-6 py-3 sm:justify-between">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  step === 0 ? onOpenChange(false) : setStep((s) => s - 1)
                }
                disabled={submitting}
                className="cursor-pointer gap-1 text-xs"
              >
                {step === 0 ? (
                  "Cancel"
                ) : (
                  <>
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Back
                  </>
                )}
              </Button>

              <div className="flex items-center gap-2">
                {step < WIZARD_STEPS.length - 1 ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleNext()}
                    className="cursor-pointer gap-1 bg-teal-600 text-xs text-white hover:bg-teal-700"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    size="sm"
                    disabled={submitting}
                    className="cursor-pointer gap-1.5 bg-teal-600 text-xs text-white hover:bg-teal-700"
                  >
                    {submitting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : null}
                    {mode === "create" ? "Create customer" : "Save changes"}
                  </Button>
                )}
              </div>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
