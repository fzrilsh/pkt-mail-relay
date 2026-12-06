package protocol

import "time"

// MailItem represents a single email stored in a Packet Tracer device's EmailClient inbox.
type MailItem struct {
	Index   int    `json:"index"`
	From    string `json:"from"`
	To      string `json:"to"`
	Subject string `json:"subject"`
	Body    string `json:"body"`
	Date    string `json:"date"`
	Time    string `json:"time"`
}

// BridgeCommand is sent from the Go relay server over WebSocket to the Cisco Packet Tracer Script Module.
type BridgeCommand struct {
	Type       string `json:"type"`
	RequestID  string `json:"request_id"`
	Action     string `json:"action"` // configure_mail | send_mail | receive_mail | get_device_info | ping
	Device     string `json:"device"`
	Name       string `json:"name,omitempty"`
	Email      string `json:"email,omitempty"`
	Username   string `json:"username,omitempty"`
	Password   string `json:"password,omitempty"`
	MailServer string `json:"mail_server,omitempty"`
	To         string `json:"to,omitempty"`
	Subject    string `json:"subject,omitempty"`
	Body       string `json:"body,omitempty"`
}

// BridgeInbound represents any JSON frame arriving from the Cisco Packet Tracer Script Module.
type BridgeInbound struct {
	Type      string     `json:"type"` // hello | result | event | pong
	RequestID string     `json:"request_id,omitempty"`
	OK        bool       `json:"ok,omitempty"`
	Error     string     `json:"error,omitempty"`
	Device    string     `json:"device,omitempty"`
	DeviceIP  string     `json:"device_ip,omitempty"`
	Mails     []MailItem `json:"mails,omitempty"`
	PTVersion string     `json:"pt_version,omitempty"`
	FileName  string     `json:"file_name,omitempty"`
	Message   string     `json:"message,omitempty"`
}

// BridgeInfo holds metadata announced by the connected Packet Tracer Script Module.
type BridgeInfo struct {
	PTVersion   string    `json:"pt_version,omitempty"`
	FileName    string    `json:"file_name,omitempty"`
	ConnectedAt time.Time `json:"connected_at,omitempty"`
}

// LiveEvent is broadcast to web clients and the /monitor projector dashboard.
type LiveEvent struct {
	ID         string    `json:"id"`
	Timestamp  time.Time `json:"timestamp"`
	Kind       string    `json:"kind"` // pt_status | slot_claimed | slot_released | mail_sent | mail_received | error
	Device     string    `json:"device,omitempty"`
	FromDevice string    `json:"from_device,omitempty"`
	Floor      string    `json:"floor,omitempty"`
	Room       string    `json:"room,omitempty"`
	FromEmail  string    `json:"from_email,omitempty"`
	ToEmail    string    `json:"to_email,omitempty"`
	Subject    string    `json:"subject,omitempty"`
	Message    string    `json:"message"`
}
