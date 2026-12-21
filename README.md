# Viyond Booking Portal

Portal sewa motor Bali dengan tarif dari data armada, pengecekan dokumen dan pengiriman pesanan ke n8n.

Atur katalog di `src/config/siteConfig.ts`. Pemetaan tarif ada di `src/lib/fleetPricing.ts`. Untuk rute pembuatan pesanan, arahkan `N8N_WEBHOOK_BASE_URL` ke server uji.

## Menjalankan aplikasi

Gunakan Node.js 24 dan npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Buka [localhost:3000](http://localhost:3000).

Simpan konfigurasi lokal di `.env.local`. Beberapa rute punya alamat webhook bawaan. Periksa tujuan di kode sebelum mengirim formulir dan gunakan data fiktif untuk pengujian.

## Pemeriksaan

- `npm test` menjalankan tes lokal tanpa menghubungi layanan eksternal.
- `npm run typecheck` memeriksa tipe TypeScript.
- `npm run build` membuat versi produksi untuk dijalankan dengan `npm start`.
