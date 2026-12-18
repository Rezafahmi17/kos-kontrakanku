# Dokumentasi REST API & Integrasi Layanan SIMKOS (Fitur 131)

Dokumentasi mesin (JSON OpenAPI) juga dapat diakses langsung melalui `GET /api/v1/docs`.

## Autentikasi & Pembatasan Laju
- Semua endpoint `/api/v1/*` menerima `Authorization: Bearer <JWT>` atau `X-API-Key: sk_simkos_...`.
- Setiap kunci API memiliki batas laju per menit tersendiri (`rate_limit_per_min`). Jika terlampaui, server mengembalikan `429 Too Many Requests` beserta header `Retry-After`.

## 1. REST API Entitas Utama (`/api/v1/properties`)

### Daftar Properti (`GET /api/v1/properties`)
```bash
curl -H "X-API-Key: sk_simkos_xxx" http://localhost:5000/api/v1/properties
```
Respons `200 OK`:
```json
{ "count": 1, "items": [{ "id": 1, "name": "Kos Melati", "type": "kos", "address": "Jl. Merdeka", "city": "Bandar Lampung" }] }
```

### Detail Properti (`GET /api/v1/properties/:id`)
```bash
curl -H "X-API-Key: sk_simkos_xxx" http://localhost:5000/api/v1/properties/1
```
Status: `200` (ditemukan), `400` (ID tidak valid), `401` (belum autentikasi), `404` (tidak ditemukan).

### Tambah Properti (`POST /api/v1/properties`)
```bash
curl -X POST -H "X-API-Key: sk_simkos_xxx" -H "Content-Type: application/json" \
  -d '{"name":"Kos Baru","type":"kos","address":"Jl. Pagar Alam","city":"Bandar Lampung"}' \
  http://localhost:5000/api/v1/properties
```
Status: `201` (dibuat), `400` (validasi gagal), `401` (tanpa izin), `403` (peran tidak boleh menulis).

### Ubah Properti (`PUT /api/v1/properties/:id`) & Hapus (`DELETE /api/v1/properties/:id`)
```bash
curl -X PUT -H "X-API-Key: sk_simkos_xxx" -H "Content-Type: application/json" \
  -d '{"name":"Kos Diperbarui"}' http://localhost:5000/api/v1/properties/1

curl -X DELETE -H "X-API-Key: sk_simkos_xxx" http://localhost:5000/api/v1/properties/1
```

## 2. Kunci API Per Pengguna (`/api/integrations/api-keys`)
- `POST /api/integrations/api-keys` -> mengembalikan `api_key` mentah **satu kali** (database hanya menyimpan hash SHA-256).
- `DELETE /api/integrations/api-keys/:id` -> mencabut kunci sehingga langsung ditolak `401`.

## 3. Webhook Keluar HMAC (`/api/integrations/webhooks`)
- `POST /api/integrations/webhooks`, `POST /api/integrations/webhooks/dispatch`, `POST /api/integrations/webhooks/process`.
- Setiap pengiriman menyertakan header `X-SIMKOS-Signature: sha256=<hmac>` dengan jadwal coba ulang backoff (`60s` → `300s` → `1800s`).

## 4. Antrean Surel Outbox, Layanan Publik, Impor Eksternal, & Pekerjaan Latar
- `POST /api/integrations/email-outbox` & `POST /api/integrations/email-outbox/process` (menggunakan `FOR UPDATE SKIP LOCKED` agar tahan pekerja ganda).
- `GET /api/integrations/public/exchange-rates?base=USD` (cache TTL 1 jam + fallback bila layanan publik mati).
- `POST /api/integrations/external-import/run` (impor idempoten + laporan kesalahan per baris).
- `POST /api/integrations/jobs`, `GET /api/integrations/jobs/:id`, `POST /api/integrations/jobs/process`.
