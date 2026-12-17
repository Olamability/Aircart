import {
  DRIVER_DOCUMENT_TYPES,
  LOGISTICS_VEHICLE_TYPES,
  RIDER_DOCUMENT_TYPES,
  type ApplicationType,
  type LogisticsApplicationData,
  type LogisticsDocumentType,
  type LogisticsVehicleType,
} from "./types";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[+0-9()\s-]{7,24}$/;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function required(
  value: unknown,
  label: string,
  min: number,
  max: number,
): string {
  const result = clean(value);
  if (result.length < min || result.length > max) {
    throw new Error(`${label} must be between ${min} and ${max} characters.`);
  }
  return result;
}

function optional(
  value: unknown,
  label: string,
  max: number,
): string | undefined {
  const result = clean(value);
  if (result.length > max) {
    throw new Error(`${label} cannot exceed ${max} characters.`);
  }
  return result || undefined;
}

function numericInput(value: unknown, label: string): number {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim()))
  ) {
    throw new Error(`${label} must be a valid number.`);
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`${label} must be a valid number.`);
  }
  return parsed;
}

export function isLogisticsDocumentType(
  applicationType: ApplicationType,
  value: unknown,
): value is LogisticsDocumentType {
  if (typeof value !== "string") return false;

  const allowed =
    applicationType === "driver"
      ? DRIVER_DOCUMENT_TYPES
      : applicationType === "rider"
        ? RIDER_DOCUMENT_TYPES
        : [];

  return (allowed as readonly string[]).includes(value);
}

export function validateLogisticsDocuments(
  applicationType: "driver" | "rider",
  documents: Array<{ documentType: string }>,
): void {
  const types = new Set(documents.map((document) => document.documentType));

  const requiredTypes =
    applicationType === "driver"
      ? [
          "government_id",
          "driver_license",
          "vehicle_registration",
          "proof_of_vehicle_ownership",
          "proof_of_address",
          "profile_photo",
        ]
      : [
          "government_id",
          "rider_permit",
          "vehicle_registration",
          "proof_of_vehicle_ownership",
          "proof_of_address",
          "profile_photo",
        ];

  const missing = requiredTypes.filter((type) => !types.has(type));

  if (missing.length) {
    throw new Error(
      `Please upload all required documents: ${missing.join(", ")}.`,
    );
  }
}

export function validateAndNormalizeLogisticsApplication(
  applicationType: "driver" | "rider",
  rawInput: unknown,
): LogisticsApplicationData {
  if (
    typeof rawInput !== "object" ||
    rawInput === null ||
    Array.isArray(rawInput)
  ) {
    throw new Error("Application details must be a valid object.");
  }

  const input = rawInput as Record<string, unknown>;

  const firstName = required(input.firstName, "First name", 1, 100);
  const lastName = required(input.lastName, "Last name", 1, 100);

  const email = clean(input.email).toLowerCase();
  if (!email || email.length > 160 || !EMAIL_REGEX.test(email)) {
    throw new Error("Please provide a valid email address.");
  }

  const phone = required(input.phone, "Phone number", 7, 24);
  if (!PHONE_REGEX.test(phone)) {
    throw new Error("Please provide a valid phone number.");
  }

  const address = required(input.address, "Residential address", 5, 240);
  const city = required(input.city, "City", 2, 100);
  const state = required(input.state, "State", 2, 100);
  const lga = optional(input.lga, "LGA", 100);

  const licenceOrPermitNumber = required(
    input.licenceOrPermitNumber,
    applicationType === "driver"
      ? "Driver licence number"
      : "Rider permit number",
    3,
    80,
  );

  const rawExpiry = clean(input.licenceOrPermitExpiryDate);
  let licenceOrPermitExpiryDate: string | undefined;

  if (rawExpiry) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawExpiry)) {
      throw new Error("Licence or permit expiry date must be a valid date.");
    }

    const parsed = new Date(`${rawExpiry}T00:00:00.000Z`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== rawExpiry
    ) {
      throw new Error("Licence or permit expiry date is invalid.");
    }

    if (parsed.getTime() <= Date.now()) {
      throw new Error("Your licence or permit must not be expired.");
    }

    licenceOrPermitExpiryDate = rawExpiry;
  }

  const vehicleOwnership = input.vehicleOwnership;
  if (vehicleOwnership !== "owned" && vehicleOwnership !== "authorized") {
    throw new Error(
      "Please specify whether the vehicle is owned or authorized.",
    );
  }

  const vehicleOwnerName = optional(
    input.vehicleOwnerName,
    "Vehicle owner name",
    160,
  );
  if (vehicleOwnership === "authorized" && !vehicleOwnerName) {
    throw new Error(
      "Vehicle owner name is required for an authorized vehicle.",
    );
  }

  const rawVehicleType = clean(input.vehicleType);
  if (
    !(LOGISTICS_VEHICLE_TYPES as readonly string[]).includes(rawVehicleType)
  ) {
    throw new Error("Please select a valid vehicle type.");
  }

  const vehicleType = rawVehicleType as LogisticsVehicleType;

  if (applicationType === "driver" && vehicleType === "motorcycle") {
    throw new Error("Driver applications require a car, van or truck.");
  }

  if (applicationType === "rider" && vehicleType !== "motorcycle") {
    throw new Error("Dispatch rider applications require a motorcycle.");
  }

  const vehicleRegistrationNumber = required(
    input.vehicleRegistrationNumber,
    "Vehicle registration number",
    2,
    40,
  ).toUpperCase();

  const vehicleMake = required(input.vehicleMake, "Vehicle make", 2, 80);
  const vehicleModel = required(input.vehicleModel, "Vehicle model", 1, 80);

  const currentYear = new Date().getFullYear();
  const vehicleYear = numericInput(input.vehicleYear, "Vehicle year");
  if (
    !Number.isInteger(vehicleYear) ||
    vehicleYear < 1950 ||
    vehicleYear > currentYear + 1
  ) {
    throw new Error("Please provide a valid vehicle manufacturing year.");
  }

  const vehicleCapacityKg = numericInput(
    input.vehicleCapacityKg,
    "Vehicle capacity",
  );
  if (
    !Number.isFinite(vehicleCapacityKg) ||
    vehicleCapacityKg <= 0 ||
    vehicleCapacityKg > 100000
  ) {
    throw new Error(
      "Vehicle carrying capacity must be greater than 0 and at most 100,000 kg.",
    );
  }

  if (
    !Array.isArray(input.preferredZoneIds) ||
    input.preferredZoneIds.length < 1 ||
    input.preferredZoneIds.length > 100
  ) {
    throw new Error("Select between 1 and 100 preferred service zones.");
  }

  const preferredZoneIds = input.preferredZoneIds.map((value) => {
    if (typeof value !== "string" || !UUID_REGEX.test(value.trim())) {
      throw new Error("One or more selected service zones are invalid.");
    }
    return value.trim().toLowerCase();
  });

  if (new Set(preferredZoneIds).size !== preferredZoneIds.length) {
    throw new Error("Duplicate preferred service zones are not allowed.");
  }

  const emergencyContactName = required(
    input.emergencyContactName,
    "Emergency contact name",
    2,
    100,
  );
  const emergencyContactPhone = required(
    input.emergencyContactPhone,
    "Emergency contact phone",
    7,
    24,
  );
  if (!PHONE_REGEX.test(emergencyContactPhone)) {
    throw new Error("Please provide a valid emergency contact phone number.");
  }

  const emergencyContactRelationship = required(
    input.emergencyContactRelationship,
    "Emergency contact relationship",
    2,
    60,
  );

  if (
    typeof input.declarations !== "object" ||
    input.declarations === null ||
    Array.isArray(input.declarations)
  ) {
    throw new Error("All required declarations must be accepted.");
  }

  const declarations = input.declarations as Record<string, unknown>;
  const declarationKeys = [
    "informationAccurate",
    "documentsAuthentic",
    "backgroundCheckConsent",
    "safetyTermsAccepted",
  ] as const;

  for (const key of declarationKeys) {
    if (declarations[key] !== true) {
      throw new Error(
        "All required declarations and consents must be accepted.",
      );
    }
  }

  return {
    firstName,
    lastName,
    email,
    phone,
    address,
    city,
    state,
    lga,
    licenceOrPermitNumber,
    licenceOrPermitExpiryDate,
    vehicleOwnership,
    vehicleOwnerName,
    vehicleType,
    vehicleRegistrationNumber,
    vehicleMake,
    vehicleModel,
    vehicleYear,
    vehicleCapacityKg,
    preferredZoneIds,
    emergencyContactName,
    emergencyContactPhone,
    emergencyContactRelationship,
    declarations: {
      informationAccurate: true,
      documentsAuthentic: true,
      backgroundCheckConsent: true,
      safetyTermsAccepted: true,
    },
  };
}
