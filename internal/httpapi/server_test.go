package httpapi_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/fzrilsh/pkt-mail-relay/internal/httpapi"
	"github.com/fzrilsh/pkt-mail-relay/internal/relay"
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
