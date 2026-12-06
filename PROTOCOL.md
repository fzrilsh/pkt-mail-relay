# Protokol WebSocket PT Bridge (`/ws/pt`)

Dokumentasi format JSON antara **Cisco Packet Tracer Script Module** dan Go relay server melalui koneksi `wss://<domain>/ws/pt?token=<PT_BRIDGE_TOKEN>` (atau header `Authorization: Bearer <PT_BRIDGE_TOKEN>`).

## 1. Frame dari Packet Tracer -> Server

### A. `hello` (wajib dikirim sekali setelah WebSocket open)

```json
{
  "type": "hello",
  "pt_version": "8.2.2",
  "file_name": "AoL-Final-Tracer.pkt"
}
```

### B. `result` (balasan untuk setiap `command` berdasarkan `request_id`)

```json
{
  "type": "result",
  "request_id": "a1b2c3d4e5f60708",
  "ok": true,
  "device": "PC-301",
  "device_ip": "10.10.6.11",
  "mails": [
    {
      "index": 0,
      "from": "staff.sac@binus.ac.id",
      "to": "dosen301@binus.ac.id",
      "subject": "Tes dari SAC",
      "body": "Halo dari Lantai 5!",
      "date": "Sun Dec 6 2026",
      "time": "22:30:00"
    }
  ]
}
```

Jika gagal:

```json
{
  "type": "result",
  "request_id": "a1b2c3d4e5f60708",
  "ok": false,
  "device": "PC-301",
  "error": "EmailClient login failed"
}
```

## 2. Frame dari Server -> Packet Tracer (FIFO Serialized Queue)

### A. `configure_mail` (dipanggil saat user memilih slot PC & login)

```json
{
  "type": "command",
  "request_id": "a1b2c3d4e5f60708",
  "action": "configure_mail",
  "device": "PC-301",
  "name": "fazril.hillaby",
  "email": "fazril.hillaby@binus.ac.id",
  "username": "fazril.hillaby",
  "password": "********",
  "mail_server": "mail.binus.ac.id"
}
```

### B. `send_mail` (kirim SMTP lewat PC terkait)

```json
{
  "type": "command",
  "request_id": "1122334455667788",
  "action": "send_mail",
  "device": "PC-301",
  "name": "fazril.hillaby",
  "email": "fazril.hillaby@binus.ac.id",
  "username": "fazril.hillaby",
  "password": "********",
  "mail_server": "mail.binus.ac.id",
  "to": "rooney.liu@binus.ac.id",
  "subject": "Halo Rooney",
  "body": "Kirim dari PC-301 lewat Cisco!"
}
```

### C. `receive_mail` (tarik inbox POP3 untuk PC terkait)

```json
{
  "type": "command",
  "request_id": "9988776655443322",
  "action": "receive_mail",
  "device": "PC-301",
  "email": "fazril.hillaby@binus.ac.id",
  "username": "fazril.hillaby",
  "password": "********",
  "mail_server": "mail.binus.ac.id"
}
```
