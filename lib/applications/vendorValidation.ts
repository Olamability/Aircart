import {
  VENDOR_BUSINESS_TYPES,
  VENDOR_DOCUMENT_TYPES,
  type VendorApplicationData,
  type VendorBusinessType,
  type VendorDocumentType,
} from "./types";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[+0-9()\s-]{7,24}$/;

export function isVendorBusinessType(
  value: unknown,
): value is VendorBusinessType {
  return (
    typeof value === "string" &&
    (VENDOR_BUSINESS_TYPES as readonly string[]).includes(value)
  );
}

export function isVendorDocumentType(
  value: unknown,
): value is VendorDocumentType {
  return (
    typeof value === "string" &&
    (VENDOR_DOCUMENT_TYPES as readonly string[]).includes(value)
  );
}

export function requiresFormalRegistration(businessType: VendorBusinessType): boolean {
  return (
    businessType === "limited_liability_company" ||
    businessType === "partnership"
  );
}

function cleanStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function validateRequiredText(
  value: string,
  fieldLabel: string,
  minLen: number,
  maxLen: number,
): string {
  if (!value || value.length < minLen) {
    throw new Error(
      `${fieldLabel} must be at least ${minLen} character${minLen === 1 ? "" : "s"}.`,
    );
  }
  if (value.length > maxLen) {
    throw new Error(`${fieldLabel} cannot exceed ${maxLen} characters.`);
  }
  return value;
}

function validateOptionalText(
  value: string,
  fieldLabel: string,
  maxLen: number,
): string | undefined {
  if (!value) return undefined;
  if (value.length > maxLen) {
    throw new Error(`${fieldLabel} cannot exceed ${maxLen} characters.`);
  }
  return value;
}

/**
 * Validates and normalizes vendor onboarding application fields server-side.
 * CAC registration and TIN are conditionally required only for formal registered entities
 * (Limited Liability Companies and Partnerships).
 */
export function validateAndNormalizeVendorApplication(
  rawInput: unknown,
): VendorApplicationData {
  if (typeof rawInput !== "object" || rawInput === null) {
    throw new Error("Application details must be a valid object.");
  }

  const input = rawInput as Record<string, unknown>;

  const businessName = validateRequiredText(
    cleanStr(input.businessName),
    "Store / business name",
    2,
    100,
  );
  const description = validateRequiredText(
    cleanStr(input.description),
    "Store description",
    20,
    1000,
  );
  const storeCategory = validateRequiredText(
    cleanStr(input.storeCategory),
    "Store category",
    2,
    80,
  );
  const storeSubcategory = validateOptionalText(
    cleanStr(input.storeSubcategory),
    "Store subcategory",
    80,
  );
  const logoAssetId = validateOptionalText(
    cleanStr(input.logoAssetId),
    "Store logo asset ID",
    160,
  );

  const storeEmail = cleanStr(input.storeEmail).toLowerCase();
  if (!storeEmail || !EMAIL_REGEX.test(storeEmail) || storeEmail.length > 160) {
    throw new Error("A valid public store contact email is required.");
  }

  const phone = cleanStr(input.phone);
  if (!phone || !PHONE_REGEX.test(phone)) {
    throw new Error("A valid store contact phone number is required.");
  }

  const storeAddress = validateRequiredText(
    cleanStr(input.storeAddress),
    "Store address",
    5,
    240,
  );
  const storeCity = validateRequiredText(
    cleanStr(input.storeCity),
    "Store city",
    2,
    100,
  );
  const storeState = validateRequiredText(
    cleanStr(input.storeState),
    "Store state",
    2,
    100,
  );
  const storeLga = validateOptionalText(
    cleanStr(input.storeLga),
    "Store LGA",
    100,
  );

  const rawBusinessType = cleanStr(input.businessType);
  if (!isVendorBusinessType(rawBusinessType)) {
    throw new Error("Please select a valid business type.");
  }
  const businessType = rawBusinessType;

  const registeredBusinessName = validateOptionalText(
    cleanStr(input.registeredBusinessName),
    "Registered business name",
    160,
  );
  const cacRegistrationNumber = validateOptionalText(
    cleanStr(input.cacRegistrationNumber).toUpperCase(),
    "CAC registration number",
    60,
  );
  const taxIdentificationNumber = validateOptionalText(
    cleanStr(input.taxIdentificationNumber).toUpperCase(),
    "Tax Identification Number (TIN)",
    60,
  );
  const registeredBusinessAddress = validateOptionalText(
    cleanStr(input.registeredBusinessAddress),
    "Registered business address",
    240,
  );
  const registeredBusinessCity = validateOptionalText(
    cleanStr(input.registeredBusinessCity),
    "Registered business city",
    100,
  );
  const registeredBusinessState = validateOptionalText(
    cleanStr(input.registeredBusinessState),
    "Registered business state",
    100,
  );
  const registeredBusinessLga = validateOptionalText(
    cleanStr(input.registeredBusinessLga),
    "Registered business LGA",
    100,
  );

  // Conditional compliance checks for formal business structures
  if (requiresFormalRegistration(businessType)) {
    if (!registeredBusinessName || registeredBusinessName.length < 2) {
      throw new Error(
        "Registered legal business name is required for Partnerships and Limited Liability Companies.",
      );
    }
    if (!cacRegistrationNumber || cacRegistrationNumber.length < 4) {
      throw new Error(
        "CAC Registration Number is required for Partnerships and Limited Liability Companies.",
      );
    }
    if (!registeredBusinessAddress || registeredBusinessAddress.length < 5) {
      throw new Error(
        "Registered business address is required for Partnerships and Limited Liability Companies.",
      );
    }
  }

  return {
    businessName,
    description,
    storeCategory,
    storeSubcategory,
    logoAssetId,
    storeEmail,
    phone,
    storeAddress,
    storeCity,
    storeState,
    storeLga,
    registeredBusinessName: registeredBusinessName || businessName,
    businessType,
    cacRegistrationNumber,
    taxIdentificationNumber,
    registeredBusinessAddress,
    registeredBusinessCity,
    registeredBusinessState,
    registeredBusinessLga,
  };
}

/**
 * Verifies required supporting evidence based on the applicant's business type.
 */
export function validateVendorDocumentsForBusinessType(
  businessType: VendorBusinessType,
  documents: Array<{ documentType: string }>,
): void {
  if (!documents || documents.length === 0) {
    throw new Error(
      "Please upload at least one supporting verification document.",
    );
  }

  if (requiresFormalRegistration(businessType)) {
    const hasCacDoc = documents.some(
      (doc) => doc.documentType === "cac_certificate",
    );
    if (!hasCacDoc) {
      throw new Error(
        "Partnerships and Limited Liability Companies must upload a CAC Certificate or registration document.",
      );
    }
  } else {
    const hasIdentityOrLicense = documents.some((doc) =>
      [
        "government_id",
        "cac_certificate",
        "business_license",
        "proof_of_address",
        "other_supporting_document",
      ].includes(doc.documentType),
    );
    if (!hasIdentityOrLicense) {
      throw new Error(
        "Please provide a Government ID or business verification document.",
      );
    }
  }
}
