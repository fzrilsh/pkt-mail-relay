package relay_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/fzrilsh/pkt-mail-relay/internal/catalog"
	"github.com/fzrilsh/pkt-mail-relay/internal/httpapi"
	"github.com/fzrilsh/pkt-mail-relay/internal/protocol"
	"github.com/fzrilsh/pkt-mail-relay/internal/relay"
	"github.com/gorilla/websocket"
)

func TestCatalogHas87UniqueDevices(t *testing.T) {
	devs := catalog.Devices()
	if len(devs) != 87 {
		t.Fatalf("expected 87 devices from AoL-Final-Tracer.pkt, got %d", len(devs))
	}
	seen := make(map[string]bool, len(devs))
	for _, d := range devs {
		if seen[d.ID] {
			t.Fatalf("duplicate device ID: %s", d.ID)
		}
		seen[d.ID] = true
		if d.Floor == "" || d.Room == "" || d.Subnet == "" {
			t.Fatalf("device %s missing metadata: %+v", d.ID, d)
		}
	}
}

func TestDeriveUsername(t *testing.T) {
	cases := map[string]string{
		"fazril.hillaby@binus.ac.id": "fazril.hillaby",
		"  AHMAD.HAMRA@BINUS.AC.ID ": "ahmad.hamra",
		"invalid-email":              "",
		"@binus.ac.id":               "",
	}
	for in, want := range cases {
		if got := relay.DeriveUsername(in); got != want {
			t.Errorf("DeriveUsername(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestEndToEndBridgeQueueAndMailFlow(t *testing.T) {
	hub := relay.NewHub(relay.Config{
		MailDomain:     "binus.ac.id",
		SlotTTL:        10 * time.Minute,
		MinCmdInterval: 40 * time.Millisecond,
		CmdTimeout:     3 * time.Second,
	})
	defer hub.Close()

	srv := httpapi.New(hub, httpapi.Options{
		BridgeToken: "secret-bridge",
		AdminToken:  "secret-admin",
	})
	ts := httptest.NewServer(srv)
	defer ts.Close()

	// Connect mock Cisco Packet Tracer bridge
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws/pt?token=secret-bridge"
	ptWS, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial /ws/pt failed: %v", err)
	}
	defer ptWS.Close()

	if err := ptWS.WriteJSON(protocol.BridgeInbound{
		Type:      "hello",
		PTVersion: "8.2.2",
		FileName:  "AoL-Final-Tracer.pkt",
	}); err != nil {
		t.Fatalf("hello failed: %v", err)
	}

	var mu sync.Mutex
	var cmdOrder []string
	var dispatchTimes []time.Time
	inbox := []protocol.MailItem{}

	go func() {
		for {
			var cmd protocol.BridgeCommand
			if err := ptWS.ReadJSON(&cmd); err != nil {
				return
			}
			mu.Lock()
			cmdOrder = append(cmdOrder, cmd.Action+":"+cmd.Device+":"+cmd.Username)
			dispatchTimes = append(dispatchTimes, time.Now())
			mu.Unlock()

			resp := protocol.BridgeInbound{
				Type:      "result",
				RequestID: cmd.RequestID,
				Device:    cmd.Device,
				DeviceIP:  "10.10.6.11",
			}
			switch cmd.Action {
			case "configure_mail":
				if cmd.Password == "wrong" {
					resp.OK = false
					resp.Error = "invalid password on SRV-MAIL"
				} else {
					resp.OK = true
					resp.Mails = inbox
				}
			case "send_mail":
				resp.OK = true
				mu.Lock()
				inbox = append(inbox, protocol.MailItem{
					Index:   len(inbox),
					From:    cmd.Email,
					To:      cmd.To,
					Subject: cmd.Subject,
					Body:    cmd.Body,
					Date:    "Sun Dec 6 2026",
					Time:    "22:25:00",
				})
				mu.Unlock()
			case "receive_mail":
				resp.OK = true
				mu.Lock()
				resp.Mails = append([]protocol.MailItem(nil), inbox...)
				mu.Unlock()
			}
			if err := ptWS.WriteJSON(resp); err != nil {
				return
			}
		}
	}()

	// Wait briefly until bridge hello is processed
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		conn, _, _, _, _ := hub.Status()
		if conn {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}

	ctx := context.Background()

	// Wrong password should NOT lock the slot
	if _, _, _, err := hub.ClaimSlot(ctx, "PC-301", "Fazril", "fazril.hillaby@binus.ac.id", "wrong"); err == nil {
		t.Fatal("expected ClaimSlot with wrong password to fail")
	}

	// Valid claim succeeds and auto-derives username
	view, token, mails, err := hub.ClaimSlot(ctx, "PC-301", "", "fazril.hillaby@binus.ac.id", "12345678")
	if err != nil {
		t.Fatalf("ClaimSlot failed: %v", err)
	}
	if view.Status != "claimed" || view.DeviceIP != "10.10.6.11" || len(mails) != 0 {
		t.Fatalf("unexpected ClaimSlot output: view=%+v mails=%d", view, len(mails))
	}

	// Second user cannot claim same PC while occupied
	if _, _, _, err := hub.ClaimSlot(ctx, "PC-301", "Rooney", "rooney.liu@binus.ac.id", "12345678"); err == nil {
		t.Fatal("expected second claim on occupied PC-301 to fail")
	}

	// Send and receive emails through FIFO queue
	if err := hub.SendMail(ctx, token, "rooney.liu@binus.ac.id", "Halo Rooney", "Tes lewat Cisco"); err != nil {
		t.Fatalf("SendMail failed: %v", err)
	}
	gotMails, _, err := hub.ReceiveMail(ctx, token)
	if err != nil {
		t.Fatalf("ReceiveMail failed: %v", err)
	}
	if len(gotMails) != 1 || gotMails[0].Subject != "Halo Rooney" {
		t.Fatalf("unexpected received mails: %+v", gotMails)
	}

	// Verify pacing >= MinCmdInterval (40ms) between serialized commands
	mu.Lock()
	if len(cmdOrder) != 4 {
		mu.Unlock()
		t.Fatalf("expected 4 commands dispatched, got %v", cmdOrder)
	}
	for i := 1; i < len(dispatchTimes); i++ {
		if dt := dispatchTimes[i].Sub(dispatchTimes[i-1]); dt < 30*time.Millisecond {
			mu.Unlock()
			t.Fatalf("command %d dispatched too fast (%v < 30ms)", i, dt)
		}
	}
	mu.Unlock()

	// Release slot via ReleaseByToken
	if dev, err := hub.ReleaseByToken(token); err != nil || dev != "PC-301" {
		t.Fatalf("ReleaseByToken failed: dev=%s err=%v", dev, err)
	}

	// Unauthorized bridge attempt check
	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/ws/pt?token=bad", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET /ws/pt failed: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on bad bridge token, got %d", resp.StatusCode)
	}
}
