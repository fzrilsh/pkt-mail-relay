package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/fzrilsh/pkt-mail-relay/internal/httpapi"
	"github.com/fzrilsh/pkt-mail-relay/internal/relay"
)

func main() {
	port := envStr("PORT", "8080")
	bridgeToken := os.Getenv("PT_BRIDGE_TOKEN")
	adminToken := os.Getenv("ADMIN_TOKEN")
	mailDomain := envStr("MAIL_DOMAIN", "binus.ac.id")
	slotTTLMin := envInt("SLOT_TTL_MINUTES", 30)
	minIntervalMs := envInt("PT_MIN_INTERVAL_MS", 350)
	cmdTimeoutMs := envInt("PT_CMD_TIMEOUT_MS", 15000)

	if bridgeToken == "" {
		log.Println("WARN: PT_BRIDGE_TOKEN is empty; /ws/pt accepts unauthenticated bridge connections")
	}

	hub := relay.NewHub(relay.Config{
		MailDomain:     mailDomain,
		SlotTTL:        time.Duration(slotTTLMin) * time.Minute,
		MinCmdInterval: time.Duration(minIntervalMs) * time.Millisecond,
		CmdTimeout:     time.Duration(cmdTimeoutMs) * time.Millisecond,
	})
	defer hub.Close()

	srv := httpapi.New(hub, httpapi.Options{
		BridgeToken: bridgeToken,
		AdminToken:  adminToken,
	})

	httpSrv := &http.Server{
		Addr:              ":" + port,
		Handler:           srv,
		ReadHeaderTimeout: 10 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		log.Printf("pkt-mail-relay listening on :%s (domain=%s, min_interval=%dms)", port, mailDomain, minIntervalMs)
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	select {
	case sig := <-sigCh:
		log.Printf("shutting down cleanly on signal %s", sig)
	case err := <-errCh:
		log.Fatalf("server failed: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(ctx)
}

func envStr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return fallback
}
