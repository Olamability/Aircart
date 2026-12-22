import "server-only";

const GEOAPIFY_BASE_URL = "https://api.geoapify.com/v1/geocode";
const MIN_CONFIDENCE = 0.5;
const REQUEST_TIMEOUT_MS = 8000;

export type LogisticsZone = {
  id: string;
  country: string;
  state: string;
  city: string | null;
};

export type VerifiedGeoapifyLocation = {
  place_id: string | null;
  address_line_1: string;
  address_line_2: string | null;
  city: string;
  state: string;
  country: string;
  country_code: string;
  latitude: number;
  longitude: number;
  confidence: number;
};

type GeoapifyProperties = {
  place_id?: string;
  formatted?: string;
  address_line1?: string;
  address_line2?: string;
  street?: string;
  housenumber?: string;
  suburb?: string;
  neighbourhood?: string;
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  state?: string;
  country?: string;
  country_code?: string;
  lat?: number;
  lon?: number;
  rank?: {
    confidence?: number;
    confidence_street_level?: number;
    confidence_building_level?: number;
  };
};

type GeoapifyFeature = {
  properties?: GeoapifyProperties;
};

type GeoapifyResponse = {
  features?: GeoapifyFeature[];
};

export class GeoapifyError extends Error {
  constructor(
    message: string,
    public readonly status = 502,
  ) {
    super(message);
    this.name = "GeoapifyError";
  }
}

function getApiKey(): string {
  const key = process.env.GEOAPIFY_API_KEY?.trim();

  if (!key) {
    throw new GeoapifyError(
      "Location services are not configured.",
      503,
    );
  }

  return key;
}

function normalize(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function normalizeState(value: string): string {
  return normalize(value).replace(/\s+state$/, "");
}

function getCity(properties: GeoapifyProperties): string {
  return (
    properties.city ||
    properties.town ||
    properties.village ||
    properties.municipality ||
    ""
  ).trim();
}

function getAddressLine1(
  properties: GeoapifyProperties,
): string {
  const address = properties.address_line1?.trim();

  if (address) return address;

  const street = properties.street?.trim();
  const houseNumber = properties.housenumber?.trim();

  if (street && houseNumber) {
    return `${houseNumber} ${street}`;
  }

  return street || "";
}

function validateZone(
  properties: GeoapifyProperties,
  zone: LogisticsZone,
): boolean {
  const countryCode = properties.country_code?.toLowerCase();
  const state = properties.state?.trim();
  const city = getCity(properties);

  if (
    countryCode !== "ng" ||
    !state ||
    normalizeState(state) !== normalizeState(zone.state) ||
    !properties.country ||
    normalize(properties.country) !== normalize(zone.country)
  ) {
    return false;
  }

  if (
    zone.city &&
    (
      !city ||
      normalize(city) !== normalize(zone.city)
    )
  ) {
    return false;
  }

  return true;
}

function parseCoordinates(
  latitude: unknown,
  longitude: unknown,
): { latitude: number; longitude: number } | null {
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return { latitude, longitude };
}

function parseVerifiedLocation(
  properties: GeoapifyProperties,
  zone: LogisticsZone,
  coordinateOverride?: {
    latitude: number;
    longitude: number;
  },
): VerifiedGeoapifyLocation | null {
  const addressLine1 = getAddressLine1(properties);
  const city = getCity(properties);
  const state = properties.state?.trim() || "";
  const country = properties.country?.trim() || "";

  const coordinates = parseCoordinates(
    coordinateOverride?.latitude ?? properties.lat,
    coordinateOverride?.longitude ?? properties.lon,
  );

  const confidence = properties.rank?.confidence;
  const streetConfidence =
    properties.rank?.confidence_street_level;
  const buildingConfidence =
    properties.rank?.confidence_building_level;

  if (
    !validateZone(properties, zone) ||
    addressLine1.length < 3 ||
    addressLine1.length > 240 ||
    !city ||
    city.length > 120 ||
    !coordinates ||
    typeof confidence !== "number" ||
    !Number.isFinite(confidence) ||
    confidence < MIN_CONFIDENCE ||
    (
      typeof streetConfidence === "number" &&
      (
        !Number.isFinite(streetConfidence) ||
        streetConfidence < MIN_CONFIDENCE
      )
    ) ||
    (
      typeof buildingConfidence === "number" &&
      (
        !Number.isFinite(buildingConfidence) ||
        buildingConfidence < MIN_CONFIDENCE
      )
    )
  ) {
    return null;
  }

  return {
    place_id:
      typeof properties.place_id === "string"
        ? properties.place_id
        : null,
    address_line_1: addressLine1,
    address_line_2:
      properties.address_line2?.trim() || null,
    city,
    state,
    country,
    country_code: "ng",
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    confidence,
  };
}

async function geoapifyRequest(
  path: string,
  params: Record<string, string>,
): Promise<GeoapifyResponse> {
  const url = new URL(`${GEOAPIFY_BASE_URL}/${path}`);

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  url.searchParams.set("apiKey", getApiKey());

  let response: Response;

  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/geo+json, application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (
        error.name === "TimeoutError" ||
        error.name === "AbortError"
      )
    ) {
      throw new GeoapifyError(
        "Location search timed out. Please try again.",
        504,
      );
    }

    throw new GeoapifyError(
      "Location services are temporarily unavailable.",
      503,
    );
  }

  if (response.status === 429) {
    throw new GeoapifyError(
      "Location search is temporarily busy. Please try again shortly.",
      503,
    );
  }

  if (response.status >= 500) {
    throw new GeoapifyError(
      "Location services are temporarily unavailable.",
      503,
    );
  }

  if (!response.ok) {
    throw new GeoapifyError(
      "Unable to verify this location right now.",
      502,
    );
  }

  let data: unknown;

  try {
    data = await response.json();
  } catch {
    throw new GeoapifyError(
      "The location provider returned an invalid response.",
      502,
    );
  }

  if (
    typeof data !== "object" ||
    data === null ||
    !("features" in data) ||
    !Array.isArray(data.features)
  ) {
    throw new GeoapifyError(
      "The location provider returned an invalid response.",
      502,
    );
  }

  return data as GeoapifyResponse;
}

export async function searchGeoapifyAddresses(
  query: string,
  zone: LogisticsZone,
): Promise<VerifiedGeoapifyLocation[]> {
  const text = query.trim();

  if (text.length < 3 || text.length > 160) {
    return [];
  }

  const data = await geoapifyRequest("autocomplete", {
    text: `${text}, ${zone.city || zone.state}, ${zone.state}, Nigeria`,
    filter: "countrycode:ng",
    format: "geojson",
    limit: "8",
  });

  return (data.features || [])
    .map((feature) =>
      feature.properties
        ? parseVerifiedLocation(feature.properties, zone)
        : null,
    )
    .filter(
      (location): location is VerifiedGeoapifyLocation =>
        location !== null &&
        location.place_id !== null,
    );
}

export async function reverseGeoapifyCoordinates(
  latitude: number,
  longitude: number,
  zone: LogisticsZone,
): Promise<VerifiedGeoapifyLocation | null> {
  if (!parseCoordinates(latitude, longitude)) {
    return null;
  }

  const data = await geoapifyRequest("reverse", {
    lat: String(latitude),
    lon: String(longitude),
    format: "geojson",
    limit: "1",
  });

  const properties = data.features?.[0]?.properties;

  if (!properties) return null;

  // Preserve the exact coordinates selected on the map.
  return parseVerifiedLocation(properties, zone, {
    latitude,
    longitude,
  });
}