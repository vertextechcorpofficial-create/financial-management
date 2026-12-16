import { z } from "zod";
import { TIN_FULL_REGEX } from "../utils/formatters";

export const CustomerTypeEnum = z.enum([
  "CORPORATION",
  "PARTNERSHIP",
  "SOLE_PROPRIETORSHIP",
  "INDIVIDUAL",
  "GOVERNMENT_GOCC",
  "NON_STOCK_NON_PROFIT",
  "COOPERATIVE",
]);

export const BirRegistrationEnum = z.enum(["VAT_REGISTERED", "NON_VAT"]);

export const VatTreatmentEnum = z.enum(["VATABLE", "ZERO_RATED", "EXEMPT"]);

export const BillingTypeEnum = z.enum(["ONE_TIME", "SUBSCRIPTION", "BOTH"]);

export const PaymentTermCodeEnum = z.enum([
  "COD",
  "NET_7",
  "NET_15",
  "NET_30",
  "NET_45",
  "NET_60",
]);

export const DiscountModeEnum = z.enum(["NONE", "PERCENT", "FIXED"]);

export const DiscountApplicableDocEnum = z.enum([
  "SALES",
  "SERVICE",
  "SUBSCRIPTION",
]);

export const OverpaymentPolicyEnum = z.enum([
  "RETAIN_CREDIT",
  "REFUND",
  "OTHER_INCOME",
  "CASHIER_DECIDES",
]);

export const InvoiceSoaDeliveryEnum = z.enum(["EMAIL", "PRINT", "BOTH"]);

export const SubscriptionCycleEnum = z.enum([
  "MONTHLY",
  "QUARTERLY",
  "SEMI_ANNUAL",
  "ANNUAL",
]);

export const PsgcAddressSchema = z.object({
  regionCode: z.string().trim().max(32).default(""),
  regionName: z.string().trim().max(120).default(""),
  provinceCode: z.string().trim().max(32).default(""),
  provinceName: z.string().trim().max(120).default(""),
  cityCode: z.string().trim().max(32).default(""),
  cityName: z.string().trim().max(120).default(""),
  brgyCode: z.string().trim().max(32).default(""),
  brgyName: z.string().trim().max(120).default(""),
  street: z.string().trim().max(255).default(""),
  unitBuilding: z.string().trim().max(160).default(""),
  zipCode: z.string().trim().max(20).default(""),
  landmark: z.string().trim().max(255).default(""),
});

export const SubscriptionDraftSetupSchema = z.object({
  planId: z.string().trim().max(64).default(""),
  billingCycle: z.union([SubscriptionCycleEnum, z.literal("")]).default(""),
  startDate: z.string().trim().max(20).default(""),
  customAmountPhp: z.string().trim().max(32).default(""),
  gracePeriodDays: z.string().trim().max(10).default("7"),
  autoApplyCredits: z.boolean().default(false),
});

const BaseCustomerFormObjectSchema = z.object({
  // Step 1: Identity
  customerType: z.union([CustomerTypeEnum, z.literal("")]).default(""),
  registeredName: z
    .string()
    .trim()
    .min(1, "Registered name is required.")
    .max(255, "Registered name must be 255 characters or less."),
  tradeName: z.string().trim().max(255).default(""),
  registrationNo: z.string().trim().max(100).default(""),
  industry: z.string().trim().max(120).default(""),
  lineOfBusiness: z.string().trim().max(180).default(""),
  yearInBusiness: z
    .string()
    .trim()
    .max(4)
    .refine(
      (val) => {
        if (!val) return true;
        const yr = Number(val);
        return Number.isInteger(yr) && yr >= 1800 && yr <= 2100;
      },
      { message: "Enter a valid 4-digit year (1800–2100)." },
    )
    .default(""),

  // Step 2: Address & Geotag
  registeredAddress: PsgcAddressSchema.default({
    regionCode: "",
    regionName: "",
    provinceCode: "",
    provinceName: "",
    cityCode: "",
    cityName: "",
    brgyCode: "",
    brgyName: "",
    street: "",
    unitBuilding: "",
    zipCode: "",
    landmark: "",
  }),
  googleMapsLink: z.string().trim().max(1000).default(""),
  latitude: z
    .string()
    .trim()
    .max(32)
    .refine(
      (v) => !v || (Number.isFinite(Number(v)) && Number(v) >= -90 && Number(v) <= 90),
      { message: "Latitude must be between -90 and 90." },
    )
    .default(""),
  longitude: z
    .string()
    .trim()
    .max(32)
    .refine(
      (v) =>
        !v || (Number.isFinite(Number(v)) && Number(v) >= -180 && Number(v) <= 180),
      { message: "Longitude must be between -180 and 180." },
    )
    .default(""),
  billingSameAsRegistered: z.boolean().default(true),
  billingAddress: PsgcAddressSchema.default({
    regionCode: "",
    regionName: "",
    provinceCode: "",
    provinceName: "",
    cityCode: "",
    cityName: "",
    brgyCode: "",
    brgyName: "",
    street: "",
    unitBuilding: "",
    zipCode: "",
    landmark: "",
  }),

  // Step 3: Tax Profile
  birRegistration: z.union([BirRegistrationEnum, z.literal("")]).default(""),
  tin: z
    .string()
    .trim()
    .refine((val) => !val || TIN_FULL_REGEX.test(val), {
      message: "TIN must follow 000-000-000-00000 format (include 5-digit branch code).",
    })
    .default(""),
  rdoCode: z.string().trim().max(16).default(""),
  vatTreatment: z.union([VatTreatmentEnum, z.literal("")]).default(""),
  vatExemptionLegalBasis: z.string().trim().max(255).default(""),
  vatCertificateValidUntil: z.string().trim().max(20).default(""),
  isWithholdingAgent: z.boolean().default(false),
  defaultAtc: z.string().trim().max(32).default(""),

  // Step 4: Contacts (AP Contact)
  apContactName: z.string().trim().max(160).default(""),
  apContactPosition: z.string().trim().max(120).default(""),
  apContactEmail: z
    .string()
    .trim()
    .max(160)
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
      message: "Enter a valid email address.",
    })
    .default(""),
  apContactMobile: z.string().trim().max(32).default(""),

  // Step 5: Billing & Payment
  billingType: z.union([BillingTypeEnum, z.literal("")]).default(""),
  paymentTerms: z.union([PaymentTermCodeEnum, z.literal("")]).default(""),
  creditLimitPhp: z
    .string()
    .trim()
    .max(32)
    .refine(
      (v) => !v || (Number.isFinite(Number(v.replace(/,/g, ""))) && Number(v.replace(/,/g, "")) >= 0),
      { message: "Credit limit must be a non-negative amount." },
    )
    .default(""),
  discountMode: z.union([DiscountModeEnum, z.literal("")]).default(""),
  discountValue: z
    .string()
    .trim()
    .max(32)
    .refine(
      (v) => !v || (Number.isFinite(Number(v.replace(/,/g, ""))) && Number(v.replace(/,/g, "")) >= 0),
      { message: "Discount value must be a non-negative number." },
    )
    .default(""),
  discountAppliesTo: z.array(DiscountApplicableDocEnum).default([]),
  partialPaymentsAllowed: z.boolean().default(true),
  overpaymentPolicy: z.union([OverpaymentPolicyEnum, z.literal("")]).default(""),
  smallOverpaymentThresholdPhp: z
    .string()
    .trim()
    .max(32)
    .refine(
      (v) => !v || (Number.isFinite(Number(v.replace(/,/g, ""))) && Number(v.replace(/,/g, "")) >= 0),
      { message: "Threshold must be a non-negative amount." },
    )
    .default(""),
  latePenaltyRatePct: z
    .string()
    .trim()
    .max(16)
    .refine(
      (v) => !v || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100),
      { message: "Penalty rate must be between 0% and 100%." },
    )
    .default(""),
  returnedCheckChargePhp: z
    .string()
    .trim()
    .max(32)
    .refine(
      (v) => !v || (Number.isFinite(Number(v.replace(/,/g, ""))) && Number(v.replace(/,/g, "")) >= 0),
      { message: "Returned-check charge must be a non-negative amount." },
    )
    .default(""),
  invoiceSoaDelivery: z.union([InvoiceSoaDeliveryEnum, z.literal("")]).default(""),
  accountOwnerId: z.string().trim().max(32).default(""),
  gracePeriodDays: z
    .string()
    .trim()
    .max(10)
    .refine(
      (v) => !v || (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 365),
      { message: "Grace period must be whole days (0–365)." },
    )
    .default(""),
  autoApplyCredits: z.boolean().default(false),

  // Optional wizard initial subscription draft
  subscriptionDraft: SubscriptionDraftSetupSchema.optional(),
});

function applySharedRefinements(
  data: z.infer<typeof BaseCustomerFormObjectSchema>,
  ctx: z.RefinementCtx,
  requireSubscriptionDraft: boolean,
) {
  if (!data.billingType) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["billingType"],
      message: "At least one billing type is required.",
    });
  }

  if (data.vatTreatment === "ZERO_RATED" || data.vatTreatment === "EXEMPT") {
    if (!data.vatExemptionLegalBasis.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["vatExemptionLegalBasis"],
        message: "Legal basis is required when VAT treatment is zero-rated or exempt.",
      });
    }
    if (!data.vatCertificateValidUntil.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["vatCertificateValidUntil"],
        message: "Certificate validity date is required when not VATable.",
      });
    }
  }

  if (data.discountMode === "PERCENT") {
    const pct = Number(data.discountValue.replace(/,/g, ""));
    if (!data.discountValue || !Number.isFinite(pct) || pct <= 0 || pct > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Enter a percentage discount between 0.01% and 100%.",
      });
    }
  } else if (data.discountMode === "FIXED") {
    const amt = Number(data.discountValue.replace(/,/g, ""));
    if (!data.discountValue || !Number.isFinite(amt) || amt <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountValue"],
        message: "Enter a fixed discount amount greater than ₱0.",
      });
    }
  }

  if (
    requireSubscriptionDraft &&
    (data.billingType === "SUBSCRIPTION" || data.billingType === "BOTH")
  ) {
    const sub = data.subscriptionDraft;
    if (!sub?.planId?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["subscriptionDraft", "planId"],
        message: "Select a subscription plan for the initial draft subscription.",
      });
    }
    if (!sub?.billingCycle) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["subscriptionDraft", "billingCycle"],
        message: "Select a billing cycle.",
      });
    }
    if (!sub?.startDate?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["subscriptionDraft", "startDate"],
        message: "Select a subscription start date.",
      });
    }
  }
}

export const CustomerCreateSchema = BaseCustomerFormObjectSchema.superRefine(
  (data, ctx) => applySharedRefinements(data, ctx, true),
);

export const CustomerUpdateSchema = BaseCustomerFormObjectSchema.superRefine(
  (data, ctx) => applySharedRefinements(data, ctx, false),
);

export const CustomerStatusToggleSchema = z
  .object({
    action: z.enum(["deactivate", "reactivate"]),
    reason: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === "deactivate" && (!data.reason || !data.reason.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "A deactivation reason is required.",
      });
    }
  });

export const CustomerListQuerySchema = z.object({
  search: z.string().trim().max(150).default(""),
  status: z.enum(["ALL", "ACTIVE", "INACTIVE"]).default("ALL"),
  billingType: z.enum(["ALL", "ONE_TIME", "SUBSCRIPTION", "BOTH"]).default("ALL"),
  vatRegistration: z.enum(["ALL", "VAT_REGISTERED", "NON_VAT"]).default("ALL"),
  withOverdue: z
    .preprocess((v) => v === "true" || v === "1" || v === true, z.boolean())
    .default(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(100).default(20),
  includeLookups: z
    .preprocess((v) => v === "true" || v === "1" || v === true, z.boolean())
    .default(false),
});

export type CustomerFormValues = z.infer<typeof BaseCustomerFormObjectSchema>;
export type CustomerStatusTogglePayload = z.infer<typeof CustomerStatusToggleSchema>;

/**
 * Per specification (pages 5 & 10):
 * Customer type, BIR registration, payment terms, account owner, penalty rate,
 * returned-check charge, overpayment policy, discount type and credit limit
 * MUST all start blank so every value is chosen on purpose.
 */
export function getBlankCustomerFormValues(): CustomerFormValues {
  const todayIso = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Manila",
  }).format(new Date());

  return {
    customerType: "",
    registeredName: "",
    tradeName: "",
    registrationNo: "",
    industry: "",
    lineOfBusiness: "",
    yearInBusiness: "",

    registeredAddress: {
      regionCode: "",
      regionName: "",
      provinceCode: "",
      provinceName: "",
      cityCode: "",
      cityName: "",
      brgyCode: "",
      brgyName: "",
      street: "",
      unitBuilding: "",
      zipCode: "",
      landmark: "",
    },
    googleMapsLink: "",
    latitude: "",
    longitude: "",
    billingSameAsRegistered: true,
    billingAddress: {
      regionCode: "",
      regionName: "",
      provinceCode: "",
      provinceName: "",
      cityCode: "",
      cityName: "",
      brgyCode: "",
      brgyName: "",
      street: "",
      unitBuilding: "",
      zipCode: "",
      landmark: "",
    },

    birRegistration: "",
    tin: "",
    rdoCode: "",
    vatTreatment: "",
    vatExemptionLegalBasis: "",
    vatCertificateValidUntil: "",
    isWithholdingAgent: false,
    defaultAtc: "",

    apContactName: "",
    apContactPosition: "",
    apContactEmail: "",
    apContactMobile: "",

    billingType: "",
    paymentTerms: "",
    creditLimitPhp: "",
    discountMode: "",
    discountValue: "",
    discountAppliesTo: [],
    partialPaymentsAllowed: true,
    overpaymentPolicy: "",
    smallOverpaymentThresholdPhp: "",
    latePenaltyRatePct: "",
    returnedCheckChargePhp: "",
    invoiceSoaDelivery: "",
    accountOwnerId: "",
    gracePeriodDays: "",
    autoApplyCredits: false,

    subscriptionDraft: {
      planId: "",
      billingCycle: "",
      startDate: todayIso,
      customAmountPhp: "",
      gracePeriodDays: "7",
      autoApplyCredits: false,
    },
  };
}
