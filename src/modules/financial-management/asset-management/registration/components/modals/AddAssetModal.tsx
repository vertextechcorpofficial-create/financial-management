"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import imageCompression from "browser-image-compression";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import React, { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { useForm, type Resolver } from "react-hook-form";
import { toast } from "sonner";
import { format } from "date-fns";
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  Plus,
  UploadCloud,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { SearchableSelect } from "../SearchableSelect";
import { DualDateInput } from "../DualDateInput";
import { CurrencyInput } from "../CurrencyInput";
import {
  AcquisitionSourceSection,
  allocateSharedCost,
  type AcquisitionSectionState,
} from "../AcquisitionSourceSection";
import { assetService } from "../../services/assetService";
import {
  assetFormSchema,
  AssetFormValues,
  AssetTableData,
  Department,
  ItemClassification,
  ItemType,
  User,
  AssetCondition,
  DepreciationMethodOption,
} from "../../types";

interface AddAssetModalPrefill {
  rfid_code?: string;
  item_name?: string;
  serial?: string;
  lockRfid?: boolean;
}

interface AddAssetModalProps {
  onSuccess: () => void;
  onLocalAppend: (asset: AssetTableData) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  prefill?: AddAssetModalPrefill | null;
}

interface AssetItem {
  id: number;
  item_name: string;
  item_type?: { type_name?: string };
  item_classification?: { classification_name?: string };
  brand?: string;
  model?: string;
  default_cost?: number;
  default_life?: number;
}

const DEFAULT_DEPRECIATION_METHODS: DepreciationMethodOption[] = [
  { id: 1, code: "SL", name: "Straight-line" },
  { id: 2, code: "DDB", name: "Double-declining balance" },
  { id: 3, code: "SYD", name: "Sum-of-the-years' digits" },
  { id: 4, code: "UOP", name: "Units of production" },
  { id: 5, code: "NONE", name: "Non-depreciable" },
];

function getInitialFormValues(): AssetFormValues {
  const today = new Date();
  return {
    item_name: "",
    item_type: "",
    item_classification: "",
    asset_tag: "",
    rfid_code: "",
    barcode: "",
    serial: "",
    brand: "",
    model: "",
    department: 0,
    employee: null,
    location: "",
    date_acquired: today,
    available_for_use_date: today,
    warranty_until: null,
    cost_per_item: undefined as unknown as number,
    life_span: undefined as unknown as number,
    condition: "",
    security_tag: "",
    supplier_name: "",
    invoice_no: "",
    po_no: "",
    remarks: "",
    depreciation_method: "Straight-line",
    residual_value: 0,
    total_units: null,
    units_per_year: null,
    is_active_warning: 0,
  };
}

export default function AddAssetModal({
  onSuccess,
  onLocalAppend,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  hideTrigger = false,
  prefill = null,
}: AddAssetModalProps) {
  const searchParams = useSearchParams();
  const hasAppliedQueryPrefillRef = useRef(false);
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOnOpenChange) {
        controlledOnOpenChange(next);
      } else {
        setInternalOpen(next);
      }
    },
    [controlledOnOpenChange]
  );
  const [loading, setLoading] = useState(false);
  const [lookupsLoading, setLookupsLoading] = useState(false);

  const [departments, setDepartments] = useState<Department[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [types, setTypes] = useState<ItemType[]>([]);
  const [classifications, setClassifications] = useState<ItemClassification[]>([]);
  const [conditions, setConditions] = useState<AssetCondition[]>([]);
  const [items, setItems] = useState<AssetItem[]>([]);
  const [depreciationMethods, setDepreciationMethods] = useState<DepreciationMethodOption[]>(
    DEFAULT_DEPRECIATION_METHODS
  );

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Collapsible sections
  const [purchaseDetailsOpen, setPurchaseDetailsOpen] = useState(false);
  const [depreciationOpen, setDepreciationOpen] = useState(false);

  const [acqState, setAcqState] = useState<AcquisitionSectionState>({
    acquisitionSource: "",
    voucherLineId: null,
    selectedVoucher: null,
    batchEnabled: false,
    unitCount: 1,
    units: [],
    sharedCostVoucherLineId: null,
    sharedCostAmount: 0,
    sharedCostBasis: "equal",
    adminOverride: false,
  });

  const form = useForm<AssetFormValues>({
    resolver: zodResolver(assetFormSchema) as unknown as Resolver<
      AssetFormValues,
      unknown,
      AssetFormValues
    >,
    defaultValues: getInitialFormValues(),
  });

  const resetModalState = useCallback(() => {
    form.reset(getInitialFormValues());
    setSelectedFile(null);
    setPreviewUrl(null);
    setPurchaseDetailsOpen(false);
    setDepreciationOpen(false);
    setAcqState({
      acquisitionSource: "",
      voucherLineId: null,
      selectedVoucher: null,
      batchEnabled: false,
      unitCount: 1,
      units: [],
      sharedCostVoucherLineId: null,
      sharedCostAmount: 0,
      sharedCostBasis: "equal",
      adminOverride: false,
    });
  }, [form]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      resetModalState();
      setOpen(nextOpen);
    },
    [resetModalState, setOpen]
  );

  // Apply external in-page prefill (e.g., from Asset Count "Register asset") whenever modal opens
  useEffect(() => {
    if (!open || !prefill) return;
    resetModalState();
    if (prefill.rfid_code?.trim()) {
      form.setValue("rfid_code", prefill.rfid_code.trim());
      form.setValue("security_tag", "Activated");
    }
    if (prefill.item_name?.trim()) {
      form.setValue("item_name", prefill.item_name.trim());
    }
    if (prefill.serial?.trim()) {
      form.setValue("serial", prefill.serial.trim());
    }
  }, [open, prefill, resetModalState, form]);

  // Auto-open & pre-populate when navigated from Asset Count (Register asset / Register new asset)
  useEffect(() => {
    if (hasAppliedQueryPrefillRef.current) return;
    const shouldCreate = searchParams.get("create");
    const rfidParam = searchParams.get("rfid")?.trim() || "";
    const descParam = searchParams.get("description")?.trim() || "";
    const serialParam = searchParams.get("serial")?.trim() || "";

    if (shouldCreate === "1" || rfidParam || descParam || serialParam) {
      hasAppliedQueryPrefillRef.current = true;
      const initial = getInitialFormValues();
      if (rfidParam) initial.rfid_code = rfidParam;
      if (descParam) initial.item_name = descParam;
      if (serialParam) initial.serial = serialParam;
      form.reset(initial);
      setOpen(true);
    }
  }, [searchParams, form, setOpen]);

  const watchValues = form.watch();
  const cost = Number(watchValues.cost_per_item || 0);
  const residual = Number(watchValues.residual_value || 0);
  const lifeSpan = Number(watchValues.life_span || 0);

  // Derived financial metrics
  const depreciableAmount = Math.max(0, cost - residual);
  const annualDepreciation = lifeSpan > 0 ? depreciableAmount / lifeSpan : 0;

  // Track required fields remaining (RFID Tag is optional)
  const requiredCount = useMemo(() => {
    let missing = 0;
    if (!watchValues.item_name?.trim()) missing++;
    if (!watchValues.item_type?.trim()) missing++;
    if (!watchValues.item_classification?.trim()) missing++;
    if (!watchValues.department || Number(watchValues.department) === 0) missing++;
    if (!watchValues.date_acquired) missing++;
    if (!watchValues.available_for_use_date) missing++;
    if (!watchValues.cost_per_item || Number(watchValues.cost_per_item) <= 0) missing++;
    if (!watchValues.life_span || Number(watchValues.life_span) <= 0) missing++;
    if (!watchValues.condition?.trim()) missing++;
    return missing;
  }, [watchValues]);

  // Single combined lookup fetch when modal opens (fast cached server response + live asset_classes)
  useEffect(() => {
    if (!open) return;
    let active = true;
    const fetchLookups = async () => {
      setLookupsLoading(true);
      try {
        const res = await assetService.getLookups();
        if (!active) return;
        setDepartments(Array.isArray(res.departments) ? res.departments : []);
        setUsers(Array.isArray(res.users) ? res.users : []);
        setTypes(Array.isArray(res.itemTypes) ? res.itemTypes : []);
        setClassifications(Array.isArray(res.classifications) ? res.classifications : []);
        setConditions(Array.isArray(res.conditions) ? res.conditions : []);
        setItems(Array.isArray(res.items) ? res.items : []);
        if (Array.isArray(res.depreciationMethods) && res.depreciationMethods.length > 0) {
          setDepreciationMethods(res.depreciationMethods);
        }
      } catch (error) {
        console.error("Failed to load dropdown options", error);
      } finally {
        if (active) setLookupsLoading(false);
      }
    };
    fetchLookups();
    return () => {
      active = false;
    };
  }, [open]);

  // Memoized dropdown option lists to prevent re-renders on every keystroke
  const typeOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: { label: string; value: string }[] = [];
    for (const t of types) {
      const name = (t.type_name || "").trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ label: name, value: name });
    }
    return list;
  }, [types]);

  const classificationOptions = useMemo(
    () =>
      classifications.map((c) => ({
        label: c.classification_name,
        value: c.classification_name,
        subLabel: c.tag_prefix ? `Prefix: ${c.tag_prefix}` : undefined,
      })),
    [classifications]
  );

  const departmentOptions = useMemo(
    () =>
      departments.map((d) => ({
        label: d.department_name,
        value: String(d.department_id),
      })),
    [departments]
  );

  const selectedDepartmentId = Number(watchValues.department || 0);

  const userOptions = useMemo(() => {
    const base = [{ label: "Unassigned", value: "unassigned" }];
    if (!selectedDepartmentId) return base;
    return [
      ...base,
      ...users
        .filter(
          (u) =>
            Number(u.department_id) === selectedDepartmentId &&
            u.clearance_status !== "In clearance" &&
            u.clearance_status !== "Cleared"
        )
        .map((u) => ({
          label: `${u.user_fname} ${u.user_lname}`.trim(),
          value: String(u.user_id),
        })),
    ];
  }, [users, selectedDepartmentId]);

  const conditionOptions = useMemo(() => {
    if (conditions.length > 0) {
      return conditions.map((c) => ({
        label: c.condition_name,
        value: c.condition_name,
      }));
    }
    return [
      { label: "New", value: "New" },
      { label: "Good", value: "Good" },
      { label: "Under Maintenance", value: "Under Maintenance" },
      { label: "Poor", value: "Poor" },
      { label: "Damaged", value: "Damaged" },
      { label: "For repair", value: "For repair" },
    ];
  }, [conditions]);

  const methodOptions = useMemo(
    () =>
      depreciationMethods.map((m) => ({
        label: m.code === "NONE" ? "Non-depreciable" : m.name,
        value: m.code === "NONE" ? "Non-depreciable" : m.name,
      })),
    [depreciationMethods]
  );

  // When classification changes, auto-generate tag prefix & apply configured class defaults
  const handleClassificationChange = useCallback(
    async (classVal: string) => {
      form.setValue("item_classification", classVal, { shouldValidate: true });
      const foundClass = classifications.find(
        (c) => c.classification_name.toLowerCase() === classVal.toLowerCase()
      );
      if (foundClass) {
        if (foundClass.default_life_months) {
          form.setValue("life_span", Math.round(foundClass.default_life_months / 12), {
            shouldValidate: true,
          });
        }
        const currentCost = Number(form.getValues("cost_per_item") || 0);
        if (foundClass.residual_percent && currentCost > 0) {
          form.setValue("residual_value", (currentCost * foundClass.residual_percent) / 100);
        }
        if (foundClass.depreciation_method_id) {
          const matchedMethod = depreciationMethods.find(
            (m) => m.id === foundClass.depreciation_method_id
          );
          if (matchedMethod) {
            form.setValue(
              "depreciation_method",
              matchedMethod.code === "NONE" ? "Non-depreciable" : matchedMethod.name
            );
          }
        }
      }
      try {
        const res = await assetService.getAssetTag(classVal);
        if (res?.tag) {
          form.setValue("asset_tag", res.tag);
        }
      } catch (err) {
        console.warn("Could not fetch next tag", err);
      }
    },
    [classifications, depreciationMethods, form]
  );

  // When item name is selected or typed, pre-fill template values only if matched
  const handleItemSelect = useCallback(
    (name: string) => {
      form.setValue("item_name", name, { shouldValidate: true });
      const matched = items.find((i) => i.item_name.toLowerCase() === name.toLowerCase());
      if (matched) {
        if (matched.item_type?.type_name) {
          form.setValue("item_type", matched.item_type.type_name, { shouldValidate: true });
        }
        // Only apply classification if it exists in active Settings asset_classes
        if (matched.item_classification?.classification_name) {
          const validClass = classifications.find(
            (c) =>
              c.classification_name.toLowerCase() ===
              matched.item_classification?.classification_name?.toLowerCase()
          );
          if (validClass) {
            handleClassificationChange(validClass.classification_name);
          }
        }
        if (matched.brand) form.setValue("brand", matched.brand);
        if (matched.model) form.setValue("model", matched.model);
      }
    },
    [classifications, form, handleClassificationChange, items]
  );

  const handleGenBarcode = () => {
    const tag = form.getValues("asset_tag");
    const rfid = form.getValues("rfid_code");
    const classification = form.getValues("item_classification");

    if (tag && tag.trim()) {
      const cleaned = tag.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      form.setValue("barcode", cleaned, { shouldValidate: true, shouldDirty: true });
      toast.success(`Generated barcode: ${cleaned}`);
    } else if (rfid && rfid.trim()) {
      const cleaned = rfid.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      form.setValue("barcode", cleaned, { shouldValidate: true, shouldDirty: true });
      toast.success(`Generated barcode: ${cleaned}`);
    } else {
      const prefix = classification
        ? classification.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, "AST")
        : "AST";
      const randomDigits = Math.floor(100000 + Math.random() * 900000);
      const generated = `${prefix}${randomDigits}`;
      form.setValue("barcode", generated, { shouldValidate: true, shouldDirty: true });
      toast.success(`Generated barcode: ${generated}`);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) {
        toast.error("File size exceeds 2MB limit.");
        return;
      }
      setSelectedFile(file);
      setPreviewUrl(URL.createObjectURL(file));
    }
  };

  const uploadToDirectus = async (file: File) => {
    try {
      const options = { maxSizeMB: 1, maxWidthOrHeight: 1024, useWebWorker: true };
      const compressed = await imageCompression(file, options);
      const formData = new FormData();
      formData.append("file", compressed);
      const res = await fetch("/api/fm/asset-management/registration/asset-image-upload", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) throw new Error("Upload failed");
      const result = await res.json();
      return result?.data?.id;
    } catch {
      return null;
    }
  };

  const onSubmit = async (values: AssetFormValues) => {
    // 1. Check Land / Building rejection rule
    const nameLower = values.item_name.toLowerCase();
    const classLower = values.item_classification.toLowerCase();
    if (
      nameLower.startsWith("land") ||
      nameLower.startsWith("building") ||
      classLower.startsWith("land") ||
      classLower.startsWith("building")
    ) {
      toast.error(
        "Land and buildings must be registered in a separate real-property module. This system must reject them."
      );
      return;
    }

    // 2. Capitalisation threshold check
    if (values.cost_per_item < 15000) {
      toast.error(
        "Acquisition cost is below ₱15,000 threshold. It must be expensed and cannot be capitalized as PPE."
      );
      return;
    }

    // 3. Date check: Available for use >= Date Acquired
    if (values.available_for_use_date < values.date_acquired) {
      toast.error("Available for Use date must be on or after Date Acquired.");
      return;
    }

    // 4. Mandatory Acquisition Source & Disbursement voucher linking rules
    if (!acqState.acquisitionSource) {
      toast.error("Acquisition Source is required before registering an asset.");
      return;
    }
    if (acqState.acquisitionSource === "disbursement_linked" && !acqState.voucherLineId) {
      toast.error(
        "Please select a posted Disbursement voucher line or switch to 'Disbursement (pending link)'."
      );
      return;
    }
    if (acqState.acquisitionSource === "disbursement_linked" && acqState.selectedVoucher) {
      const requestedTotal = acqState.batchEnabled
        ? acqState.units.reduce((s, u) => s + Number(u.unitCost || 0), 0)
        : Number(values.cost_per_item || 0);
      if (requestedTotal > acqState.selectedVoucher.remaining_amount + 0.005) {
        toast.error(
          `Overdraw blocked: total linked amount exceeds remaining voucher balance (₱${acqState.selectedVoucher.remaining_amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}).`
        );
        return;
      }
    }

    setLoading(true);
    try {
      let uploadedImageId = null;
      if (selectedFile) {
        uploadedImageId = await uploadToDirectus(selectedFile);
      }

      if (acqState.acquisitionSource === "disbursement_linked" && acqState.batchEnabled && acqState.units.length > 1) {
        const sharedAllocations =
          acqState.sharedCostVoucherLineId && acqState.sharedCostAmount > 0
            ? allocateSharedCost(
                acqState.sharedCostAmount,
                acqState.units.map((u) => Number(u.unitCost || 0)),
                acqState.sharedCostBasis
              )
            : acqState.units.map(() => 0);

        let createdCount = 0;
        for (let i = 0; i < acqState.units.length; i++) {
          const unit = acqState.units[i];
          const unitShared = sharedAllocations[i] || 0;
          const unitTotalCost = Math.round((Number(unit.unitCost || 0) + unitShared) * 100) / 100;

          const unitPayload = {
            ...values,
            asset_tag: "",
            cost_per_item: unitTotalCost,
            rfid_code: unit.rfidCode.trim() || null,
            serial: unit.serial.trim() || null,
            security_tag: values.security_tag?.trim() || "Deactivated",
            quantity: 1,
            date_acquired: format(values.date_acquired, "yyyy-MM-dd"),
            available_for_use_date: format(values.available_for_use_date, "yyyy-MM-dd"),
            warranty_until: values.warranty_until ? format(values.warranty_until, "yyyy-MM-dd") : null,
            item_image: uploadedImageId,
            acquisition_source: acqState.acquisitionSource,
            voucher_line_id: acqState.voucherLineId,
            voucher_linked_amount: Number(unit.unitCost || 0),
            shared_cost_voucher_line_id: unitShared > 0 ? acqState.sharedCostVoucherLineId : null,
            shared_cost_amount: unitShared,
            shared_cost_basis: acqState.sharedCostBasis,
            admin_override: acqState.adminOverride,
          };

          const res = await fetch("/api/fm/asset-management/registration", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(unitPayload),
          });
          const json = await res.json();
          if (!res.ok) {
            throw new Error(json.error || `Failed to register unit #${unit.unitIndex}`);
          }
          onLocalAppend(json.data);
          createdCount++;
        }

        toast.success(
          `Registered ${createdCount} asset unit(s) linked to ${acqState.selectedVoucher?.doc_no || "Disbursement"}.`
        );
        onSuccess();
        handleOpenChange(false);
        return;
      }

      const payload = {
        ...values,
        rfid_code: values.rfid_code?.trim() || null,
        security_tag: values.security_tag?.trim() || "Deactivated",
        quantity: 1, // 1:1 granularity
        date_acquired: format(values.date_acquired, "yyyy-MM-dd"),
        available_for_use_date: format(values.available_for_use_date, "yyyy-MM-dd"),
        warranty_until: values.warranty_until ? format(values.warranty_until, "yyyy-MM-dd") : null,
        item_image: uploadedImageId,
        acquisition_source: acqState.acquisitionSource,
        voucher_line_id:
          acqState.acquisitionSource === "disbursement_linked" ? acqState.voucherLineId : null,
        voucher_linked_amount: Number(values.cost_per_item || 0),
        admin_override: acqState.adminOverride,
      };

      const res = await fetch("/api/fm/asset-management/registration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to create asset");
      }

      toast.success("Asset registered successfully");
      onLocalAppend(json.data);
      onSuccess();
      handleOpenChange(false);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Failed to register asset";
      toast.error(errMsg);
    } finally {
      setLoading(false);
    }
  };

  const isRfidLocked = Boolean(prefill?.lockRfid && prefill?.rfid_code?.trim());

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium">
            <Plus className="mr-2 h-4 w-4" /> Add New Asset
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="sm:max-w-3xl w-full max-h-[92vh] overflow-y-auto p-0 gap-0">
        <DialogHeader className="p-6 pb-2">
          <DialogTitle className="text-xl font-bold">Create New Asset</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Fill in the details below to add a new asset to the inventory.
          </DialogDescription>
        </DialogHeader>

        {/* Upload Container */}
        <div className="px-6 py-2">
          <label className="border-2 border-dashed rounded-xl p-6 flex flex-col items-center justify-center cursor-pointer hover:bg-muted/30 transition-colors bg-muted/10 relative">
            {previewUrl ? (
              <div className="relative h-28 w-full flex items-center justify-center">
                <Image
                  src={previewUrl}
                  alt="Preview"
                  width={140}
                  height={110}
                  className="h-28 w-auto object-contain rounded-md"
                  unoptimized
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    setSelectedFile(null);
                    setPreviewUrl(null);
                  }}
                  className="absolute top-0 right-0 p-1 bg-background rounded-full border shadow-sm hover:bg-muted"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <>
                <UploadCloud className="h-9 w-9 text-muted-foreground/80 mb-2 stroke-[1.5]" />
                <span className="text-sm font-semibold text-foreground">
                  Click to upload or drag and drop
                </span>
                <span className="text-xs text-muted-foreground mt-0.5">
                  PNG, JPG or WebP (max. 2MB)
                </span>
              </>
            )}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
        </div>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="p-6 pt-2 space-y-4">
            {/* Mandatory Acquisition Source & Disbursement Voucher Picker */}
            <AcquisitionSourceSection
              assetClass={watchValues.item_classification}
              currentCost={Number(watchValues.cost_per_item || 0)}
              state={acqState}
              onChange={setAcqState}
              onAutoFillCost={(cost) => {
                if (cost > 0) {
                  form.setValue("cost_per_item", cost, { shouldValidate: true });
                }
              }}
            />

            {/* Row 1: Item Name */}
            <FormField
              control={form.control}
              name="item_name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold">
                    Item Name <span className="text-destructive">*</span>
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder="Search or type asset name..."
                      {...field}
                      onChange={(e) => handleItemSelect(e.target.value)}
                      className="h-10 text-sm"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Row 2: Item Type & Classification */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="item_type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs font-semibold">
                      Item Type <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <SearchableSelect
                        options={typeOptions}
                        value={field.value}
                        onChange={field.onChange}
                        placeholder={lookupsLoading ? "Loading item types..." : "Select item type..."}
                        searchPlaceholder="Search item type..."
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="item_classification"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs font-semibold">
                      Classification <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <SearchableSelect
                        options={classificationOptions}
                        value={field.value}
                        onChange={handleClassificationChange}
                        placeholder={
                          lookupsLoading
                            ? "Loading classes..."
                            : classificationOptions.length === 0
                            ? "No asset classes configured in Settings"
                            : "Select classification..."
                        }
                        searchPlaceholder="Search classification..."
                        disabled={!lookupsLoading && classificationOptions.length === 0}
                      />
                    </FormControl>
                    {!lookupsLoading && classificationOptions.length === 0 && (
                      <p className="text-[11px] text-amber-600">
                        No asset classes configured yet. Add active classes under Settings first.
                      </p>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* Row 3: Asset Tag, RFID Tag (EPC) [Optional], Barcode */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <FormField
                control={form.control}
                name="asset_tag"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">Asset Tag</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Auto-generated"
                        {...field}
                        value={field.value || ""}
                        className="h-10 text-sm"
                      />
                    </FormControl>
                    <p className="text-[10px] text-muted-foreground h-4 leading-4">
                      Unique register ID
                    </p>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="rfid_code"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">RFID Tag (EPC)</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Optional — scan or type tag ID"
                        {...field}
                        value={field.value || ""}
                        readOnly={isRfidLocked}
                        className={`h-10 text-sm font-mono ${
                          isRfidLocked ? "bg-muted text-muted-foreground cursor-not-allowed" : ""
                        }`}
                      />
                    </FormControl>
                    <p className="text-[10px] text-muted-foreground h-4 leading-4">
                      {isRfidLocked
                        ? "Pre-filled & locked from Asset Count scan"
                        : "Optional · one tag per asset"}
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="barcode"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">Barcode</FormLabel>
                    <div className="flex gap-1.5">
                      <FormControl>
                        <Input
                          placeholder="Optional"
                          {...field}
                          value={field.value || ""}
                          className="h-10 text-sm"
                        />
                      </FormControl>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleGenBarcode}
                        className="h-10 px-3 text-xs shrink-0"
                      >
                        Gen
                      </Button>
                    </div>
                    <div className="h-4" />
                  </FormItem>
                )}
              />
            </div>

            {/* Row 4: Serial Number, Brand / Manufacturer, Model */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <FormField
                control={form.control}
                name="serial"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">Serial Number</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Optional"
                        {...field}
                        value={field.value || ""}
                        className="h-10 text-sm"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="brand"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">Brand / Manufacturer</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Optional"
                        {...field}
                        value={field.value || ""}
                        className="h-10 text-sm"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="model"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">Model</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Optional"
                        {...field}
                        value={field.value || ""}
                        className="h-10 text-sm"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>

            {/* Row 5: Department, Assigned To, Location */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <FormField
                control={form.control}
                name="department"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">
                      Department <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <SearchableSelect
                        options={departmentOptions}
                        value={field.value ? String(field.value) : ""}
                        onChange={(val) => {
                          const nextDeptId = Number(val);
                          field.onChange(nextDeptId);
                          const currentEmpId = form.getValues("employee");
                          if (currentEmpId) {
                            const matchedUser = users.find((u) => u.user_id === Number(currentEmpId));
                            if (!matchedUser || Number(matchedUser.department_id) !== nextDeptId) {
                              form.setValue("employee", null);
                            }
                          }
                        }}
                        placeholder="Select department"
                        searchPlaceholder="Search department..."
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="employee"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">Assigned To</FormLabel>
                    <FormControl>
                      <SearchableSelect
                        options={userOptions}
                        value={field.value ? String(field.value) : "unassigned"}
                        onChange={(val) =>
                          field.onChange(val === "unassigned" ? null : Number(val))
                        }
                        placeholder="Unassigned"
                        searchPlaceholder="Search employee..."
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="location"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">Location</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="e.g. 3F Data room"
                        {...field}
                        value={field.value || ""}
                        className="h-10 text-sm"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>

            {/* Row 6: Date Acquired, Available for Use, Warranty Until (Dual-purpose manual + calendar) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <FormField
                control={form.control}
                name="date_acquired"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">
                      Date Acquired <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <DualDateInput
                        value={field.value}
                        onChange={(d) => field.onChange(d)}
                        placeholder="mm/dd/yyyy"
                      />
                    </FormControl>
                    <div className="h-4" />
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="available_for_use_date"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">
                      Available for Use <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <DualDateInput
                        value={field.value}
                        onChange={(d) => field.onChange(d)}
                        placeholder="mm/dd/yyyy"
                      />
                    </FormControl>
                    <p className="text-[10px] text-muted-foreground h-4 leading-4">
                      Depreciation starts here (IAS 16.55)
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="warranty_until"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">Warranty Until</FormLabel>
                    <FormControl>
                      <DualDateInput
                        value={field.value}
                        onChange={(d) => field.onChange(d ?? null)}
                        placeholder="mm/dd/yyyy"
                        nullable
                      />
                    </FormControl>
                    <div className="h-4" />
                  </FormItem>
                )}
              />
            </div>

            {/* Row 7: Acquisition Cost, Life Span, Condition, Security Tag (no auto-filled defaults) */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <FormField
                control={form.control}
                name="cost_per_item"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">
                      Acquisition Cost <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <CurrencyInput
                        value={field.value}
                        onChange={(val) => field.onChange(val)}
                        onBlur={field.onBlur}
                        name={field.name}
                        placeholder="0.00"
                        className="h-10 text-sm"
                      />
                    </FormControl>
                    <p className="text-[10px] text-muted-foreground h-4 leading-4">
                      Invoice price, net of VAT
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="life_span"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">
                      Life Span (yrs) <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        min={1}
                        placeholder="e.g. 5"
                        value={
                          field.value === undefined ||
                          field.value === null ||
                          Number.isNaN(field.value)
                            ? ""
                            : field.value
                        }
                        onChange={(e) =>
                          field.onChange(
                            e.target.value === "" ? undefined : Number(e.target.value)
                          )
                        }
                        onBlur={field.onBlur}
                        name={field.name}
                        className="h-10 text-sm"
                      />
                    </FormControl>
                    <div className="h-4" />
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="condition"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">
                      Condition <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <SearchableSelect
                        options={conditionOptions}
                        value={field.value}
                        onChange={field.onChange}
                        placeholder="Select condition"
                        searchPlaceholder="Search condition..."
                      />
                    </FormControl>
                    <div className="h-4" />
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="security_tag"
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormLabel className="text-xs font-semibold">Security Tag</FormLabel>
                    <Select
                      value={field.value || ""}
                      onValueChange={field.onChange}
                    >
                      <FormControl>
                        <SelectTrigger className="h-10 text-sm w-full">
                          <SelectValue placeholder="Select status" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="Activated">Activated</SelectItem>
                        <SelectItem value="Deactivated">Deactivated</SelectItem>
                      </SelectContent>
                    </Select>
                    <div className="h-4" />
                  </FormItem>
                )}
              />
            </div>

            {/* Collapsible: Purchase details */}
            <Collapsible
              open={purchaseDetailsOpen}
              onOpenChange={setPurchaseDetailsOpen}
              className="border rounded-xl p-3 bg-muted/10 space-y-3"
            >
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex items-center gap-2 text-xs font-bold text-foreground w-full select-none"
                >
                  {purchaseDetailsOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  Purchase details
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-3 pt-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <FormField
                    control={form.control}
                    name="supplier_name"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Supplier / Vendor</FormLabel>
                        <FormControl>
                          <Input {...field} value={field.value || ""} className="h-9 text-xs" />
                        </FormControl>
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="invoice_no"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Invoice / OR No.</FormLabel>
                        <FormControl>
                          <Input {...field} value={field.value || ""} className="h-9 text-xs" />
                        </FormControl>
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="po_no"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs">PO No.</FormLabel>
                        <FormControl>
                          <Input {...field} value={field.value || ""} className="h-9 text-xs" />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="remarks"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs">Remarks</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Optional"
                          {...field}
                          value={field.value || ""}
                          className="h-9 text-xs"
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              </CollapsibleContent>
            </Collapsible>

            {/* Collapsible: Depreciation & measurement */}
            <Collapsible
              open={depreciationOpen}
              onOpenChange={setDepreciationOpen}
              className="border rounded-xl p-3 bg-muted/10 space-y-3"
            >
              <div className="flex items-center justify-between w-full">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-2 text-xs font-bold text-foreground select-none"
                  >
                    {depreciationOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    Depreciation &amp; measurement
                  </button>
                </CollapsibleTrigger>
                <span className="text-[11px] text-muted-foreground font-mono">
                  {watchValues.depreciation_method || "Straight-line"} ·{" "}
                  {lifeSpan > 0 ? `${lifeSpan * 12} mo` : "—"}
                </span>
              </div>
              <CollapsibleContent className="space-y-3 pt-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FormField
                    control={form.control}
                    name="depreciation_method"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Method</FormLabel>
                        <FormControl>
                          <SearchableSelect
                            options={methodOptions}
                            value={field.value}
                            onChange={field.onChange}
                            placeholder="Select method..."
                            searchPlaceholder="Search method..."
                            className="h-9 text-xs"
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="residual_value"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Residual Value</FormLabel>
                        <FormControl>
                          <CurrencyInput
                            value={field.value}
                            onChange={(val) => field.onChange(val ?? 0)}
                            onBlur={field.onBlur}
                            name={field.name}
                            placeholder="0.00"
                            emptyOnZero
                            className="h-9 text-xs"
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* Footer with Summary metrics and Actions */}
            <div className="pt-4 border-t flex flex-wrap items-center justify-between gap-4">
              <div>
                {requiredCount > 0 ? (
                  <span className="px-3.5 py-1.5 bg-rose-50 text-rose-600 rounded-full text-xs font-semibold border border-rose-200">
                    {requiredCount} required fields left
                  </span>
                ) : (
                  <span className="px-3.5 py-1.5 bg-emerald-50 text-emerald-600 rounded-full text-xs font-semibold border border-emerald-200">
                    Ready to save
                  </span>
                )}
              </div>

              <div className="flex items-center gap-6 sm:gap-8">
                <div className="text-right">
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-tight block">
                    Cost
                  </span>
                  <span className="text-base font-bold font-mono">
                    ₱{cost.toFixed(2)}
                  </span>
                </div>

                <div className="text-right">
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-tight block">
                    Depreciable Amount
                  </span>
                  <span className="text-base font-bold font-mono">
                    ₱{depreciableAmount.toFixed(2)}
                  </span>
                </div>

                <div className="text-right">
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-tight block">
                    Annual Depreciation
                  </span>
                  <span className="text-base font-bold font-mono">
                    ₱{annualDepreciation.toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleOpenChange(false)}
                  disabled={loading}
                  className="h-9 text-xs px-4"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={loading}
                  className="h-9 text-xs px-5 bg-primary hover:bg-primary/90 text-primary-foreground font-medium"
                >
                  {loading && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                  Save Asset
                </Button>
              </div>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
