package relay

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/fzrilsh/pkt-mail-relay/internal/catalog"
	"github.com/fzrilsh/pkt-mail-relay/internal/protocol"
	"github.com/gorilla/websocket"
)

var (
	ErrBridgeOffline        = errors.New("cisco packet tracer bridge belum terhubung")
	ErrUnknownDevice        = errors.New("perangkat PC/Laptop tidak ditemukan di topologi")
	ErrSlotOccupied         = errors.New("slot PC sedang dipakai mahasiswa lain")
	ErrSlotClaimInProg      = errors.New("slot PC sedang dalam proses login")
	ErrClientAlreadyClaimed = errors.New("anda sudah terhubung ke PC lain, lepas slot aktif terlebih dahulu")
	ErrInvalidSession       = errors.New("sesi tidak valid atau slot sudah dilepas")
	ErrQueueFull            = errors.New("antrean Packet Tracer penuh, coba sesaat lagi")
	ErrCommandTimeout       = errors.New("timeout menunggu respons dari Packet Tracer")
)

const (
	maxQueueDepth  = 128
	maxRecentEvts  = 50
	wsWriteWait    = 10 * time.Second
	wsPongWait     = 50 * time.Second
	wsPingInterval = 20 * time.Second
)

// Config tunes pacing, timeouts, and slot expiration for the relay hub.
type Config struct {
	MailDomain     string
	SlotTTL        time.Duration
	MinCmdInterval time.Duration
	CmdTimeout     time.Duration
}

// SlotView is the public JSON view of a PC/Laptop slot (never leaks session token or password).
type SlotView struct {
	catalog.DeviceSpec
	Status     string    `json:"status"` // available | claimed
	HolderName string    `json:"holder_name,omitempty"`
	Email      string    `json:"email,omitempty"`
	DeviceIP   string    `json:"device_ip,omitempty"`
	ClaimedAt  time.Time `json:"claimed_at,omitempty"`
	ExpiresAt  time.Time `json:"expires_at,omitempty"`
}

// Session holds an active authenticated PC slot binding.
type Session struct {
	Token      string
	ClientID   string
	DeviceID   string
	Display    string
	Email      string
	Username   string
	Password   string
	DeviceIP   string
	ClaimedAt  time.Time
	ExpiresAt  time.Time
	LastActive time.Time
}

type slotState struct {
	spec     catalog.DeviceSpec
	claiming bool
	session  *Session
}

type queuedCommand struct {
	cmd    protocol.BridgeCommand
	ctx    context.Context
	respCh chan cmdOutcome
}

type cmdOutcome struct {
	res protocol.BridgeInbound
	err error
}

// Hub coordinates the Packet Tracer WebSocket bridge, serialized FIFO queue, PC slot locks, and live event viewers.
type Hub struct {
	cfg        Config
	devices         []catalog.DeviceSpec
	slotsMu         sync.RWMutex
	slots           map[string]*slotState
	sessions        map[string]*Session
	clientSessions  map[string]*Session
	claimingClients map[string]bool
	bridgeMu        sync.Mutex
	bridge     *bridgeConn
	bridgeInfo protocol.BridgeInfo
	cmdQueue   chan queuedCommand
	queueDepth atomic.Int64

	pendingMu sync.Mutex
	pending   map[string]chan protocol.BridgeInbound

	eventsMu  sync.RWMutex
	recent    []protocol.LiveEvent
	viewers   map[chan protocol.LiveEvent]struct{}
	eventSeq  atomic.Uint64
	stopOnce  sync.Once
	stopCh    chan struct{}
}

type bridgeConn struct {
	ws      *websocket.Conn
	writeMu sync.Mutex
}

// NewHub initializes a Hub loaded with all 87 topology devices and starts background queue & TTL workers.
func NewHub(cfg Config) *Hub {
	if cfg.MailDomain == "" {
		cfg.MailDomain = "binus.ac.id"
	}
	if cfg.SlotTTL <= 0 {
		cfg.SlotTTL = 30 * time.Minute
	}
	if cfg.MinCmdInterval <= 0 {
		cfg.MinCmdInterval = 350 * time.Millisecond
	}
	if cfg.CmdTimeout <= 0 {
		cfg.CmdTimeout = 15 * time.Second
	}

	devs := catalog.Devices()
	slots := make(map[string]*slotState, len(devs))
	for _, d := range devs {
		slots[d.ID] = &slotState{spec: d}
	}

	h := &Hub{
		cfg:             cfg,
		devices:         devs,
		slots:           slots,
		sessions:        make(map[string]*Session),
		clientSessions:  make(map[string]*Session),
		claimingClients: make(map[string]bool),
		cmdQueue:        make(chan queuedCommand, maxQueueDepth),
		pending:  make(map[string]chan protocol.BridgeInbound),
		recent:   make([]protocol.LiveEvent, 0, maxRecentEvts),
		viewers:  make(map[chan protocol.LiveEvent]struct{}),
		stopCh:   make(chan struct{}),
	}

	go h.runDispatcher()
	go h.runSlotSweeper()
	return h
}

// Close shuts down background workers cleanly.
func (h *Hub) Close() {
	h.stopOnce.Do(func() {
		close(h.stopCh)
		h.bridgeMu.Lock()
		if h.bridge != nil {
			_ = h.bridge.ws.Close()
			h.bridge = nil
		}
		h.bridgeMu.Unlock()
	})
}

// ConfigSnapshot returns the configured mail domain.
func (h *Hub) MailDomain() string {
	return h.cfg.MailDomain
}

// Status returns bridge connectivity, slot counts, and command queue depth.
func (h *Hub) Status() (connected bool, info protocol.BridgeInfo, activeSlots int, totalSlots int, qDepth int64) {
	h.bridgeMu.Lock()
	connected = h.bridge != nil
	info = h.bridgeInfo
	h.bridgeMu.Unlock()

	h.slotsMu.RLock()
	totalSlots = len(h.slots)
	activeSlots = len(h.sessions)
	h.slotsMu.RUnlock()

	qDepth = h.queueDepth.Load()
	return
}

// ListSlots returns all 87 slots in topology order along with bridge connectivity.
func (h *Hub) ListSlots() ([]SlotView, bool, protocol.BridgeInfo) {
	h.bridgeMu.Lock()
	connected := h.bridge != nil
	info := h.bridgeInfo
	h.bridgeMu.Unlock()

	h.slotsMu.RLock()
	defer h.slotsMu.RUnlock()
	out := make([]SlotView, 0, len(h.devices))
	for _, d := range h.devices {
		st := h.slots[d.ID]
		v := SlotView{
			DeviceSpec: st.spec,
			Status:     "available",
		}
		if st.session != nil {
			v.Status = "claimed"
			v.HolderName = st.session.Display
			v.Email = st.session.Email
			v.DeviceIP = st.session.DeviceIP
			v.ClaimedAt = st.session.ClaimedAt
			v.ExpiresAt = st.session.ExpiresAt
		}
		out = append(out, v)
	}
	return out, connected, info
}

// ServeBridge attaches the active Packet Tracer Script Module WebSocket connection and blocks until closed.
func (h *Hub) ServeBridge(ws *websocket.Conn) {
	bc := &bridgeConn{ws: ws}
	ws.SetReadLimit(2 << 20)
	_ = ws.SetReadDeadline(time.Now().Add(wsPongWait))
	ws.SetPongHandler(func(string) error {
		return ws.SetReadDeadline(time.Now().Add(wsPongWait))
	})

	h.bridgeMu.Lock()
	old := h.bridge
	h.bridge = bc
	h.bridgeInfo = protocol.BridgeInfo{ConnectedAt: time.Now()}
	h.bridgeMu.Unlock()

	if old != nil {
		_ = old.ws.Close()
	}

	h.publishEvent(protocol.LiveEvent{
		Kind:    "pt_status",
		Message: "Cisco Packet Tracer Bridge terhubung",
	})

	pingStop := make(chan struct{})
	go func() {
		ticker := time.NewTicker(wsPingInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				bc.writeMu.Lock()
				_ = ws.SetWriteDeadline(time.Now().Add(wsWriteWait))
				err := ws.WriteMessage(websocket.PingMessage, nil)
				bc.writeMu.Unlock()
				if err != nil {
					return
				}
			case <-pingStop:
				return
			case <-h.stopCh:
				return
			}
		}
	}()

	defer func() {
		close(pingStop)
		_ = ws.Close()

		h.bridgeMu.Lock()
		isCurrent := h.bridge == bc
		if isCurrent {
			h.bridge = nil
			h.bridgeInfo = protocol.BridgeInfo{}
		}
		h.bridgeMu.Unlock()

		if isCurrent {
			h.failAllPending("Cisco Packet Tracer Bridge terputus")
			h.publishEvent(protocol.LiveEvent{
				Kind:    "pt_status",
				Message: "Cisco Packet Tracer Bridge terputus",
			})
		}
	}()

	for {
		var msg protocol.BridgeInbound
		if err := ws.ReadJSON(&msg); err != nil {
			return
		}
		switch msg.Type {
		case "hello":
			h.bridgeMu.Lock()
			if h.bridge == bc {
				h.bridgeInfo.PTVersion = msg.PTVersion
				h.bridgeInfo.FileName = msg.FileName
			}
			h.bridgeMu.Unlock()
			label := "Cisco Packet Tracer Bridge siap"
			if msg.FileName != "" {
				label = fmt.Sprintf("Bridge aktif pada file %s", msg.FileName)
			}
			h.publishEvent(protocol.LiveEvent{Kind: "pt_status", Message: label})
		case "result":
			if msg.RequestID != "" {
				h.pendingMu.Lock()
				ch, ok := h.pending[msg.RequestID]
				if ok {
					delete(h.pending, msg.RequestID)
				}
				h.pendingMu.Unlock()
				if ok {
					ch <- msg
				}
			}
		case "event":
			if msg.Message != "" {
				h.publishEvent(protocol.LiveEvent{
					Kind:    "pt_status",
					Device:  msg.Device,
					Message: msg.Message,
				})
			}
		case "pong":
			// Handled cleanly as application-level heartbeat in addition to WS control pong.
		}
	}
}

func (h *Hub) runDispatcher() {
	var lastDispatch time.Time
	for {
		select {
		case <-h.stopCh:
			return
		case item := <-h.cmdQueue:
			h.queueDepth.Add(-1)
			if item.ctx.Err() != nil {
				item.respCh <- cmdOutcome{err: item.ctx.Err()}
				continue
			}

			if wait := h.cfg.MinCmdInterval - time.Since(lastDispatch); wait > 0 {
				timer := time.NewTimer(wait)
				select {
				case <-timer.C:
				case <-item.ctx.Done():
					timer.Stop()
					item.respCh <- cmdOutcome{err: item.ctx.Err()}
					continue
				case <-h.stopCh:
					timer.Stop()
					return
				}
			}

			res, err := h.dispatchOne(item.ctx, item.cmd)
			lastDispatch = time.Now()
			item.respCh <- cmdOutcome{res: res, err: err}
		}
	}
}

func (h *Hub) dispatchOne(ctx context.Context, cmd protocol.BridgeCommand) (protocol.BridgeInbound, error) {
	h.bridgeMu.Lock()
	bc := h.bridge
	h.bridgeMu.Unlock()
	if bc == nil {
		return protocol.BridgeInbound{}, ErrBridgeOffline
	}

	reqID := randomHex(8)
	cmd.Type = "command"
	cmd.RequestID = reqID

	ch := make(chan protocol.BridgeInbound, 1)
	h.pendingMu.Lock()
	h.pending[reqID] = ch
	h.pendingMu.Unlock()

	cleanup := func() {
		h.pendingMu.Lock()
		delete(h.pending, reqID)
		h.pendingMu.Unlock()
	}

	bc.writeMu.Lock()
	_ = bc.ws.SetWriteDeadline(time.Now().Add(wsWriteWait))
	err := bc.ws.WriteJSON(cmd)
	bc.writeMu.Unlock()
	if err != nil {
		cleanup()
		return protocol.BridgeInbound{}, fmt.Errorf("%w: %v", ErrBridgeOffline, err)
	}

	timeout := h.cfg.CmdTimeout
	timer := time.NewTimer(timeout)
	defer timer.Stop()

	select {
	case res := <-ch:
		return res, nil
	case <-timer.C:
		cleanup()
		return protocol.BridgeInbound{}, ErrCommandTimeout
	case <-ctx.Done():
		cleanup()
		return protocol.BridgeInbound{}, ctx.Err()
	case <-h.stopCh:
		cleanup()
		return protocol.BridgeInbound{}, ErrBridgeOffline
	}
}

func (h *Hub) failAllPending(reason string) {
	h.pendingMu.Lock()
	defer h.pendingMu.Unlock()
	for id, ch := range h.pending {
		delete(h.pending, id)
		ch <- protocol.BridgeInbound{
			RequestID: id,
			OK:        false,
			Error:     reason,
		}
	}
}

// Enqueue submits a command to the serialized Packet Tracer FIFO queue and awaits completion.
func (h *Hub) Enqueue(ctx context.Context, cmd protocol.BridgeCommand) (protocol.BridgeInbound, error) {
	h.bridgeMu.Lock()
	connected := h.bridge != nil
	h.bridgeMu.Unlock()
	if !connected {
		return protocol.BridgeInbound{}, ErrBridgeOffline
	}

	q := queuedCommand{
		cmd:    cmd,
		ctx:    ctx,
		respCh: make(chan cmdOutcome, 1),
	}

	select {
	case h.cmdQueue <- q:
		h.queueDepth.Add(1)
	default:
		return protocol.BridgeInbound{}, ErrQueueFull
	}

	select {
	case out := <-q.respCh:
		return out.res, out.err
	case <-ctx.Done():
		return protocol.BridgeInbound{}, ctx.Err()
	case <-h.stopCh:
		return protocol.BridgeInbound{}, ErrBridgeOffline
	}
}

// DeriveUsername extracts the username part before '@' from an email address.
func DeriveUsername(email string) string {
	email = strings.TrimSpace(strings.ToLower(email))
	if at := strings.IndexByte(email, '@'); at > 0 {
		return email[:at]
	}
	return ""
}

// ClaimSlot reserves a PC/Laptop, configures EmailClient in Packet Tracer, and validates credentials live via SRV-MAIL.
func (h *Hub) ClaimSlot(ctx context.Context, deviceID, displayName, email, password string) (SlotView, string, []protocol.MailItem, error) {
	return h.ClaimSlotForClient(ctx, "", "", deviceID, displayName, email, password)
}

// ClaimSlotForClient enforces 1 active PC per browser/client while still allowing multiple people to log into the same email on separate PCs.
func (h *Hub) ClaimSlotForClient(ctx context.Context, clientID, existingToken, deviceID, displayName, email, password string) (SlotView, string, []protocol.MailItem, error) {
	deviceID = strings.TrimSpace(deviceID)
	clientID = strings.TrimSpace(clientID)
	existingToken = strings.TrimSpace(existingToken)
	email = strings.TrimSpace(strings.ToLower(email))
	username := DeriveUsername(email)
	if username == "" {
		return SlotView{}, "", nil, errors.New("format email tidak valid")
	}
	if displayName == "" {
		displayName = username
	}

	now := time.Now()
	var expiredEvents []protocol.LiveEvent

	h.slotsMu.Lock()
	if existingToken != "" {
		if curSess, ok := h.sessions[existingToken]; ok {
			if now.After(curSess.ExpiresAt) {
				if ev := h.releaseLocked(curSess.DeviceID, "waktu sesi habis"); ev != nil {
					expiredEvents = append(expiredEvents, *ev)
				}
			} else {
				curDev := curSess.DeviceID
				h.slotsMu.Unlock()
				for _, ev := range expiredEvents {
					h.publishEvent(ev)
				}
				return SlotView{}, "", nil, fmt.Errorf("%w (%s)", ErrClientAlreadyClaimed, curDev)
			}
		}
	}
	if clientID != "" {
		if curSess, ok := h.clientSessions[clientID]; ok {
			if now.After(curSess.ExpiresAt) {
				if ev := h.releaseLocked(curSess.DeviceID, "waktu sesi habis"); ev != nil {
					expiredEvents = append(expiredEvents, *ev)
				}
			} else {
				curDev := curSess.DeviceID
				h.slotsMu.Unlock()
				for _, ev := range expiredEvents {
					h.publishEvent(ev)
				}
				return SlotView{}, "", nil, fmt.Errorf("%w (%s)", ErrClientAlreadyClaimed, curDev)
			}
		}
		if h.claimingClients[clientID] {
			h.slotsMu.Unlock()
			for _, ev := range expiredEvents {
				h.publishEvent(ev)
			}
			return SlotView{}, "", nil, ErrSlotClaimInProg
		}
	}

	st, ok := h.slots[deviceID]
	if !ok {
		h.slotsMu.Unlock()
		for _, ev := range expiredEvents {
			h.publishEvent(ev)
		}
		return SlotView{}, "", nil, ErrUnknownDevice
	}
	if st.session != nil {
		holder := st.session.Display
		h.slotsMu.Unlock()
		for _, ev := range expiredEvents {
			h.publishEvent(ev)
		}
		return SlotView{}, "", nil, fmt.Errorf("%w (%s)", ErrSlotOccupied, holder)
	}
	if st.claiming {
		h.slotsMu.Unlock()
		for _, ev := range expiredEvents {
			h.publishEvent(ev)
		}
		return SlotView{}, "", nil, ErrSlotClaimInProg
	}
	st.claiming = true
	if clientID != "" {
		h.claimingClients[clientID] = true
	}
	spec := st.spec
	h.slotsMu.Unlock()

	for _, ev := range expiredEvents {
		h.publishEvent(ev)
	}

	rollback := func() {
		h.slotsMu.Lock()
		st.claiming = false
		if clientID != "" {
			delete(h.claimingClients, clientID)
		}
		h.slotsMu.Unlock()
	}

	res, err := h.Enqueue(ctx, protocol.BridgeCommand{
		Action:     "configure_mail",
		Device:     deviceID,
		Name:       displayName,
		Email:      email,
		Username:   username,
		Password:   password,
		MailServer: "mail." + h.cfg.MailDomain,
	})
	if err != nil {
		rollback()
		return SlotView{}, "", nil, err
	}
	if !res.OK {
		rollback()
		msg := res.Error
		if msg == "" {
			msg = "konfigurasi atau login email ditolak oleh Cisco SRV-MAIL"
		}
		return SlotView{}, "", nil, errors.New(msg)
	}

	claimedAt := time.Now()
	sess := &Session{
		Token:      randomHex(24),
		ClientID:   clientID,
		DeviceID:   deviceID,
		Display:    displayName,
		Email:      email,
		Username:   username,
		Password:   password,
		DeviceIP:   res.DeviceIP,
		ClaimedAt:  claimedAt,
		ExpiresAt:  claimedAt.Add(h.cfg.SlotTTL),
		LastActive: claimedAt,
	}

	h.slotsMu.Lock()
	st.claiming = false
	if clientID != "" {
		delete(h.claimingClients, clientID)
	}
	st.session = sess
	h.sessions[sess.Token] = sess
	if clientID != "" {
		h.clientSessions[clientID] = sess
	}
	h.slotsMu.Unlock()

	h.publishEvent(protocol.LiveEvent{
		Kind:      "slot_claimed",
		Device:    deviceID,
		Floor:     spec.Floor,
		Room:      spec.Room,
		FromEmail: email,
		Message:   fmt.Sprintf("%s login di %s (%s - %s)", email, deviceID, spec.Floor, spec.Room),
	})

	view := SlotView{
		DeviceSpec: spec,
		Status:     "claimed",
		HolderName: sess.Display,
		Email:      sess.Email,
		DeviceIP:   sess.DeviceIP,
		ClaimedAt:  sess.ClaimedAt,
		ExpiresAt:  sess.ExpiresAt,
	}
	mails := res.Mails
	if mails == nil {
		mails = []protocol.MailItem{}
	}
	return view, sess.Token, mails, nil
}

// GetSession returns the active session snapshot for a bearer/header token and refreshes TTL.
func (h *Hub) GetSession(token string) (*Session, catalog.DeviceSpec, bool) {
	h.slotsMu.Lock()
	defer h.slotsMu.Unlock()
	sess, ok := h.sessions[token]
	if !ok {
		return nil, catalog.DeviceSpec{}, false
	}
	if time.Now().After(sess.ExpiresAt) {
		h.releaseLocked(sess.DeviceID, "waktu sesi habis")
		return nil, catalog.DeviceSpec{}, false
	}
	sess.LastActive = time.Now()
	sess.ExpiresAt = sess.LastActive.Add(h.cfg.SlotTTL)
	cp := *sess
	return &cp, h.slots[sess.DeviceID].spec, true
}

// GetSessionByClient returns the active session bound to a browser client ID and refreshes TTL.
func (h *Hub) GetSessionByClient(clientID string) (*Session, catalog.DeviceSpec, bool) {
	clientID = strings.TrimSpace(clientID)
	if clientID == "" {
		return nil, catalog.DeviceSpec{}, false
	}
	h.slotsMu.Lock()
	defer h.slotsMu.Unlock()
	sess, ok := h.clientSessions[clientID]
	if !ok {
		return nil, catalog.DeviceSpec{}, false
	}
	if time.Now().After(sess.ExpiresAt) {
		h.releaseLocked(sess.DeviceID, "waktu sesi habis")
		return nil, catalog.DeviceSpec{}, false
	}
	sess.LastActive = time.Now()
	sess.ExpiresAt = sess.LastActive.Add(h.cfg.SlotTTL)
	cp := *sess
	return &cp, h.slots[sess.DeviceID].spec, true
}

// ReleaseByToken releases the slot owned by the session token.
func (h *Hub) ReleaseByToken(token string) (string, error) {
	h.slotsMu.Lock()
	sess, ok := h.sessions[token]
	if !ok {
		h.slotsMu.Unlock()
		return "", ErrInvalidSession
	}
	devID := sess.DeviceID
	ev := h.releaseLocked(devID, "logout oleh user")
	h.slotsMu.Unlock()
	if ev != nil {
		h.publishEvent(*ev)
	}
	return devID, nil
}

// ForceRelease releases a specific device ID or "*" for all claimed slots.
func (h *Hub) ForceRelease(target string) int {
	h.slotsMu.Lock()
	var events []protocol.LiveEvent
	if target == "*" || target == "ALL" {
		for id, st := range h.slots {
			if st.session != nil {
				if ev := h.releaseLocked(id, "dilepas admin"); ev != nil {
					events = append(events, *ev)
				}
			}
		}
	} else if st, ok := h.slots[target]; ok && st.session != nil {
		if ev := h.releaseLocked(target, "dilepas admin"); ev != nil {
			events = append(events, *ev)
		}
	}
	h.slotsMu.Unlock()

	for _, ev := range events {
		h.publishEvent(ev)
	}
	return len(events)
}

func (h *Hub) releaseLocked(deviceID, reason string) *protocol.LiveEvent {
	st, ok := h.slots[deviceID]
	if !ok || st.session == nil {
		return nil
	}
	sess := st.session
	delete(h.sessions, sess.Token)
	if sess.ClientID != "" {
		if cur, exists := h.clientSessions[sess.ClientID]; exists && cur == sess {
			delete(h.clientSessions, sess.ClientID)
		}
	}
	st.session = nil
	return &protocol.LiveEvent{
		Kind:      "slot_released",
		Device:    deviceID,
		Floor:     st.spec.Floor,
		Room:      st.spec.Room,
		FromEmail: sess.Email,
		Message:   fmt.Sprintf("Slot %s (%s) dilepas: %s", deviceID, sess.Email, reason),
	}
}

// SendMail dispatches an email through the claimed device's EmailClient inside Packet Tracer.
func (h *Hub) SendMail(ctx context.Context, token, to, subject, body string) error {
	sess, spec, ok := h.GetSession(token)
	if !ok {
		return ErrInvalidSession
	}

	res, err := h.Enqueue(ctx, protocol.BridgeCommand{
		Action:     "send_mail",
		Device:     sess.DeviceID,
		Name:       sess.Display,
		Email:      sess.Email,
		Username:   sess.Username,
		Password:   sess.Password,
		MailServer: "mail." + h.cfg.MailDomain,
		To:         strings.TrimSpace(strings.ToLower(to)),
		Subject:    subject,
		Body:       body,
	})
	if err != nil {
		return err
	}
	if !res.OK {
		msg := res.Error
		if msg == "" {
			msg = "pengiriman email via Cisco gagal"
		}
		h.publishEvent(protocol.LiveEvent{
			Kind:       "error",
			FromDevice: sess.DeviceID,
			Floor:      spec.Floor,
			FromEmail:  sess.Email,
			ToEmail:    to,
			Subject:    subject,
			Message:    fmt.Sprintf("Gagal kirim dari %s (%s) ke %s: %s", sess.DeviceID, sess.Email, to, msg),
		})
		return errors.New(msg)
	}

	h.publishEvent(protocol.LiveEvent{
		Kind:       "mail_sent",
		FromDevice: sess.DeviceID,
		Device:     sess.DeviceID,
		Floor:      spec.Floor,
		Room:       spec.Room,
		FromEmail:  sess.Email,
		ToEmail:    strings.TrimSpace(strings.ToLower(to)),
		Subject:    subject,
		Message:    fmt.Sprintf("%s [%s - %s] mengirim email ke %s: %q", sess.DeviceID, spec.Floor, sess.Email, to, subject),
	})
	return nil
}

// ReceiveMail pulls the inbox of the claimed device via POP3 inside Packet Tracer.
func (h *Hub) ReceiveMail(ctx context.Context, token string) ([]protocol.MailItem, string, error) {
	sess, spec, ok := h.GetSession(token)
	if !ok {
		return nil, "", ErrInvalidSession
	}

	res, err := h.Enqueue(ctx, protocol.BridgeCommand{
		Action:     "receive_mail",
		Device:     sess.DeviceID,
		Name:       sess.Display,
		Email:      sess.Email,
		Username:   sess.Username,
		Password:   sess.Password,
		MailServer: "mail." + h.cfg.MailDomain,
	})
	if err != nil {
		return nil, "", err
	}
	if !res.OK {
		msg := res.Error
		if msg == "" {
			msg = "gagal mengambil inbox dari Cisco SRV-MAIL"
		}
		return nil, "", errors.New(msg)
	}

	if res.DeviceIP != "" {
		h.slotsMu.Lock()
		if cur, exists := h.sessions[token]; exists {
			cur.DeviceIP = res.DeviceIP
		}
		h.slotsMu.Unlock()
	}

	mails := res.Mails
	if mails == nil {
		mails = []protocol.MailItem{}
	}
	h.publishEvent(protocol.LiveEvent{
		Kind:      "mail_received",
		Device:    sess.DeviceID,
		Floor:     spec.Floor,
		Room:      spec.Room,
		FromEmail: sess.Email,
		Message:   fmt.Sprintf("%s (%s) cek inbox via POP3: %d pesan", sess.DeviceID, sess.Email, len(mails)),
	})
	return mails, res.DeviceIP, nil
}

// SubscribeEvents registers a live event stream subscriber and returns its recent history snapshot.
func (h *Hub) SubscribeEvents() (ch chan protocol.LiveEvent, history []protocol.LiveEvent, unsub func()) {
	ch = make(chan protocol.LiveEvent, 32)
	h.eventsMu.Lock()
	history = make([]protocol.LiveEvent, len(h.recent))
	copy(history, h.recent)
	h.viewers[ch] = struct{}{}
	h.eventsMu.Unlock()

	unsub = func() {
		h.eventsMu.Lock()
		delete(h.viewers, ch)
		h.eventsMu.Unlock()
	}
	return ch, history, unsub
}

func (h *Hub) publishEvent(ev protocol.LiveEvent) {
	seq := h.eventSeq.Add(1)
	ev.ID = fmt.Sprintf("evt-%d", seq)
	if ev.Timestamp.IsZero() {
		ev.Timestamp = time.Now()
	}

	h.eventsMu.Lock()
	if len(h.recent) >= maxRecentEvts {
		copy(h.recent, h.recent[1:])
		h.recent[len(h.recent)-1] = ev
	} else {
		h.recent = append(h.recent, ev)
	}
	for ch := range h.viewers {
		select {
		case ch <- ev:
		default:
			// Drop for slow viewer so queue never blocks.
		}
	}
	h.eventsMu.Unlock()
}

func (h *Hub) runSlotSweeper() {
	ticker := time.NewTicker(1 * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			now := time.Now()
			var expired []protocol.LiveEvent
			h.slotsMu.Lock()
			for id, st := range h.slots {
				if st.session != nil && now.After(st.session.ExpiresAt) {
					if ev := h.releaseLocked(id, "sesi kedaluwarsa"); ev != nil {
						expired = append(expired, *ev)
					}
				}
			}
			h.slotsMu.Unlock()
			for _, ev := range expired {
				h.publishEvent(ev)
			}
		case <-h.stopCh:
			return
		}
	}
}

func randomHex(nBytes int) string {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}
