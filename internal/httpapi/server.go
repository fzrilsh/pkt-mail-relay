package httpapi

import (
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"strings"
	"time"

	"github.com/fzrilsh/pkt-mail-relay/internal/catalog"
	"github.com/fzrilsh/pkt-mail-relay/internal/protocol"
	"github.com/fzrilsh/pkt-mail-relay/internal/relay"
	"github.com/gorilla/websocket"
)

//go:embed web/*
var webAssets embed.FS

// Options configures HTTP/WebSocket API authentication and limits.
type Options struct {
	BridgeToken string
	AdminToken  string
}

// Server exposes REST endpoints, WebSockets (/ws/pt and /ws/events), and the embedded UI.
type Server struct {
	hub      *relay.Hub
	opts     Options
	mux      *http.ServeMux
	upgrader websocket.Upgrader
	webFS    fs.FS
}

// New constructs the HTTP handler tree for the relay server.
func New(hub *relay.Hub, opts Options) *Server {
	sub, err := fs.Sub(webAssets, "web")
	if err != nil {
		panic(err)
	}
	s := &Server{
		hub:   hub,
		opts:  opts,
		mux:   http.NewServeMux(),
		webFS: sub,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  4096,
			WriteBufferSize: 4096,
			CheckOrigin: func(*http.Request) bool {
				return true
			},
		},
	}
	s.registerRoutes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mux.ServeHTTP(w, r)
}

func (s *Server) registerRoutes() {
	s.mux.HandleFunc("GET /healthz", s.handleHealthz)
	s.mux.HandleFunc("GET /ws/pt", s.handlePTBridgeWS)
	s.mux.HandleFunc("GET /ws/events", s.handleEventsWS)

	s.mux.HandleFunc("GET /api/slots", s.handleListSlots)
	s.mux.HandleFunc("POST /api/slots/claim", s.handleClaimSlot)
	s.mux.HandleFunc("POST /api/slots/release", s.handleReleaseSlot)
	s.mux.HandleFunc("GET /api/session", s.handleGetSession)
	s.mux.HandleFunc("POST /api/mail/send", s.handleSendMail)
	s.mux.HandleFunc("POST /api/mail/receive", s.handleReceiveMail)
	s.mux.HandleFunc("POST /api/admin/release", s.handleAdminRelease)

	s.mux.HandleFunc("GET /monitor", s.serveFile("monitor.html", "text/html; charset=utf-8"))
	fileServer := http.FileServer(http.FS(s.webFS))
	s.mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		fileServer.ServeHTTP(w, r)
	})
}

func (s *Server) serveFile(name, contentType string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		data, err := fs.ReadFile(s.webFS, name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		_, _ = w.Write(data)
	}
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	conn, info, active, total, qDepth := s.hub.Status()
	writeJSON(w, http.StatusOK, map[string]any{
		"status":       "ok",
		"pt_connected": conn,
		"pt_info":      info,
		"active_slots": active,
		"total_slots":  total,
		"queue_depth":  qDepth,
		"mail_domain":  s.hub.MailDomain(),
	})
}

func (s *Server) handlePTBridgeWS(w http.ResponseWriter, r *http.Request) {
	if s.opts.BridgeToken != "" {
		token := strings.TrimSpace(r.URL.Query().Get("token"))
		if token == "" {
			token = extractBearer(r.Header.Get("Authorization"))
		}
		if !secureEqual(token, s.opts.BridgeToken) {
			writeError(w, http.StatusUnauthorized, "token bridge Packet Tracer tidak valid")
			return
		}
	}

	ws, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	s.hub.ServeBridge(ws)
}

func (s *Server) handleEventsWS(w http.ResponseWriter, r *http.Request) {
	ws, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()

	ch, history, unsub := s.hub.SubscribeEvents()
	defer unsub()

	conn, info, active, total, qDepth := s.hub.Status()
	_ = ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
	if err := ws.WriteJSON(map[string]any{
		"type":         "snapshot",
		"pt_connected": conn,
		"pt_info":      info,
		"active_slots": active,
		"total_slots":  total,
		"queue_depth":  qDepth,
		"events":       history,
	}); err != nil {
		return
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		ws.SetReadLimit(1024)
		for {
			if _, _, err := ws.ReadMessage(); err != nil {
				return
			}
		}
	}()

	pingTicker := time.NewTicker(25 * time.Second)
	defer pingTicker.Stop()

	for {
		select {
		case ev := <-ch:
			c, _, a, t, q := s.hub.Status()
			_ = ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := ws.WriteJSON(map[string]any{
				"type":         "event",
				"pt_connected": c,
				"active_slots": a,
				"total_slots":  t,
				"queue_depth":  q,
				"event":        ev,
			}); err != nil {
				return
			}
		case <-pingTicker.C:
			_ = ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := ws.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		case <-done:
			return
		}
	}
}

func (s *Server) handleListSlots(w http.ResponseWriter, r *http.Request) {
	s.ensureClientIDCookie(w, r)
	slots, conn, info := s.hub.ListSlots()
	writeJSON(w, http.StatusOK, map[string]any{
		"pt_connected": conn,
		"pt_info":      info,
		"mail_domain":  s.hub.MailDomain(),
		"total":        len(slots),
		"slots":        slots,
	})
}

type claimRequest struct {
	DeviceID string `json:"device_id"`
	Email    string `json:"email"`
	Password string `json:"password"`
	Name     string `json:"name"`
}

func (s *Server) handleClaimSlot(w http.ResponseWriter, r *http.Request) {
	var req claimRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "format JSON tidak valid")
		return
	}
	req.DeviceID = strings.TrimSpace(req.DeviceID)
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	req.Name = strings.TrimSpace(req.Name)

	if req.DeviceID == "" || req.Email == "" || req.Password == "" {
		writeError(w, http.StatusBadRequest, "device_id, email, dan password wajib diisi")
		return
	}
	domainSuffix := "@" + strings.ToLower(s.hub.MailDomain())
	if !strings.HasSuffix(req.Email, domainSuffix) || strings.HasPrefix(req.Email, "@") {
		writeError(w, http.StatusBadRequest, "gunakan email kampus berakhiran "+domainSuffix)
		return
	}

	clientID := s.ensureClientIDCookie(w, r)
	existingToken := readSessionToken(r)
	view, token, mails, err := s.hub.ClaimSlotForClient(r.Context(), clientID, existingToken, req.DeviceID, req.Name, req.Email, req.Password)
	if err != nil {
		writeRelayError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"session_token": token,
		"username":      relay.DeriveUsername(req.Email),
		"slot":          view,
		"mails":         mails,
	})
}

func (s *Server) handleGetSession(w http.ResponseWriter, r *http.Request) {
	token := readSessionToken(r)
	if token != "" {
		if got, spec, ok := s.hub.GetSession(token); ok {
			writeSessionJSON(w, got, spec)
			return
		}
	}
	if clientID := readClientID(r); clientID != "" {
		if got, spec, ok := s.hub.GetSessionByClient(clientID); ok {
			writeSessionJSON(w, got, spec)
			return
		}
	}
	writeError(w, http.StatusUnauthorized, "sesi tidak valid atau sudah berakhir")
}

func writeSessionJSON(w http.ResponseWriter, sess *relay.Session, spec catalog.DeviceSpec) {
	writeJSON(w, http.StatusOK, map[string]any{
		"session_token": sess.Token,
		"slot": relay.SlotView{
			DeviceSpec: spec,
			Status:     "claimed",
			HolderName: sess.Display,
			Email:      sess.Email,
			DeviceIP:   sess.DeviceIP,
			ClaimedAt:  sess.ClaimedAt,
			ExpiresAt:  sess.ExpiresAt,
		},
		"username": sess.Username,
	})
}

func (s *Server) handleReleaseSlot(w http.ResponseWriter, r *http.Request) {
	token := readSessionToken(r)
	if token == "" {
		writeError(w, http.StatusUnauthorized, "session token tidak ditemukan")
		return
	}
	devID, err := s.hub.ReleaseByToken(token)
	if err != nil {
		writeRelayError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"released":  true,
		"device_id": devID,
	})
}

type sendMailRequest struct {
	To      string `json:"to"`
	Subject string `json:"subject"`
	Body    string `json:"body"`
}

func (s *Server) handleSendMail(w http.ResponseWriter, r *http.Request) {
	token := readSessionToken(r)
	if token == "" {
		writeError(w, http.StatusUnauthorized, "session token tidak ditemukan")
		return
	}
	var req sendMailRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "format JSON tidak valid")
		return
	}
	req.To = strings.TrimSpace(strings.ToLower(req.To))
	req.Subject = strings.TrimSpace(req.Subject)
	if req.To == "" || !strings.Contains(req.To, "@") {
		writeError(w, http.StatusBadRequest, "alamat email tujuan tidak valid")
		return
	}
	if req.Subject == "" {
		writeError(w, http.StatusBadRequest, "subjek email wajib diisi")
		return
	}

	if err := s.hub.SendMail(r.Context(), token, req.To, req.Subject, req.Body); err != nil {
		writeRelayError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"sent": true,
	})
}

func (s *Server) handleReceiveMail(w http.ResponseWriter, r *http.Request) {
	token := readSessionToken(r)
	if token == "" {
		writeError(w, http.StatusUnauthorized, "session token tidak ditemukan")
		return
	}
	mails, ip, err := s.hub.ReceiveMail(r.Context(), token)
	if err != nil {
		writeRelayError(w, err)
		return
	}
	if mails == nil {
		mails = []protocol.MailItem{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"device_ip": ip,
		"mails":     mails,
	})
}

type adminReleaseRequest struct {
	DeviceID string `json:"device_id"`
}

func (s *Server) handleAdminRelease(w http.ResponseWriter, r *http.Request) {
	if s.opts.AdminToken == "" {
		writeError(w, http.StatusForbidden, "ADMIN_TOKEN belum dikonfigurasi di server")
		return
	}
	tok := strings.TrimSpace(r.Header.Get("X-Admin-Token"))
	if !secureEqual(tok, s.opts.AdminToken) {
		writeError(w, http.StatusUnauthorized, "X-Admin-Token tidak valid")
		return
	}
	var req adminReleaseRequest
	if err := decodeJSON(w, r, &req); err != nil || strings.TrimSpace(req.DeviceID) == "" {
		writeError(w, http.StatusBadRequest, "isi device_id (atau * untuk lepas semua slot)")
		return
	}
	count := s.hub.ForceRelease(strings.TrimSpace(req.DeviceID))
	writeJSON(w, http.StatusOK, map[string]any{
		"released_count": count,
	})
}

func readSessionToken(r *http.Request) string {
	if tok := strings.TrimSpace(r.Header.Get("X-Session-Token")); tok != "" {
		return tok
	}
	return extractBearer(r.Header.Get("Authorization"))
}

const clientCookieName = "pkt_client_id"

func readClientID(r *http.Request) string {
	c, err := r.Cookie(clientCookieName)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(c.Value)
}

func (s *Server) ensureClientIDCookie(w http.ResponseWriter, r *http.Request) string {
	if id := readClientID(r); id != "" {
		return id
	}
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return ""
	}
	id := hex.EncodeToString(buf)
	http.SetCookie(w, &http.Cookie{
		Name:     clientCookieName,
		Value:    id,
		Path:     "/",
		MaxAge:   86400 * 7,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"),
	})
	return id
}

func extractBearer(h string) string {
	if len(h) > 7 && strings.EqualFold(h[:7], "Bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

func secureEqual(a, b string) bool {
	if len(a) != len(b) || len(a) == 0 {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	dec := json.NewDecoder(r.Body)
	return dec.Decode(dst)
}

func writeRelayError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, relay.ErrBridgeOffline):
		writeError(w, http.StatusServiceUnavailable, err.Error())
	case errors.Is(err, relay.ErrUnknownDevice):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, relay.ErrSlotOccupied), errors.Is(err, relay.ErrSlotClaimInProg), errors.Is(err, relay.ErrClientAlreadyClaimed):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, relay.ErrInvalidSession):
		writeError(w, http.StatusUnauthorized, err.Error())
	case errors.Is(err, relay.ErrQueueFull):
		writeError(w, http.StatusTooManyRequests, err.Error())
	case errors.Is(err, relay.ErrCommandTimeout):
		writeError(w, http.StatusGatewayTimeout, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}
