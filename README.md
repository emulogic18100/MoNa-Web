# MoNa Financial v0.0.9

## Pembaruan
1. Jurnal mutasi menampilkan saldo sebelum dan sesudah transaksi, dihitung secara kronologis dari saldo awal media tabungan dan seluruh mutasi.
2. Perubahan filter bulan, minggu, rentang tanggal, dan mode periode langsung memperbarui ringkasan serta jurnal.
3. Filter Pemasukan mencakup mutasi Transfer Masuk; filter Pengeluaran mencakup mutasi Transfer Keluar. Filter Pemindahan Dana tetap menampilkan kedua sisi transfer.
4. Ekspor Excel diperbarui dengan judul laporan, header berwarna, baris selang-seling, format nominal Rupiah, kolom saldo sebelum/sesudah, dan AutoFilter Excel pada tabel.

## Struktur
- `index.html` — halaman profil produk.
- `mona_application.html` — aplikasi utama.
- `asset/script/application/` — logika aplikasi, sanitasi, dan animasi.
- `asset/style/application/` — stylesheet aplikasi.
- `asset/script/company_profile/` dan `asset/style/company_profile/` — halaman profil.
- `asset/image/mona-icon.svg` — ikon vektor MoNa.

## Dependensi eksternal
Aplikasi menggunakan Firebase compat SDK 9.23.0 dan `xlsx-js-style` 1.2.0 melalui CDN sebagaimana pada versi sumber. Koneksi internet diperlukan untuk memuat dependensi tersebut.

## Catatan kompatibilitas data
Tidak ada perubahan skema penyimpanan maupun migrasi data. Saldo sebelum/sesudah dihitung dari data mutasi yang ada, sehingga riwayat lama juga memperoleh tampilan saldo berdasarkan urutan tanggal dan ID. Perhitungan ini mengikuti aturan saldo yang sudah digunakan aplikasi.

## Pemeriksaan
- JavaScript syntax check (`node --check`) pada seluruh berkas JavaScript.
- Pemeriksaan referensi aset lokal dan struktur HTML.
- Pemeriksaan statis terhadap sink HTML dinamis dan penggunaan `eval`/`document.write`.
