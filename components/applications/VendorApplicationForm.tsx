"use client";

import React, { useMemo, useRef, useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { toast } from "react-hot-toast";
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ExternalLink,
  FileText,
  ImagePlus,
  Loader2,
  MapPin,
  ShieldCheck,
  Store,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { uploadApplicantStoreLogo } from "@/actions/uploadApplicantStoreLogo";
import {
  resubmitVendorApplicationAction,
  submitVendorApplicationAction,
} from "@/actions/vendorApplicationActions";
import type {
  ApplicationDocumentDTO,
  VendorApplicationData,
  VendorBusinessType,
  VendorDocumentType,
} from "@/lib/applications/types";

interface VendorApplicationFormProps {
  mode: "create" | "resubmit";
  applicationId?: string;
  defaultEmail?: string;
  initialData?: Partial<VendorApplicationData>;
  initialDocuments?: ApplicationDocumentDTO[];
  onResubmitSuccess?: () => void;
}

const STORE_CATEGORIES = [
  "Electronics & Gadgets",
  "Home & Kitchen Appliances",
  "Groceries & Beverages",
  "Fashion & Apparel",
  "Health & Personal Care",
  "Computing & Office",
  "Phones & Accessories",
  "Sports & Lifestyle",
  "Other",
];

const BUSINESS_TYPE_OPTIONS: {
  value: VendorBusinessType;
  label: string;
  hint: string;
}[] = [
  {
    value: "sole_proprietorship",
    label: "Sole Proprietorship / Small Business",
    hint: "CAC/TIN optional. Government-issued ID or business permit required.",
  },
  {
    value: "partnership",
    label: "Registered Partnership",
    hint: "Registered name, CAC number, registered address & CAC certificate required.",
  },
  {
    value: "limited_liability_company",
    label: "Limited Liability Company (LLC)",
    hint: "Registered name, CAC number, registered address & CAC certificate required.",
  },
  {
    value: "other",
    label: "Other Enterprise / Cooperative",
    hint: "Upload relevant identity or business registration evidence.",
  },
];

const DOCUMENT_TYPE_LABELS: Record<VendorDocumentType, string> = {
  cac_certificate: "CAC Certificate / Registration Document",
  tin_certificate: "TIN / Tax Registration Document",
  government_id: "Government-Issued ID (NIN / Passport / Driver License)",
  proof_of_address: "Utility Bill / Proof of Business Address",
  business_license: "Trade / Regulatory License",
  other_supporting_document: "Other Supporting Verification Document",
};

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-shop-dark-green focus:ring-2 focus:ring-shop-dark-green/10 disabled:bg-slate-50";
const labelClass = "mb-1.5 block text-xs font-semibold text-slate-700";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function VendorApplicationForm({
  mode,
  applicationId,
  defaultEmail = "",
  initialData,
  initialDocuments = [],
  onResubmitSuccess,
}: VendorApplicationFormProps) {
  const router = useRouter();
  const logoInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const [isSubmitting, startSubmitTransition] = useTransition();

  const [error, setError] = useState<string | null>(null);

  // Store identity
  const [businessName, setBusinessName] = useState(
    initialData?.businessName ?? "",
  );
  const [storeCategory, setStoreCategory] = useState(
    initialData?.storeCategory ?? STORE_CATEGORIES[0],
  );
  const [storeSubcategory, setStoreSubcategory] = useState(
    initialData?.storeSubcategory ?? "",
  );
  const [description, setDescription] = useState(
    initialData?.description ?? "",
  );
  const [logoAssetId, setLogoAssetId] = useState<string | undefined>(
    initialData?.logoAssetId,
  );
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);

  // Public contact & location
  const [storeEmail, setStoreEmail] = useState(
    initialData?.storeEmail ?? defaultEmail,
  );
  const [phone, setPhone] = useState(initialData?.phone ?? "");
  const [storeAddress, setStoreAddress] = useState(
    initialData?.storeAddress ?? "",
  );
  const [storeCity, setStoreCity] = useState(initialData?.storeCity ?? "");
  const [storeState, setStoreState] = useState(initialData?.storeState ?? "");
  const [storeLga, setStoreLga] = useState(initialData?.storeLga ?? "");

  // Business registration
  const [businessType, setBusinessType] = useState<VendorBusinessType>(
    initialData?.businessType ?? "sole_proprietorship",
  );
  const [registeredBusinessName, setRegisteredBusinessName] = useState(
    initialData?.registeredBusinessName ?? "",
  );
  const [cacRegistrationNumber, setCacRegistrationNumber] = useState(
    initialData?.cacRegistrationNumber ?? "",
  );
  const [taxIdentificationNumber, setTaxIdentificationNumber] = useState(
    initialData?.taxIdentificationNumber ?? "",
  );
  const [registeredBusinessAddress, setRegisteredBusinessAddress] = useState(
    initialData?.registeredBusinessAddress ?? "",
  );
  const [registeredBusinessCity, setRegisteredBusinessCity] = useState(
    initialData?.registeredBusinessCity ?? "",
  );
  const [registeredBusinessState, setRegisteredBusinessState] = useState(
    initialData?.registeredBusinessState ?? "",
  );
  const [registeredBusinessLga, setRegisteredBusinessLga] = useState(
    initialData?.registeredBusinessLga ?? "",
  );

  // Private supporting documents
  const [selectedDocType, setSelectedDocType] =
    useState<VendorDocumentType>("government_id");
  const [documents, setDocuments] =
    useState<ApplicationDocumentDTO[]>(initialDocuments);
  const [docUploading, setDocUploading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  const requiresFormalReg = useMemo(
    () =>
      businessType === "limited_liability_company" ||
      businessType === "partnership",
    [businessType],
  );

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast.error("Store logo must be JPG, PNG, or WEBP.");
      e.target.value = "";
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.error("Store logo must not exceed 5MB.");
      e.target.value = "";
      return;
    }

    setLogoUploading(true);
    const preview = URL.createObjectURL(file);
    setLogoPreview(preview);

    try {
      const res = await uploadApplicantStoreLogo(file);
      setLogoAssetId(res.assetId);
      toast.success("Store logo uploaded.");
    } catch (err) {
      URL.revokeObjectURL(preview);
      setLogoPreview(null);
      setLogoAssetId(undefined);
      toast.error(
        err instanceof Error ? err.message : "Failed to upload store logo.",
      );
    } finally {
      setLogoUploading(false);
      e.target.value = "";
    }
  };

  const handleDocumentUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setDocError(null);

    if (
      !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(
        file.type,
      )
    ) {
      setDocError("Accepted formats: PDF, JPG, PNG, or WEBP.");
      e.target.value = "";
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setDocError("Document file size cannot exceed 10MB.");
      e.target.value = "";
      return;
    }

    setDocUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("documentType", selectedDocType);

      const response = await fetch("/api/applications/vendor/documents", {
        method: "POST",
        body: formData,
      });

      const body = await response.json();
      if (!response.ok || !body.document) {
        throw new Error(body.error || "Document upload failed.");
      }

      setDocuments((prev) => [...prev, body.document as ApplicationDocumentDTO]);
      toast.success("Supporting document uploaded securely.");
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Document upload failed.";
      setDocError(msg);
      toast.error(msg);
    } finally {
      setDocUploading(false);
      e.target.value = "";
    }
  };

  const handleRemoveDocument = async (doc: ApplicationDocumentDTO) => {
    if (doc.documentStatus === "staged") {
      try {
        const res = await fetch(`/api/applications/documents/${doc.id}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || "Failed to remove document.");
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Could not remove document.",
        );
        return;
      }
    }

    setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
  };

  const handlePreviewDocument = async (docId: string) => {
    try {
      const res = await fetch(`/api/applications/documents/${docId}`);
      const body = await res.json();
      if (!res.ok || !body.url) {
        throw new Error(body.error || "Could not open secure preview.");
      }
      window.open(body.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to preview document.",
      );
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (logoUploading || docUploading) {
      setError("Please wait for file uploads to finish before submitting.");
      return;
    }

    if (documents.length === 0) {
      setError("Please upload at least one supporting verification document.");
      return;
    }

    if (
      requiresFormalReg &&
      !documents.some((d) => d.documentType === "cac_certificate")
    ) {
      setError(
        "Partnerships and Limited Liability Companies must upload a CAC Certificate.",
      );
      return;
    }

    const payloadData: VendorApplicationData = {
      businessName: businessName.trim(),
      storeCategory: storeCategory.trim(),
      storeSubcategory: storeSubcategory.trim() || undefined,
      description: description.trim(),
      logoAssetId,
      storeEmail: storeEmail.trim(),
      phone: phone.trim(),
      storeAddress: storeAddress.trim(),
      storeCity: storeCity.trim(),
      storeState: storeState.trim(),
      storeLga: storeLga.trim() || undefined,
      businessType,
      registeredBusinessName: registeredBusinessName.trim() || undefined,
      cacRegistrationNumber: cacRegistrationNumber.trim() || undefined,
      taxIdentificationNumber: taxIdentificationNumber.trim() || undefined,
      registeredBusinessAddress: registeredBusinessAddress.trim() || undefined,
      registeredBusinessCity: registeredBusinessCity.trim() || undefined,
      registeredBusinessState: registeredBusinessState.trim() || undefined,
      registeredBusinessLga: registeredBusinessLga.trim() || undefined,
    };

    const documentIds = documents.map((d) => d.id);

    startSubmitTransition(async () => {
      try {
        if (mode === "resubmit" && applicationId) {
          await resubmitVendorApplicationAction(applicationId, {
            data: payloadData,
            documentIds,
          });
          toast.success("Application updated and resubmitted for review.");
          onResubmitSuccess?.();
          router.refresh();
        } else {
          const result = await submitVendorApplicationAction({
            data: payloadData,
            documentIds,
          });
          toast.success(
            `Application ${result.applicationReference} submitted successfully!`,
          );
          router.push("/account/applications/vendor");
          router.refresh();
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Failed to submit application.";
        setError(msg);
        toast.error(msg);
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="flex-1">
            <p className="font-semibold">Please check your application</p>
            <p className="mt-0.5 text-xs">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded p-1 text-rose-600 hover:bg-rose-100"
            aria-label="Dismiss error"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Section 1: Store Identity */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-7">
        <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-shop-dark-green">
            <Store className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              1. Store Identity
            </h2>
            <p className="text-xs text-slate-500">
              How your storefront will appear to shoppers once approved.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="vendor-business-name" className={labelClass}>
              Store / Display Name <span className="text-rose-500">*</span>
            </label>
            <input
              id="vendor-business-name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="e.g. Amani Fresh Market"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="vendor-category" className={labelClass}>
              Primary Store Category <span className="text-rose-500">*</span>
            </label>
            <select
              id="vendor-category"
              value={storeCategory}
              onChange={(e) => setStoreCategory(e.target.value)}
              className={inputClass}
            >
              {STORE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="vendor-subcategory" className={labelClass}>
              Subcategory (Optional)
            </label>
            <input
              id="vendor-subcategory"
              type="text"
              maxLength={80}
              value={storeSubcategory}
              onChange={(e) => setStoreSubcategory(e.target.value)}
              placeholder="e.g. Organic Produce & Spices"
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass}>Store Logo (Optional, Public)</label>
            <div className="flex items-center gap-3">
              <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                {logoPreview ? (
                  <Image
                    src={logoPreview}
                    alt="Store logo preview"
                    fill
                    unoptimized
                    className="object-cover"
                  />
                ) : (
                  <ImagePlus className="h-5 w-5 text-slate-400" />
                )}
              </div>
              <div className="flex-1">
                <button
                  type="button"
                  disabled={logoUploading}
                  onClick={() => logoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-shop-dark-green hover:text-shop-dark-green transition disabled:opacity-50"
                >
                  {logoUploading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {logoUploading
                    ? "Uploading..."
                    : logoAssetId
                      ? "Logo Ready (Replace)"
                      : "Upload Store Logo"}
                </button>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  JPG, PNG or WEBP up to 5MB.
                </p>
              </div>
            </div>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="vendor-description" className={labelClass}>
              Store Description <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="vendor-description"
              required
              minLength={20}
              maxLength={1000}
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the products you sell, your fulfillment capabilities, and customer experience standards (minimum 20 characters)..."
              className={`${inputClass} resize-y`}
            />
          </div>
        </div>
      </section>

      {/* Section 2: Public Contact & Store Location */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-7">
        <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
            <MapPin className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              2. Store Contact & Dispatch Location
            </h2>
            <p className="text-xs text-slate-500">
              Where customer support enquiries and order pickups originate.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="vendor-store-email" className={labelClass}>
              Store Contact Email <span className="text-rose-500">*</span>
            </label>
            <input
              id="vendor-store-email"
              type="email"
              required
              value={storeEmail}
              onChange={(e) => setStoreEmail(e.target.value)}
              placeholder="orders@yourbusiness.com"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="vendor-phone" className={labelClass}>
              Business Phone Number <span className="text-rose-500">*</span>
            </label>
            <input
              id="vendor-phone"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+234 800 000 0000"
              className={inputClass}
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="vendor-store-address" className={labelClass}>
              Store / Dispatch Street Address{" "}
              <span className="text-rose-500">*</span>
            </label>
            <input
              id="vendor-store-address"
              type="text"
              required
              value={storeAddress}
              onChange={(e) => setStoreAddress(e.target.value)}
              placeholder="12 Admiralty Way, Lekki Phase 1"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="vendor-store-city" className={labelClass}>
              City <span className="text-rose-500">*</span>
            </label>
            <input
              id="vendor-store-city"
              type="text"
              required
              value={storeCity}
              onChange={(e) => setStoreCity(e.target.value)}
              placeholder="Lagos"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="vendor-store-state" className={labelClass}>
              State <span className="text-rose-500">*</span>
            </label>
            <input
              id="vendor-store-state"
              type="text"
              required
              value={storeState}
              onChange={(e) => setStoreState(e.target.value)}
              placeholder="Lagos State"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="vendor-store-lga" className={labelClass}>
              Local Government Area (Optional)
            </label>
            <input
              id="vendor-store-lga"
              type="text"
              value={storeLga}
              onChange={(e) => setStoreLga(e.target.value)}
              placeholder="Eti-Osa"
              className={inputClass}
            />
          </div>
        </div>
      </section>

      {/* Section 3: Business Registration */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-7">
        <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-shop-darkOrange">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              3. Business Registration & Compliance
            </h2>
            <p className="text-xs text-slate-500">
              Kept confidential for administrative verification and never shown
              on public storefronts.
            </p>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {BUSINESS_TYPE_OPTIONS.map((option) => {
            const active = businessType === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setBusinessType(option.value)}
                className={`rounded-xl border p-3.5 text-left transition ${
                  active
                    ? "border-shop-dark-green bg-emerald-50/60 ring-1 ring-shop-dark-green"
                    : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <p className="text-xs font-bold text-slate-900">{option.label}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  {option.hint}
                </p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="reg-business-name" className={labelClass}>
              Registered Legal Business Name{" "}
              {requiresFormalReg && <span className="text-rose-500">*</span>}
            </label>
            <input
              id="reg-business-name"
              type="text"
              required={requiresFormalReg}
              value={registeredBusinessName}
              onChange={(e) => setRegisteredBusinessName(e.target.value)}
              placeholder={
                requiresFormalReg
                  ? "Legal name as on CAC certificate"
                  : "Optional if operating under store name"
              }
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="cac-number" className={labelClass}>
              CAC Registration Number{" "}
              {requiresFormalReg ? (
                <span className="text-rose-500">*</span>
              ) : (
                <span className="font-normal text-slate-400">(Optional)</span>
              )}
            </label>
            <input
              id="cac-number"
              type="text"
              required={requiresFormalReg}
              value={cacRegistrationNumber}
              onChange={(e) => setCacRegistrationNumber(e.target.value)}
              placeholder="e.g. RC-1234567 or BN-123456"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="tin-number" className={labelClass}>
              Tax Identification Number (TIN){" "}
              <span className="font-normal text-slate-400">(Optional)</span>
            </label>
            <input
              id="tin-number"
              type="text"
              value={taxIdentificationNumber}
              onChange={(e) => setTaxIdentificationNumber(e.target.value)}
              placeholder="e.g. 12345678-0001"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="reg-address" className={labelClass}>
              Registered Business Address{" "}
              {requiresFormalReg ? (
                <span className="text-rose-500">*</span>
              ) : (
                <span className="font-normal text-slate-400">(Optional)</span>
              )}
            </label>
            <input
              id="reg-address"
              type="text"
              required={requiresFormalReg}
              value={registeredBusinessAddress}
              onChange={(e) => setRegisteredBusinessAddress(e.target.value)}
              placeholder="Official business address"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="reg-city" className={labelClass}>
              Registered City (Optional)
            </label>
            <input
              id="reg-city"
              type="text"
              value={registeredBusinessCity}
              onChange={(e) => setRegisteredBusinessCity(e.target.value)}
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="reg-state" className={labelClass}>
              Registered State (Optional)
            </label>
            <input
              id="reg-state"
              type="text"
              value={registeredBusinessState}
              onChange={(e) => setRegisteredBusinessState(e.target.value)}
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="reg-lga" className={labelClass}>
              Registered LGA (Optional)
            </label>
            <input
              id="reg-lga"
              type="text"
              value={registeredBusinessLga}
              onChange={(e) => setRegisteredBusinessLga(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>
      </section>

      {/* Section 4: Private Supporting Evidence */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-7">
        <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-shop-dark-green">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              4. Private Verification Documents
            </h2>
            <p className="text-xs text-slate-500">
              Uploaded into encrypted private storage and accessible only to you
              and authorized onboarding reviewers.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 mb-4">
          {requiresFormalReg
            ? "Requirement for Partnership / LLC: Upload your CAC Certificate along with any additional business permit or proof of address."
            : "Requirement for Sole Proprietorship / Other: Upload at least one valid Government-Issued ID, business permit, or proof of business address."}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor="doc-type-select" className={labelClass}>
              Document Type
            </label>
            <select
              id="doc-type-select"
              value={selectedDocType}
              onChange={(e) =>
                setSelectedDocType(e.target.value as VendorDocumentType)
              }
              className={inputClass}
            >
              {Object.entries(DOCUMENT_TYPE_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={docUploading}
            onClick={() => docInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-shop-dark-green bg-emerald-50 px-4 py-2.5 text-xs font-bold text-shop-dark-green transition hover:bg-shop-dark-green hover:text-white disabled:opacity-50"
          >
            {docUploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            {docUploading ? "Uploading..." : "Select & Upload Document"}
          </button>

          <input
            ref={docInputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
            onChange={handleDocumentUpload}
            className="hidden"
          />
        </div>

        <p className="mt-2 text-[11px] text-slate-400">
          Accepted formats: PDF, JPG, PNG, WEBP. Maximum 10MB per document.
        </p>

        {docError && (
          <p className="mt-2 text-xs font-medium text-rose-600">{docError}</p>
        )}

        {documents.length > 0 && (
          <div className="mt-4 space-y-2">
            {documents.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <FileText className="h-4 w-4 shrink-0 text-shop-dark-green" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">
                      {doc.originalFilename}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {DOCUMENT_TYPE_LABELS[doc.documentType as VendorDocumentType] ||
                        doc.documentType}{" "}
                      · {formatFileSize(doc.fileSizeBytes)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handlePreviewDocument(doc.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveDocument(doc)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Submit */}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <p className="text-xs text-slate-500">
          Submitting creates an official review request. Your platform account
          role remains unchanged until verification completes.
        </p>

        <button
          type="submit"
          disabled={isSubmitting || logoUploading || docUploading}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-shop-dark-green px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-shop-light-green disabled:opacity-50"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {mode === "resubmit" ? "Resubmitting..." : "Submitting Application..."}
            </>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4" />
              {mode === "resubmit"
                ? "Resubmit Updated Application"
                : "Submit Vendor Application"}
            </>
          )}
        </button>
      </div>
    </form>
  );
}
