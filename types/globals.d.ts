export {};

declare global {
  interface CustomJwtSessionClaims {
    metadata?: {
      role?: string;
      logisticsRoles?: string[];
      operationalCapabilities?: string[];
    };
  }
}
