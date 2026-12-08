-- Spaazr Logistics: enforce append-only audit permissions

REVOKE UPDATE, DELETE
ON TABLE public.logistics_audit_logs
FROM service_role;
