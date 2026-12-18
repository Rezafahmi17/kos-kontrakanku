-- Fitur 19: Akun/peran basis data berlapis menurut peran (Prinsip Hak Minimum: GRANT & REVOKE)
-- Dijalankan pada PostgreSQL (Neon) oleh pemilik database (neondb_owner)

DO $$
DECLARE
  rname TEXT;
BEGIN
  FOREACH rname IN ARRAY ARRAY['simkos_public_role', 'simkos_customer_role', 'simkos_tenant_role', 'simkos_admin_role']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = rname) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT', rname);
    END IF;
    EXECUTE format('GRANT %I TO %I', rname, current_user);
  END LOOP;
END
$$;

-- Cabut hak bawaan PUBLIC agar peran terbatas hanya menerima hak yang diberikan secara eksplisit
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM simkos_public_role, simkos_customer_role, simkos_tenant_role, simkos_admin_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM simkos_public_role, simkos_customer_role, simkos_tenant_role, simkos_admin_role;

GRANT USAGE ON SCHEMA public TO simkos_public_role, simkos_customer_role, simkos_tenant_role, simkos_admin_role;

-- 1. simkos_public_role: hanya boleh membaca katalog publik & tabel acuan
GRANT SELECT ON TABLE properties, property_photos, property_facilities, rooms, reviews, v_team_properties,
  ref_property_types, ref_room_statuses, ref_booking_statuses, ref_payment_methods
  TO simkos_public_role;

-- 2. simkos_customer_role: baca katalog + tabel acuan + view milik sendiri, tulis pemesanan/pembayaran/pengaduan/pesan/ulasan;
--    DITOLAK menulis ke tabel properties, rooms, roles, permissions, role_permissions, user_roles, account_status_logs
GRANT SELECT ON TABLE properties, property_photos, property_facilities, rooms, users,
  v_owned_bookings, v_owned_payments, v_team_properties,
  ref_property_types, ref_room_statuses, ref_booking_statuses, ref_payment_methods
  TO simkos_customer_role;
GRANT SELECT, INSERT, UPDATE ON TABLE bookings, payments, complaints, messages, reviews, notifications
  TO simkos_customer_role;
GRANT USAGE, SELECT ON SEQUENCE bookings_id_seq, payments_id_seq, complaints_id_seq, messages_id_seq, reviews_id_seq, notifications_id_seq
  TO simkos_customer_role;

-- 3. simkos_tenant_role: kelola properti & kamar, konfirmasi pesanan/pembayaran/pengaduan;
--    DITOLAK mengubah tabel roles, permissions, role_permissions, user_roles, account_status_logs
GRANT SELECT ON TABLE users, v_owned_bookings, v_owned_payments, v_team_properties,
  ref_property_types, ref_room_statuses, ref_booking_statuses, ref_payment_methods
  TO simkos_tenant_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE properties, property_photos, property_facilities, rooms
  TO simkos_tenant_role;
GRANT SELECT, UPDATE ON TABLE bookings, payments, complaints
  TO simkos_tenant_role;
GRANT SELECT, INSERT, UPDATE ON TABLE messages, notifications, activity_logs, important_documents
  TO simkos_tenant_role;
GRANT USAGE, SELECT ON SEQUENCE properties_id_seq, property_photos_id_seq, property_facilities_id_seq, rooms_id_seq, messages_id_seq, notifications_id_seq, activity_logs_id_seq, important_documents_id_seq
  TO simkos_tenant_role;

-- 4. simkos_admin_role: hak operasional admin termasuk RBAC & audit (bukan pemilik skema, tidak bisa DROP TABLE)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO simkos_admin_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO simkos_admin_role;
