"use client";

import React, { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "react-hot-toast";
import {
  Loader2,
  Upload,
  X,
  FileText,
  MapPin,
  ShieldCheck,
} from "lucide-react";
import {
  submitLogisticsApplicationAction,
  resubmitLogisticsApplicationAction,
} from "@/actions/logisticsApplicationActions";
import type {
  ApplicationDocumentDTO,
  LogisticsApplicationData,
  LogisticsDocumentType,
  LogisticsVehicleType,
} from "@/lib/applications/types";

type ApplicationType = "driver" | "rider";

interface Zone {
  id: string;
  zone_code: string;
  name: string;
  country: string;
  state: string;
  city: string;
}

interface Props {
  type: ApplicationType;
  mode?: "create" | "resubmit";
  applicationId?: string;
  initialData?: LogisticsApplicationData;
  initialDocuments?: ApplicationDocumentDTO[];
  defaultValues?: Partial<LogisticsApplicationData>;
  onSuccess?: () => void;
}

const DOCUMENTS: Record<
  ApplicationType,
  { type: LogisticsDocumentType; label: string; hint: string }[]
> = {
  driver: [
    {
      type: "government_id",
      label: "Government-issued ID",
      hint: "National ID, international passport or other accepted government identification.",
    },
    {
      type: "driver_license",
      label: "Valid driver licence",
      hint: "Upload a clear copy of your current driver licence.",
    },
    {
      type: "vehicle_registration",
      label: "Vehicle registration",
      hint: "Registration document for the vehicle you intend to use.",
    },
    {
      type: "proof_of_vehicle_ownership",
      label: "Proof of vehicle ownership or authorisation",
      hint: "Ownership document or evidence that you are authorised to use the vehicle.",
    },
    {
      type: "proof_of_address",
      label: "Proof of residential address",
      hint: "A recent document showing your residential address.",
    },
    {
      type: "profile_photo",
      label: "Recent profile photograph",
      hint: "A clear photograph of yourself.",
    },
  ],
  rider: [
    {
      type: "government_id",
      label: "Government-issued ID",
      hint: "National ID, international passport or other accepted government identification.",
    },
    {
      type: "rider_permit",
      label: "Rider permit",
      hint: "Upload your valid motorcycle/rider permit.",
    },
    {
      type: "vehicle_registration",
      label: "Motorcycle registration",
      hint: "Registration document for the motorcycle you intend to use.",
    },
    {
      type: "proof_of_vehicle_ownership",
      label: "Proof of vehicle ownership or authorisation",
      hint: "Ownership document or evidence that you are authorised to use the motorcycle.",
    },
    {
      type: "proof_of_address",
      label: "Proof of residential address",
      hint: "A recent document showing your residential address.",
    },
    {
      type: "profile_photo",
      label: "Recent profile photograph",
      hint: "A clear photograph of yourself.",
    },
  ],
};

const emptyData = (
  type: ApplicationType,
  defaults?: Partial<LogisticsApplicationData>,
): LogisticsApplicationData => ({
  firstName: defaults?.firstName || "",
  lastName: defaults?.lastName || "",
  email: defaults?.email || "",
  phone: defaults?.phone || "",
  address: defaults?.address || "",
  city: defaults?.city || "",
  state: defaults?.state || "",
  lga: defaults?.lga || "",
  licenceOrPermitNumber: "",
  licenceOrPermitExpiryDate: "",
  vehicleOwnership: "owned",
  vehicleOwnerName: "",
  vehicleType: type === "rider" ? "motorcycle" : "car",
  vehicleRegistrationNumber: "",
  vehicleMake: "",
  vehicleModel: "",
  vehicleYear: new Date().getFullYear(),
  vehicleCapacityKg: type === "rider" ? 20 : 100,
  preferredZoneIds: [],
  emergencyContactName: "",
  emergencyContactPhone: "",
  emergencyContactRelationship: "",
  declarations: {
    informationAccurate: false,
    documentsAuthentic: false,
    backgroundCheckConsent: false,
    safetyTermsAccepted: false,
  },
});

const REQUIRED_DECLARATIONS: (keyof LogisticsApplicationData["declarations"])[] =
  [
    "informationAccurate",
    "documentsAuthentic",
    "backgroundCheckConsent",
    "safetyTermsAccepted",
  ];

export default function LogisticsApplicationForm({
  type,
  mode = "create",
  applicationId,
  initialData,
  initialDocuments = [],
  defaultValues,
  onSuccess,
}: Props) {
  const router = useRouter();
  const [data, setData] = useState<LogisticsApplicationData>(
    initialData || emptyData(type, defaultValues),
  );
  const [zones, setZones] = useState<Zone[]>([]);
  const [zonesLoading, setZonesLoading] = useState(true);
  const [documents, setDocuments] = useState<ApplicationDocumentDTO[]>(
    initialDocuments.filter((doc) => doc.documentStatus !== "superseded"),
  );
  const [uploading, setUploading] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  React.useEffect(() => {
    let cancelled = false;

    async function loadZones() {
      try {
        const response = await fetch("/api/applications/logistics/zones", {
          cache: "no-store",
        });
        const body = await response.json();

        if (!response.ok) {
          throw new Error(body.error || "Unable to load service zones.");
        }

        if (!cancelled) setZones(Array.isArray(body.zones) ? body.zones : []);
      } catch (error) {
        if (!cancelled) {
          toast.error(
            error instanceof Error
              ? error.message
              : "Unable to load service zones.",
          );
        }
      } finally {
        if (!cancelled) setZonesLoading(false);
      }
    }

    void loadZones();
    return () => {
      cancelled = true;
    };
  }, []);

  const requiredDocuments = DOCUMENTS[type];
  const requiredDocumentTypes = useMemo(
    () => requiredDocuments.map((item) => item.type),
    [requiredDocuments],
  );

  const setField = <K extends keyof LogisticsApplicationData>(
    key: K,
    value: LogisticsApplicationData[K],
  ) => setData((current) => ({ ...current, [key]: value }));

  const setDeclaration = (
    key: keyof LogisticsApplicationData["declarations"],
    value: boolean,
  ) =>
    setData((current) => ({
      ...current,
      declarations: { ...current.declarations, [key]: value },
    }));

  const uploadDocument = async (
    documentType: LogisticsDocumentType,
    file?: File,
  ) => {
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      toast.error("Each document must be 10 MB or smaller.");
      return;
    }

    const allowedTypes = [
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
    ];
    if (!allowedTypes.includes(file.type)) {
      toast.error("Use a PDF, JPEG, PNG or WEBP file.");
      return;
    }

    setUploading(documentType);
    try {
      const formData = new FormData();
      formData.set("file", file);
      formData.set("applicationType", type);
      formData.set("documentType", documentType);

      const response = await fetch("/api/applications/logistics/documents", {
        method: "POST",
        body: formData,
      });
      const body = await response.json();

      if (!response.ok || !body.document?.id) {
        throw new Error(body.error || "Document upload failed.");
      }

      // Submit only the latest document for this category. The resubmission
      // transaction marks an omitted previously attached document superseded.
      setDocuments((current) => [
        ...current.filter((doc) => doc.documentType !== documentType),
        body.document as ApplicationDocumentDTO,
      ]);
      toast.success("Document uploaded securely.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Document upload failed.",
      );
    } finally {
      setUploading(null);
    }
  };

  const removeStagedDocument = async (document: ApplicationDocumentDTO) => {
    if (document.documentStatus !== "staged" || document.applicationId) {
      toast.error(
        "Previously submitted documents cannot be removed here. Upload a replacement if needed.",
      );
      return;
    }

    try {
      const response = await fetch(
        `/api/applications/documents/${document.id}`,
        {
          method: "DELETE",
        },
      );
      const body = await response.json();

      if (!response.ok)
        throw new Error(body.error || "Unable to remove staged document.");

      setDocuments((current) =>
        current.filter((item) => item.id !== document.id),
      );
      toast.success("Staged document removed.");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to remove document.",
      );
    }
  };

  const openDocument = async (documentId: string) => {
    try {
      const response = await fetch(
        `/api/applications/documents/${documentId}`,
        {
          cache: "no-store",
        },
      );
      const body = await response.json();
      if (!response.ok || !body.url) {
        throw new Error(body.error || "Unable to access this document.");
      }
      window.location.assign(body.url);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to preview document.",
      );
    }
  };

  const validateForm = () => {
    const requiredText: (keyof LogisticsApplicationData)[] = [
      "firstName",
      "lastName",
      "email",
      "phone",
      "address",
      "city",
      "state",
      "licenceOrPermitNumber",
      "vehicleRegistrationNumber",
      "vehicleMake",
      "vehicleModel",
      "emergencyContactName",
      "emergencyContactPhone",
      "emergencyContactRelationship",
    ];

    const missing = requiredText.find(
      (key) => typeof data[key] !== "string" || !(data[key] as string).trim(),
    );

    if (missing) {
      toast.error(
        "Complete all required personal, licence, vehicle and emergency contact fields.",
      );
      return false;
    }

    if (
      data.vehicleOwnership === "authorized" &&
      !data.vehicleOwnerName?.trim()
    ) {
      toast.error("Enter the vehicle owner's name.");
      return false;
    }

    if (
      !Number.isInteger(Number(data.vehicleYear)) ||
      Number(data.vehicleYear) < 1950 ||
      Number(data.vehicleYear) > new Date().getFullYear() + 1
    ) {
      toast.error("Enter a valid vehicle year.");
      return false;
    }

    if (
      !Number.isFinite(Number(data.vehicleCapacityKg)) ||
      Number(data.vehicleCapacityKg) <= 0
    ) {
      toast.error("Enter a valid vehicle carrying capacity.");
      return false;
    }

    if (data.preferredZoneIds.length === 0) {
      toast.error("Select at least one preferred service zone.");
      return false;
    }

    const missingDocument = requiredDocumentTypes.find(
      (documentType) =>
        !documents.some(
          (doc) =>
            doc.documentType === documentType &&
            ["staged", "uploaded", "verified"].includes(doc.documentStatus),
        ),
    );

    if (missingDocument) {
      toast.error(
        "Upload all required supporting documents before submitting.",
      );
      return false;
    }

    if (REQUIRED_DECLARATIONS.some((key) => !data.declarations[key])) {
      toast.error("Accept all required declarations before submitting.");
      return false;
    }

    return true;
  };

  const handleSubmit = () => {
    if (isPending || uploading) return;
    if (mode === "resubmit" && !applicationId) {
      toast.error("The application reference is missing.");
      return;
    }
    if (!validateForm()) return;

    const documentIds = documents
      .filter((doc) =>
        ["staged", "uploaded", "verified"].includes(doc.documentStatus),
      )
      .map((doc) => doc.id);

    startTransition(async () => {
      try {
        const payload = { data, documentIds };
        if (mode === "resubmit") {
          await resubmitLogisticsApplicationAction(
            type,
            applicationId!,
            payload,
          );
          toast.success("Your corrected application has been resubmitted.");
        } else {
          await submitLogisticsApplicationAction(type, payload);
          toast.success("Your application has been submitted for review.");
        }
        router.refresh();
        onSuccess?.();
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Unable to submit your application.",
        );
      }
    });
  };

  const inputClass =
    "mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-900 outline-none transition focus:border-shop-dark-green focus:ring-2 focus:ring-shop-dark-green/10";
  const labelClass = "block text-xs font-semibold text-slate-700";

  return (
    <form
      className="space-y-7 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-7"
      onSubmit={(event) => {
        event.preventDefault();
        handleSubmit();
      }}
    >
      <div>
        <h2 className="text-lg font-bold text-slate-900">
          {mode === "resubmit"
            ? "Update your application"
            : `Apply as a ${type === "driver" ? "Driver" : "Dispatch Rider"}`}
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Complete each section and upload clear supporting documents. Fields
          marked required must be completed.
        </p>
      </div>

      <section className="space-y-4">
        <h3 className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
          <FileText className="h-4 w-4 text-shop-dark-green" /> Personal and
          contact information
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          {(
            [
              ["firstName", "First name"],
              ["lastName", "Last name"],
              ["email", "Email address"],
              ["phone", "Phone number"],
              ["address", "Residential address"],
              ["city", "City"],
              ["state", "State"],
              ["lga", "Local Government Area (optional)"],
            ] as const
          ).map(([key, label]) => (
            <label className={labelClass} key={key}>
              {label}
              {key !== "lga" && <span className="text-rose-600"> *</span>}
              <input
                className={inputClass}
                type={key === "email" ? "email" : "text"}
                required={key !== "lga"}
                readOnly={key === "email"}
                value={data[key] || ""}
                onChange={(event) => setField(key, event.target.value)}
                autoComplete={
                  key === "firstName"
                    ? "given-name"
                    : key === "lastName"
                      ? "family-name"
                      : key === "email"
                        ? "email"
                        : key === "phone"
                          ? "tel"
                          : "off"
                }
              />
              {key === "email" && (
                <span className="mt-1 block text-[11px] font-normal text-slate-500">
                  Use the verified email address on your Spaazr account.
                </span>
              )}
            </label>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
          Licence or permit
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            {type === "driver"
              ? "Driver licence number"
              : "Rider permit number"}{" "}
            *
            <input
              className={inputClass}
              required
              value={data.licenceOrPermitNumber}
              onChange={(e) =>
                setField("licenceOrPermitNumber", e.target.value)
              }
            />
          </label>
          <label className={labelClass}>
            Expiry date (if applicable)
            <input
              className={inputClass}
              type="date"
              value={data.licenceOrPermitExpiryDate || ""}
              onChange={(e) =>
                setField("licenceOrPermitExpiryDate", e.target.value)
              }
            />
          </label>
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
          Vehicle information
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            Vehicle type *
            <select
              className={inputClass}
              value={data.vehicleType}
              onChange={(e) =>
                setField("vehicleType", e.target.value as LogisticsVehicleType)
              }
            >
              {(type === "rider"
                ? ["motorcycle"]
                : ["car", "van", "truck"]
              ).map((value) => (
                <option value={value} key={value}>
                  {value.charAt(0).toUpperCase() + value.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className={labelClass}>
            Ownership *
            <select
              className={inputClass}
              value={data.vehicleOwnership}
              onChange={(e) =>
                setField(
                  "vehicleOwnership",
                  e.target.value as "owned" | "authorized",
                )
              }
            >
              <option value="owned">I own this vehicle</option>
              <option value="authorized">I am authorised to use it</option>
            </select>
          </label>
          {data.vehicleOwnership === "authorized" && (
            <label className={labelClass}>
              Registered owner&apos;s full name *
              <input
                className={inputClass}
                required
                value={data.vehicleOwnerName || ""}
                onChange={(e) => setField("vehicleOwnerName", e.target.value)}
              />
            </label>
          )}
          <label className={labelClass}>
            Registration number *
            <input
              className={inputClass}
              required
              value={data.vehicleRegistrationNumber}
              onChange={(e) =>
                setField(
                  "vehicleRegistrationNumber",
                  e.target.value.toUpperCase(),
                )
              }
            />
          </label>
          <label className={labelClass}>
            Make *
            <input
              className={inputClass}
              required
              value={data.vehicleMake}
              onChange={(e) => setField("vehicleMake", e.target.value)}
            />
          </label>
          <label className={labelClass}>
            Model *
            <input
              className={inputClass}
              required
              value={data.vehicleModel}
              onChange={(e) => setField("vehicleModel", e.target.value)}
            />
          </label>
          <label className={labelClass}>
            Year *
            <input
              className={inputClass}
              type="number"
              min="1950"
              max={new Date().getFullYear() + 1}
              required
              value={data.vehicleYear}
              onChange={(e) =>
                setField(
                  "vehicleYear",
                  Number(
                    e.target.value,
                  ) as LogisticsApplicationData["vehicleYear"],
                )
              }
            />
          </label>
          <label className={labelClass}>
            Carrying capacity (kg) *
            <input
              className={inputClass}
              type="number"
              min="1"
              step="0.1"
              required
              value={data.vehicleCapacityKg}
              onChange={(e) =>
                setField(
                  "vehicleCapacityKg",
                  Number(
                    e.target.value,
                  ) as LogisticsApplicationData["vehicleCapacityKg"],
                )
              }
            />
          </label>
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
          <MapPin className="h-4 w-4 text-shop-dark-green" /> Preferred service
          zones
        </h3>
        <p className="text-xs leading-relaxed text-slate-500">
          Choose the active areas where you would prefer to receive delivery
          assignments. You can select more than one.
        </p>
        {zonesLoading ? (
          <p className="text-sm text-slate-500">Loading available zones…</p>
        ) : zones.length === 0 ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            No active service zones are currently available. Please try again
            later.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {zones.map((zone) => (
              <label
                key={zone.id}
                className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm hover:border-shop-dark-green"
              >
                <input
                  type="checkbox"
                  className="mt-1 accent-shop-dark-green"
                  checked={data.preferredZoneIds.includes(zone.id)}
                  onChange={(e) =>
                    setField(
                      "preferredZoneIds",
                      e.target.checked
                        ? [...data.preferredZoneIds, zone.id]
                        : data.preferredZoneIds.filter((id) => id !== zone.id),
                    )
                  }
                />
                <span className="min-w-0">
                  <span className="block font-semibold text-slate-800">
                    {zone.name}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {[zone.city, zone.state, zone.country]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h3 className="border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
          Emergency contact
        </h3>
        <div className="grid gap-4 sm:grid-cols-3">
          {(
            [
              ["emergencyContactName", "Full name"],
              ["emergencyContactPhone", "Phone number"],
              ["emergencyContactRelationship", "Relationship"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className={labelClass}>
              {label} *
              <input
                className={inputClass}
                required
                value={data[key]}
                onChange={(e) => setField(key, e.target.value)}
              />
            </label>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
          <Upload className="h-4 w-4 text-shop-dark-green" /> Supporting
          documents
        </h3>
        <p className="text-xs leading-relaxed text-slate-500">
          Accepted formats: PDF, JPEG, PNG and WEBP. Maximum file size: 10 MB
          per document. Upload readable, unaltered documents.
        </p>
        <div className="space-y-3">
          {requiredDocuments.map((item) => {
            const matching = documents.filter(
              (doc) =>
                doc.documentType === item.type &&
                doc.documentStatus !== "superseded",
            );
            const latest = matching[matching.length - 1];
            return (
              <div
                key={item.type}
                className="rounded-xl border border-slate-200 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-800">
                      {item.label} <span className="text-rose-600">*</span>
                    </p>
                    <p className="mt-1 text-xs text-slate-500">{item.hint}</p>
                    {latest && (
                      <p className="mt-2 text-xs font-medium text-emerald-700">
                        {latest.originalFilename} ·{" "}
                        {latest.documentStatus === "verified"
                          ? "Verified"
                          : latest.documentStatus === "uploaded"
                            ? "Previously submitted"
                            : "Uploaded"}
                      </p>
                    )}
                    {latest?.reviewNote && (
                      <p className="mt-1 text-xs text-rose-700">
                        Reviewer note: {latest.reviewNote}
                      </p>
                    )}
                    {latest && latest.documentStatus !== "staged" && (
                      <button
                        type="button"
                        onClick={() => openDocument(latest.id)}
                        className="mt-2 text-xs font-semibold text-shop-dark-green underline"
                      >
                        Preview existing document
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {latest?.documentStatus === "staged" && (
                      <button
                        type="button"
                        onClick={() => void removeStagedDocument(latest)}
                        className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"
                        aria-label="Remove staged document"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                      {uploading === item.type ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      {latest ? "Replace" : "Upload"}
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                        className="sr-only"
                        disabled={Boolean(uploading) || isPending}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) void uploadDocument(item.type, file);
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
          <ShieldCheck className="h-4 w-4 text-shop-dark-green" /> Declarations
          and consent
        </h3>
        {(
          [
            [
              "informationAccurate",
              "I confirm that the information supplied in this application is accurate and complete.",
            ],
            [
              "documentsAuthentic",
              "I confirm that the documents I have provided are genuine and belong to me or are lawfully available for this application.",
            ],
            [
              "backgroundCheckConsent",
              "I consent to Spaazr carrying out reasonable identity, licence and background verification checks for onboarding.",
            ],
            [
              "safetyTermsAccepted",
              "I agree to comply with applicable road-safety requirements and Spaazr Logistics operational and safety policies.",
            ],
          ] as const
        ).map(([key, text]) => (
          <label
            key={key}
            className="flex items-start gap-3 text-sm leading-relaxed text-slate-700"
          >
            <input
              type="checkbox"
              className="mt-1 accent-shop-dark-green"
              checked={data.declarations[key]}
              onChange={(e) => setDeclaration(key, e.target.checked)}
            />
            <span>
              {text} <span className="text-rose-600">*</span>
            </span>
          </label>
        ))}
      </section>

      <div className="flex flex-col gap-3 border-t border-slate-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs leading-relaxed text-slate-500">
          Submitting does not guarantee approval or activation. Your application
          and documents will be reviewed before any Logistics capability is
          granted.
        </p>
        <button
          type="submit"
          disabled={
            isPending ||
            Boolean(uploading) ||
            zonesLoading ||
            zones.length === 0
          }
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-shop-dark-green px-6 py-3 text-sm font-bold text-white transition hover:bg-shop-light-green disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {isPending
            ? "Submitting…"
            : mode === "resubmit"
              ? "Resubmit application"
              : "Submit application"}
        </button>
      </div>
    </form>
  );
}
