-- Migrasi 014: Beri hak baca view analitik hanya kepada peran basis data pengelola (simkos_admin_role & simkos_tenant_role)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simkos_admin_role') THEN
    GRANT SELECT ON v_dashboard_kpi_summary, v_dashboard_monthly_revenue, v_dashboard_property_ranking TO simkos_admin_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simkos_tenant_role') THEN
    GRANT SELECT ON v_dashboard_kpi_summary, v_dashboard_monthly_revenue, v_dashboard_property_ranking TO simkos_tenant_role;
  END IF;
END $$;
