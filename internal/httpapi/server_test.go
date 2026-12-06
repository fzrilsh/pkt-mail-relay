package httpapi_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/fzrilsh/pkt-mail-relay/internal/httpapi"
	"github.com/fzrilsh/pkt-mail-relay/internal/protocol"
	"github.com/fzrilsh/pkt-mail-relay/internal/relay"
	"github.com/gorilla/websocket"
)

func TestHealthzSlotsAndAdminGuards(t *testing.T) {
	hub := relay.NewHub(relay.Config{
		MailDomain:     "binus.ac.id",
		SlotTTL:        10 * time.Minute,
		MinCmdInterval: 20 * time.Millisecond,
		CmdTimeout:     time.Second,
	})
	defer hub.Close()

	srv := httpapi.New(hub, httpapi.Options{
		BridgeToken: "bridge-tok",
		AdminToken:  "admin-tok",
	})
	ts := httptest.NewServer(srv)
	defer ts.Close()

	// /healthz
	resp, err := http.Get(ts.URL + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("healthz status = %d", resp.StatusCode)
	}
	var hz map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&hz); err != nil {
		t.Fatal(err)
	}
	if int(hz["total_slots"].(float64)) != 87 {
		t.Fatalf("expected 87 total_slots, got %v", hz["total_slots"])
	}

	// /api/slots
	sresp, err := http.Get(ts.URL + "/api/slots")
	if err != nil {
		t.Fatal(err)
	}
	defer sresp.Body.Close()
	var slotsBody map[string]any
	_ = json.NewDecoder(sresp.Body).Decode(&slotsBody)
	if int(slotsBody["total"].(float64)) != 87 {
		t.Fatalf("expected 87 slots, got %v", slotsBody["total"])
	}

	// Non-binus domain rejected before bridge check
	claimBody := []byte(`{"device_id":"PC-301","email":"user@gmail.com","password":"12345678"}`)
	cresp, err := http.Post(ts.URL+"/api/slots/claim", "application/json", bytes.NewReader(claimBody))
	if err != nil {
		t.Fatal(err)
	}
	_ = cresp.Body.Close()
	if cresp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for non-binus domain, got %d", cresp.StatusCode)
	}

	// Valid email when bridge offline -> 503
	claimBody2 := []byte(`{"device_id":"PC-301","email":"fazril.hillaby@binus.ac.id","password":"12345678"}`)
	cresp2, err := http.Post(ts.URL+"/api/slots/claim", "application/json", bytes.NewReader(claimBody2))
	if err != nil {
		t.Fatal(err)
	}
	_ = cresp2.Body.Close()
	if cresp2.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when bridge offline, got %d", cresp2.StatusCode)
	}

	// Admin release requires valid token
	areq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/admin/release", bytes.NewReader([]byte(`{"device_id":"*"}`)))
	areq.Header.Set("Content-Type", "application/json")
	areq.Header.Set("X-Admin-Token", "wrong")
	aresp, err := http.DefaultClient.Do(areq)
	if err != nil {
		t.Fatal(err)
	}
	_ = aresp.Body.Close()
	if aresp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for bad admin token, got %d", aresp.StatusCode)
	}

	// Embedded UI routes and static assets serve with no-cache headers
	for _, path := range []string{"/", "/monitor", "/styles.css", "/app.js"} {
		r, err := http.Get(ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		_ = r.Body.Close()
		if r.StatusCode != http.StatusOK {
			t.Fatalf("expected 200 on %s, got %d", path, r.StatusCode)
		}
		cc := r.Header.Get("Cache-Control")
		if !strings.Contains(cc, "no-cache") {
			t.Fatalf("expected no-cache Cache-Control on %s, got %q", path, cc)
		}
	}
}

func TestSinglePCPerBrowserCookieAndSharedEmail(t *testing.T) {
	hub := relay.NewHub(relay.Config{
		MailDomain:     "binus.ac.id",
		SlotTTL:        10 * time.Minute,
		MinCmdInterval: 10 * time.Millisecond,
		CmdTimeout:     3 * time.Second,
	})
	defer hub.Close()

	srv := httpapi.New(hub, httpapi.Options{BridgeToken: "tok"})
	ts := httptest.NewServer(srv)
	defer ts.Close()

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws/pt?token=tok"
	ptWS, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial /ws/pt failed: %v", err)
	}
	defer ptWS.Close()
	_ = ptWS.WriteJSON(protocol.BridgeInbound{Type: "hello", PTVersion: "8.2.2", FileName: "AoL-Final-Tracer.pkt"})

	go func() {
		for {
			var cmd protocol.BridgeCommand
			if err := ptWS.ReadJSON(&cmd); err != nil {
				return
			}
			_ = ptWS.WriteJSON(protocol.BridgeInbound{
				Type:      "result",
				RequestID: cmd.RequestID,
				OK:        true,
				Device:    cmd.Device,
				DeviceIP:  "10.10.6.15",
			})
		}
	}()

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if conn, _, _, _, _ := hub.Status(); conn {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	jarA, _ := cookiejar.New(nil)
	jarB, _ := cookiejar.New(nil)
	clientA := &http.Client{Jar: jarA}
	clientB := &http.Client{Jar: jarB}

	// Browser A claims PC-301
	respA1, err := clientA.Post(ts.URL+"/api/slots/claim", "application/json", strings.NewReader(`{"device_id":"PC-301","email":"fazril.hillaby@binus.ac.id","password":"12345678"}`))
	if err != nil {
		t.Fatal(err)
	}
	var bodyA1 map[string]any
	_ = json.NewDecoder(respA1.Body).Decode(&bodyA1)
	_ = respA1.Body.Close()
	if respA1.StatusCode != http.StatusOK {
		t.Fatalf("Browser A first claim status = %d: %v", respA1.StatusCode, bodyA1)
	}
	tokA := bodyA1["session_token"].(string)

	// Browser A tries to claim PC-302 from another tab (cookie only, no X-Session-Token header) -> 409 Conflict
	respA2, err := clientA.Post(ts.URL+"/api/slots/claim", "application/json", strings.NewReader(`{"device_id":"PC-302","email":"sam.nixon@binus.ac.id","password":"12345678"}`))
	if err != nil {
		t.Fatal(err)
	}
	_ = respA2.Body.Close()
	if respA2.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 when same browser tries to claim 2nd PC, got %d", respA2.StatusCode)
	}

	// Browser A GET /api/session restores via cookie even without X-Session-Token
	sessResp, err := clientA.Get(ts.URL + "/api/session")
	if err != nil {
		t.Fatal(err)
	}
	var sessBody map[string]any
	_ = json.NewDecoder(sessResp.Body).Decode(&sessBody)
	_ = sessResp.Body.Close()
	if sessResp.StatusCode != http.StatusOK || sessBody["session_token"] != tokA {
		t.Fatalf("expected session restore via cookie, status=%d body=%v", sessResp.StatusCode, sessBody)
	}

	// Browser B (another student) CAN claim PC-302 using the SAME email fazril.hillaby@binus.ac.id
	respB1, err := clientB.Post(ts.URL+"/api/slots/claim", "application/json", strings.NewReader(`{"device_id":"PC-302","email":"fazril.hillaby@binus.ac.id","password":"12345678"}`))
	if err != nil {
		t.Fatal(err)
	}
	_ = respB1.Body.Close()
	if respB1.StatusCode != http.StatusOK {
		t.Fatalf("expected Browser B with same email to succeed on PC-302, got %d", respB1.StatusCode)
	}

	// Browser A releases PC-301, then claims PC-303 -> 200 OK
	relReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/slots/release", strings.NewReader(`{}`))
	relReq.Header.Set("X-Session-Token", tokA)
	relResp, err := clientA.Do(relReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = relResp.Body.Close()
	if relResp.StatusCode != http.StatusOK {
		t.Fatalf("release failed with %d", relResp.StatusCode)
	}

	respA3, err := clientA.Post(ts.URL+"/api/slots/claim", "application/json", strings.NewReader(`{"device_id":"PC-303","email":"fazril.hillaby@binus.ac.id","password":"12345678"}`))
	if err != nil {
		t.Fatal(err)
	}
	_ = respA3.Body.Close()
	if respA3.StatusCode != http.StatusOK {
		t.Fatalf("expected Browser A to claim PC-303 after release, got %d", respA3.StatusCode)
	}
}
