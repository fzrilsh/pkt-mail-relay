# pkt-mail-relay

Web relay server berbasis **Go + WebSocket** untuk presentasi interaktif Cisco Packet Tracer **AoL-Final-Tracer.pkt** (Kampus BINUS Anggrek Lantai 3, 4, dan 5). Mahasiswa kelas LG01 dapat membuka web lewat HP/laptop, memilih 1 dari 87 slot PC/Laptop per lantai & ruangan, login menggunakan email `@binus.ac.id` (username otomatis diambil dari depan `@`), lalu mengirim dan menerima email secara live melalui `SRV-MAIL (10.10.11.131)` di dalam Cisco Packet Tracer.

## Fitur Utama

- **87 Slot PC & Laptop Real dari Topologi**: Dikelompokkan berdasarkan Lantai 3, Lantai 4 (termasuk Auditorium L4), dan Lantai 5 (termasuk Ruang SAC) lengkap dengan subnet masing-masing zona.
- **Anti-Tabrakan Slot**: 1 mahasiswa = 1 PC dengan lock di server dan TTL sesi otomatis (`SLOT_TTL_MINUTES`).
- **Auto-Username**: User cukup isi `nama@binus.ac.id` dan password; server otomatis mengambil username sebelum `@` lalu memvalidasi akun langsung ke Cisco `SRV-MAIL`.
- **Serialized FIFO Command Queue**: Mengantrekan semua command (`configure_mail`, `send_mail`, `receive_mail`) satu per satu dengan jeda minimum (`PT_MIN_INTERVAL_MS`, default 350 ms) agar Packet Tracer tetap responsif saat diakses 35 orang bersamaan.
- **Live Monitor Proyektor (`/monitor`)**: Feed real-time WebSocket yang menampilkan siapa login di PC mana dan siapa mengirim email ke siapa untuk ditampilkan di proyektor kelas.
- **Siap Docker + Cloudflare Tunnel**: Binary Go statis di atas Alpine (~15 MB, batas memori `64m`, healthcheck `/healthz`).

## Endpoint HTTP & WebSocket

| Method / Path | Fungsi |
| :--- | :--- |
| `GET /` | Halaman Webmail Mahasiswa & pemilih slot PC (87 PC/Laptop) |
| `GET /monitor` | Dashboard Live Proyektor kelas |
| `GET /healthz` | Status server, koneksi PT Bridge, jumlah slot aktif, dan antrean |
| `GET /ws/pt` | WebSocket Bridge untuk Cisco Packet Tracer Script Module (auth `PT_BRIDGE_TOKEN`) |
| `GET /ws/events` | Stream event real-time untuk UI & `/monitor` |
| `GET /api/slots` | Daftar 87 slot PC dan statusnya |
| `POST /api/slots/claim` | Klaim PC, set konfigurasi EmailClient, & validasi login di PT |
| `POST /api/slots/release` | Lepas slot PC milik sesi saat ini |
| `POST /api/mail/send` | Kirim email SMTP via Packet Tracer |
| `POST /api/mail/receive` | Tarik inbox POP3 via Packet Tracer |
| `POST /api/admin/release` | Force-release 1 PC atau `"*"` semua PC (`X-Admin-Token`) |

## Cara Deploy ke Server Docker + Cloudflare Tunnel

1. Push repo ke GitHub branch `main` agar GitHub Actions membangun dan mendorong image multi-arch ke `ghcr.io/fzrilsh/pkt-mail-relay:latest`.
   - Jika repo bersifat private, pastikan visibility package GHCR atau `docker login ghcr.io` di server VPS lu sudah terautentikasi.
2. Buat file `.env` di server VPS (`/home/deploy/services/pkt-mail-relay/.env`) berdasarkan `.env.example`.
3. Tambahkan block service dari [deploy/docker-compose.snippet.yml](deploy/docker-compose.snippet.yml) ke `infra/docker-compose.yml` di server lu (sudah memakai `networks: [internal]`, `mem_limit: 64m`, dan `healthcheck`).
4. Tambahkan ingress rule dari [deploy/cloudflared-ingress.snippet.yml](deploy/cloudflared-ingress.snippet.yml) ke konfigurasi `cloudflared` (arahkan hostname pilihan lu ke `http://pkt-mail-relay:8080`) dan buat DNS CNAME di Cloudflare Dashboard.
5. Jalankan di server:

```bash
docker compose pull pkt-mail-relay && docker compose up -d pkt-mail-relay cloudflared
```

## Memasang Bridge di Cisco Packet Tracer 8.2.2

Panduan lengkap pemasangan **PT Script Module** (`pt-bridge/main.js` + `pt-bridge/bridge.html`) agar Cisco Packet Tracer terhubung ke `wss://pkt-mail.fazrilsh.com/ws/pt` tersedia di [pt-bridge/README.md](pt-bridge/README.md).

## Menjalankan & Tes Lokal

```bash
go mod tidy
go test -v -race ./...
node --test pt-bridge/main_test.mjs
cp .env.example .env
docker compose up --build
```
