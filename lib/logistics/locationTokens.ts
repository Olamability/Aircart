import "server-only";

import {
  createHmac,
  timingSafeEqual,
} from "node:crypto";

export type ConfirmedLogisticsLocation = {
  user_id: string;
  zone_id: string;
  location_type: "pickup" | "destination";
  place_id: string | null;
  address_line_1: string;
  address_line_2: string | null;
  city: string;
  state: string;
  country: string;
  latitude: number;
  longitude: number;
};

type LocationTokenPayload = ConfirmedLogisticsLocation & {
  issued_at: number;
  expires_at: number;
};

type ExpectedLocationBinding = {
  user_id: string;
  zone_id: string;
  location_type: "pickup" | "destination";
};

const TOKEN_LIFETIME_SECONDS = 10 * 60;
const MAX_TOKEN_LENGTH = 4096;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function getSecret(): string {
  const secret = process.env.LOGISTICS_LOCATION_TOKEN_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error(
      "LOGISTICS_LOCATION_TOKEN_SECRET is missing or too short.",
    );
  }

  return secret;
}

function sign(value: string): string {
  return createHmac("sha256", getSecret())
    .update(value)
    .digest("base64url");
}

function isValidText(
  value: unknown,
  minimum: number,
  maximum: number,
): value is string {
  return (
    typeof value === "string" &&
    value.trim().length >= minimum &&
    value.length <= maximum
  );
}

function isValidNullableText(
  value: unknown,
  maximum: number,
): value is string | null {
  return (
    value === null ||
    (
      typeof value === "string" &&
      value.length <= maximum
    )
  );
}

function isValidPayload(
  value: unknown,
): value is LocationTokenPayload {
  if (!isRecord(value)) return false;

  return (
    isValidText(value.user_id, 1, 256) &&
    isValidText(value.zone_id, 36, 36) &&
    UUID_PATTERN.test(value.zone_id) &&
    (
      value.location_type === "pickup" ||
      value.location_type === "destination"
    ) &&
    isValidNullableText(value.place_id, 256) &&
    isValidText(value.address_line_1, 3, 240) &&
    isValidNullableText(value.address_line_2, 240) &&
    isValidText(value.city, 2, 120) &&
    isValidText(value.state, 2, 100) &&
    isValidText(value.country, 2, 100) &&
    typeof value.latitude === "number" &&
    Number.isFinite(value.latitude) &&
    value.latitude >= -90 &&
    value.latitude <= 90 &&
    typeof value.longitude === "number" &&
    Number.isFinite(value.longitude) &&
    value.longitude >= -180 &&
    value.longitude <= 180 &&
    Number.isSafeInteger(value.issued_at) &&
    Number.isSafeInteger(value.expires_at)
  );
}

export function createLocationToken(
  location: ConfirmedLogisticsLocation,
): string {
  if (
    !isValidPayload({
      ...location,
      issued_at: 0,
      expires_at: TOKEN_LIFETIME_SECONDS,
    })
  ) {
    throw new Error("Cannot create a token for an invalid location.");
  }

  const now = Math.floor(Date.now() / 1000);

  const payload: LocationTokenPayload = {
    ...location,
    issued_at: now,
    expires_at: now + TOKEN_LIFETIME_SECONDS,
  };

  const encoded = Buffer
    .from(JSON.stringify(payload))
    .toString("base64url");

  return `${encoded}.${sign(encoded)}`;
}

export function verifyLocationToken(
  token: unknown,
  expected: ExpectedLocationBinding,
): ConfirmedLogisticsLocation | null {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > MAX_TOKEN_LENGTH ||
    !isValidText(expected.user_id, 1, 256) ||
    !UUID_PATTERN.test(expected.zone_id) ||
    (
      expected.location_type !== "pickup" &&
      expected.location_type !== "destination"
    )
  ) {
    return null;
  }

  const parts = token.split(".");

  if (parts.length !== 2) return null;

  const [encoded, suppliedSignature] = parts;

  if (
    !BASE64URL_PATTERN.test(encoded) ||
    !BASE64URL_PATTERN.test(suppliedSignature)
  ) {
    return null;
  }

  let expectedSignature: string;

  try {
    expectedSignature = sign(encoded);
  } catch {
    // Missing server secret is a configuration failure, not an invalid token.
    throw new Error(
      "Location token verification is not configured.",
    );
  }

  const suppliedBuffer = Buffer.from(
    suppliedSignature,
    "base64url",
  );

  const expectedBuffer = Buffer.from(
    expectedSignature,
    "base64url",
  );

  if (
    suppliedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    return null;
  }

  let decoded: unknown;

  try {
    decoded = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as unknown;
  } catch {
    return null;
  }

  if (!isValidPayload(decoded)) return null;

  const now = Math.floor(Date.now() / 1000);

  if (
    decoded.user_id !== expected.user_id ||
    decoded.zone_id !== expected.zone_id ||
    decoded.location_type !== expected.location_type ||
    decoded.issued_at > now + 30 ||
    decoded.expires_at <= now ||
    decoded.expires_at <= decoded.issued_at ||
    decoded.expires_at - decoded.issued_at >
      TOKEN_LIFETIME_SECONDS
  ) {
    return null;
  }

  return {
    user_id: decoded.user_id,
    zone_id: decoded.zone_id,
    location_type: decoded.location_type,
    place_id: decoded.place_id,
    address_line_1: decoded.address_line_1.trim(),
    address_line_2: decoded.address_line_2?.trim() || null,
    city: decoded.city.trim(),
    state: decoded.state.trim(),
    country: decoded.country.trim(),
    latitude: decoded.latitude,
    longitude: decoded.longitude,
  };
}