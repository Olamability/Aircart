export const APPLICATION_TYPES = ["vendor", "driver", "rider"] as const;
export type ApplicationType = (typeof APPLICATION_TYPES)[number];

export const APPLICATION_STATUSES = [
  "draft",
  "submitted",
  "under_review",
  "changes_requested",
  "resubmitted",
  "approved",
  "rejected",
  "withdrawn",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const ACTIVE_APPLICATION_STATUSES: readonly ApplicationStatus[] = [
  "draft",
  "submitted",
  "under_review",
  "changes_requested",
  "resubmitted",
];

export const VENDOR_BUSINESS_TYPES = [
  "sole_proprietorship",
  "partnership",
  "limited_liability_company",
  "other",
] as const;
export type VendorBusinessType = (typeof VENDOR_BUSINESS_TYPES)[number];

export const VENDOR_DOCUMENT_TYPES = [
  "cac_certificate",
  "tin_certificate",
  "government_id",
  "proof_of_address",
  "business_license",
  "other_supporting_document",
] as const;
export type VendorDocumentType = (typeof VENDOR_DOCUMENT_TYPES)[number];

export const LOGISTICS_VEHICLE_TYPES = [
  "car",
  "van",
  "truck",
  "motorcycle",
] as const;
export type LogisticsVehicleType = (typeof LOGISTICS_VEHICLE_TYPES)[number];

export const DRIVER_DOCUMENT_TYPES = [
  "government_id",
  "driver_license",
  "vehicle_registration",
  "proof_of_vehicle_ownership",
  "proof_of_address",
  "profile_photo",
  "other_supporting_document",
] as const;
export type DriverDocumentType = (typeof DRIVER_DOCUMENT_TYPES)[number];

export const RIDER_DOCUMENT_TYPES = [
  "government_id",
  "rider_permit",
  "vehicle_registration",
  "proof_of_vehicle_ownership",
  "proof_of_address",
  "profile_photo",
  "other_supporting_document",
] as const;
export type RiderDocumentType = (typeof RIDER_DOCUMENT_TYPES)[number];

export type LogisticsDocumentType = DriverDocumentType | RiderDocumentType;

export interface LogisticsApplicationData {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;

  address: string;
  city: string;
  state: string;
  lga?: string;

  licenceOrPermitNumber: string;
  licenceOrPermitExpiryDate?: string;

  vehicleOwnership: "owned" | "authorized";
  vehicleOwnerName?: string;
  vehicleType: LogisticsVehicleType;
  vehicleRegistrationNumber: string;
  vehicleMake: string;
  vehicleModel: string;
  vehicleYear: number;
  vehicleCapacityKg: number;

  preferredZoneIds: string[];

  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelationship: string;

  declarations: {
    informationAccurate: boolean;
    documentsAuthentic: boolean;
    backgroundCheckConsent: boolean;
    safetyTermsAccepted: boolean;
  };
}

export interface VendorApplicationData {
  // Store identity
  businessName: string;
  description: string;
  storeCategory: string;
  storeSubcategory?: string;
  logoAssetId?: string;

  // Public contact & location
  storeEmail: string;
  phone: string;
  storeAddress: string;
  storeCity: string;
  storeState: string;
  storeLga?: string;

  // Business registration
  registeredBusinessName?: string;
  businessType: VendorBusinessType;
  cacRegistrationNumber?: string;
  taxIdentificationNumber?: string;
  registeredBusinessAddress?: string;
  registeredBusinessCity?: string;
  registeredBusinessState?: string;
  registeredBusinessLga?: string;
}

export interface ApplicationDocumentDTO {
  id: string;
  applicationId: string | null;
  documentType: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  documentStatus:
    "staged" | "uploaded" | "verified" | "rejected" | "superseded";
  reviewNote: string | null;
  createdAt: string;
}

export interface ApplicantAuditTimelineItem {
  id: string;
  action: string;
  actorType: string;
  previousState: string | null;
  newState: string | null;
  applicantFeedback?: string | null;
  createdAt: string;
}

export interface AdminAuditTimelineItem {
  id: string;
  action: string;
  actorClerkUserId: string | null;
  actorType: string;
  previousState: string | null;
  newState: string | null;
  metadata: Record<string, unknown>;
  requestId: string | null;
  createdAt: string;
}

export interface ApplicantApplicationDTO<TData = Record<string, unknown>> {
  id: string;
  applicationReference: string;
  applicationType: ApplicationType;
  status: ApplicationStatus;
  submittedData: TData;
  submissionCount: number;
  submittedAt: string | null;
  resubmittedAt: string | null;
  reviewedAt: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  withdrawnAt: string | null;
  applicantFeedback: string | null;
  linkedVendorSanityId: string | null;
  documents: ApplicationDocumentDTO[];
  timeline: ApplicantAuditTimelineItem[];
  createdAt: string;
  updatedAt: string;
}

export interface AdminApplicationListItem {
  id: string;
  applicationReference: string;
  applicantClerkUserId: string;
  applicationType: ApplicationType;
  status: ApplicationStatus;
  businessName: string;
  applicantEmail: string;
  businessType: string;
  applicantName: string;
  applicantPhone: string;
  vehicleType: LogisticsVehicleType | null;
  submissionCount: number;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedByEmail: string | null;
  linkedVendorSanityId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminApplicationDetailDTO<TData = Record<string, unknown>> {
  id: string;
  applicationReference: string;
  applicantClerkUserId: string;
  applicationType: ApplicationType;
  status: ApplicationStatus;
  submittedData: TData;
  submissionCount: number;
  submittedAt: string | null;
  resubmittedAt: string | null;
  reviewedByClerkUserId: string | null;
  reviewedByEmail: string | null;
  reviewedAt: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  withdrawnAt: string | null;
  applicantFeedback: string | null;
  internalNotes: string | null;
  linkedVendorSanityId: string | null;
  documents: ApplicationDocumentDTO[];
  auditLogs: AdminAuditTimelineItem[];
  createdAt: string;
  updatedAt: string;
}
