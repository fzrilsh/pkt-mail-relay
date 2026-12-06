# Cisco Packet Tracer 8.2.2 Script Module (`pt-bridge`)

Folder ini berisi **PT Script Module** yang menghubungkan topologi Cisco Packet Tracer (`Main-AOL-Rapih.pkt`) ke server Go relay (`wss://pkt-mail.fazrilsh.com/ws/pt`).

Dengan model **PT Script Module (.pts)**, file `.pkt` topologi tetap bersih dan tidak perlu dimodifikasi.

## File di Folder Ini

- `main.js`: Kode **Script Engine (ES5.1)** yang membaca perangkat topologi (`PC-301`, `LT-MHS-L3`, `SRV-MAIL`, dst), memverifikasi akun di `SRV-MAIL`, mengonfigurasi `EmailClient`, serta mengeksekusi `sendMail` (SMTP) dan `getMailIpc` (POP3).
- `bridge.html`: Halaman **Custom Interface (WebView)** yang menampilkan panel kontrol Bridge serta menjaga koneksi `WebSocket` ke `wss://pkt-mail.fazrilsh.com/ws/pt`.

---

## Langkah Pemasangan di Cisco Packet Tracer 8.2.2 (macOS & Windows)

### 1. Buka Topologi & Pastikan Mode Realtime
1. Buka file `/Users/whm/Downloads/Main-AOL-Rapih.pkt` di Cisco Packet Tracer 8.2.2.
2. Pastikan mode di pojok kanan bawah berada pada **Realtime** (bukan **Simulation**), dan tunggu lampu link switch/PC sudah hijau (Fast Forward Time / tombol `Alt+D` beberapa kali jika perlu agar seluruh PC sudah memperoleh IP DHCP).

### 2. Buat Script Module Baru
1. Di menu bar atas Packet Tracer, klik:
   `Extensions -> Scripting -> New PT Script Module...`
2. Pada dialog **Scripting Interface**:
   - **Tab Info**: biarkan kosong atau pilih Blank/Default lalu lanjut ke tab **General**.
   - **Tab General**:
     - **ID**: `id.ac.binus.pktmailrelay`
     - **Name**: `PT Mail Relay Bridge`
     - **Version**: `1.0.0`
     - **Author**: `BINUS LG01`
     - **Description**: `Bridge WebSocket ke Go Mail Relay untuk simulasi EmailClient.`
     - **Startup**: pilih **On Startup** (atau **On Demand** jika hanya ingin dinyalakan manual saat presentasi).
     - **Security Privileges** (centang tepat 7 checkbox berikut):
       - **Application** (membaca versi PT, file `.pkt`, MenuBar, WebViewManager)
       - **Change User Interface** (menambah menu `Extensions -> PT Mail Relay Bridge` & switch mode)
       - **IPC** (event listener `mailSent`, `mailReceived`, `errorReceivingMail`)
       - **Get Network Info** (membaca daftar device, IP port, dan akun `SRV-MAIL`)
       - **Change Network Info** (mengatur `EmailUser` serta eksekusi SMTP/POP3 di PC)
       - **Miscellaneous UI** (mengelola jendela Bridge WebView)
       - **Simulation** *(opsional, centang jika ingin Auto-Play Simulation & tombol switch Realtime/Simulation di Bridge aktif)*

### 3. Import `main.js` ke Tab Script Engine
1. Buka tab **Script Engine**.
2. Jika sudah ada file bawaan bernama `main.js` di daftar kiri, klik file tersebut lalu klik **Remove** agar tidak terjadi duplikasi fungsi `main()` dan `cleanUp()`.
3. Klik **Import...**, lalu pilih file:
   `pt-bridge/main.js`
4. Pastikan file bernama `main.js` masuk ke daftar Script Engine.

### 4. Import `bridge.html` ke Tab Custom Interfaces
1. Buka tab **Custom Interfaces**.
2. Hapus file HTML bawaan contoh (jika ada) yang tidak terpakai.
3. Klik **Import...**, lalu pilih file:
   `pt-bridge/bridge.html`
4. Pastikan nama interface di daftar adalah tepat `bridge.html` (karena `main.js` memuat `this-sm:bridge.html`).

### 5. Simpan `.pts` & Jalankan Module
1. Klik **Save** (atau **Save As...** pada tab Info / toolbar bawah) dan simpan dengan nama:
   `pt-mail-relay.pts`
   *(Lokasi disarankan: folder Extensions PT atau `/Users/whm/Downloads/pt-mail-relay.pts`).*
2. Klik tombol **Start** pada **Scripting Interface**.
   Jendela **PT Mail Relay Bridge** akan langsung muncul.
3. *(Opsional permanen)* Agar mudah dibuka lagi di sesi PT berikutnya tanpa membuat ulang:
   - Buka `Extensions -> Scripting -> Configure PT Script Modules...`
   - Klik **Add...** lalu pilih `pt-mail-relay.pts`
   - Pastikan **Startup** diatur sesuai kebutuhan (`On Startup` atau `On Demand`).

---

## Cara Menghubungkan & Verifikasi Saat Presentasi

1. Di jendela **PT Mail Relay Bridge**:
   - Klik **Cek Topologi PT** terlebih dahulu untuk memastikan `SRV-MAIL` terdeteksi beserta jumlah akun yang terdaftar, dan sample `PC-301` memiliki IP DHCP + `EmailClient`.
   - Pastikan **WebSocket Server URL** berisi:
     `wss://pkt-mail.fazrilsh.com/ws/pt`
   - Masukkan **PT_BRIDGE_TOKEN** (sama persis dengan isi `.env` server VPS Anda).
   - Klik **Hubungkan**.
2. Badge status di pojok kanan atas jendela Bridge akan berubah menjadi hijau **Terhubung**, dan log menampilkan `hello (PT=8.2.2, file=Main-AOL-Rapih.pkt)`.
3. Verifikasi dari terminal:
   ```bash
   curl -sS https://pkt-mail.fazrilsh.com/healthz
   ```
   Pastikan JSON mengembalikan `"pt_connected": true` dan `"file_name": "Main-AOL-Rapih.pkt"`.
4. Jika jendela Bridge tidak sengaja tertutup, buka kembali kapan saja lewat menu:
   `Extensions -> PT Mail Relay Bridge`
5. Buka layar proyektor kelas di browser:
   `https://pkt-mail.fazrilsh.com/monitor`

---

## Melihat Traffic Paket di Cisco (Simulation Mode & Auto-Play)

1. Saat sesi kelas ramai-ramai, biarkan PT di mode **Realtime** agar antrean 35 orang berjalan instan. Perubahan konfigurasi & isi inbox tetap masuk langsung ke **PC -> Desktop -> Email** masing-masing PC di Cisco.
2. Jika ingin menampilkan animasi amplop paket (**DNS -> TCP -> SMTP / POP3**) berjalan di canvas Cisco:
   - Di panel **Simulation** Packet Tracer, klik **Show All/None -> Edit Filters** lalu centang hanya **DNS, TCP, SMTP, POP3**, dan geser slider kecepatan Simulation ke arah cepat.
   - Centang **Auto-Play Simulation** di jendela **PT Mail Relay Bridge** (aktif by default) dan klik tombol **Mode: Realtime** untuk pindah ke **Mode: Simulation**.
   - Setiap ada perintah kirim/terima email dari web saat PT sedang di Simulation Mode dan dalam posisi *Pause*, `main.js` otomatis menekan tombol **Auto Capture / Play** Packet Tracer agar paket langsung berjalan tanpa macet.

---

## Troubleshooting

- **Jendela Bridge tidak muncul setelah Start**:
  - Klik **Debug** di Scripting Interface untuk melihat pesan `dprint(...)`. Pastikan `main.js` bawaan template sebelumnya sudah dihapus agar tidak bentrok, dan file di tab Custom Interfaces bernama tepat `bridge.html`.
- **Error `PC belum mendapatkan IP DHCP (IP: 0.0.0.0)`**:
  - Pastikan topologi berada di mode **Realtime** (bukan Simulation), lalu tekan Fast Forward Time beberapa kali hingga PC terkait mendapat IP DHCP dari subnet masing-masing (mis. `10.10.6.x`).
- **Error `EmailServer (SRV-MAIL) tidak ditemukan`**:
  - Pastikan file `Main-AOL-Rapih.pkt` sudah terbuka penuh sebelum menekan **Hubungkan** atau klik **Cek Topologi PT**.
- **WebSocket langsung `code=1006` / gagal konek**:
  - Periksa `PT_BRIDGE_TOKEN` apakah sama persis dengan token pada container `pkt-mail-relay` di VPS, dan pastikan koneksi internet laptop presenter dapat mengakses `https://pkt-mail.fazrilsh.com/healthz`.
- **WebSocket menolak keluar dari WebView PT**:
  - Cek kembali **Security Privileges** pada Script Module: pastikan privilege WebView & Network sudah dicentang, lalu Stop dan Start ulang module.
