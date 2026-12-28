package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

func openBrowserURL(rawURL string) error {
	if strings.TrimSpace(rawURL) == "" {
		return fmt.Errorf("dashboard URL is empty")
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", rawURL)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", rawURL)
	default:
		cmd = exec.Command("xdg-open", rawURL)
	}
	return cmd.Start()
}

func checkGatewayHealth(rawURL string) (string, error) {
	endpoint := strings.TrimRight(rawURL, "/") + "/gateway/health"
	client := &http.Client{Timeout: 2500 * time.Millisecond}
	resp, err := client.Get(endpoint)
	if err != nil {
		return "", fmt.Errorf("health check failed (%s): %w", endpoint, err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 256))
	snippet := strings.TrimSpace(stripANSI(string(body)))
	if len(snippet) > 80 {
		snippet = snippet[:77] + "..."
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		if snippet != "" {
			return fmt.Sprintf("Health OK (%d) %s", resp.StatusCode, snippet), nil
		}
		return fmt.Sprintf("Health OK (%d) %s", resp.StatusCode, endpoint), nil
	}
	return fmt.Sprintf("Health WARN (%d) %s", resp.StatusCode, endpoint), fmt.Errorf("unexpected status %d", resp.StatusCode)
}

func checkPortListening(host string, port int) bool {
	if port <= 0 {
		return false
	}
	targetHost := host
	if targetHost == "" || targetHost == "0.0.0.0" || targetHost == "::" {
		targetHost = "127.0.0.1"
	}
	addr := net.JoinHostPort(targetHost, fmt.Sprintf("%d", port))
	conn, err := net.DialTimeout("tcp", addr, 700*time.Millisecond)
	if err != nil {
		return false
	}
	_ = conn.Close()
	return true
}

func formatPortChecks(cfg Config) []string {
	type target struct {
		name string
		port int
	}
	targets := []target{
		{name: "gateway", port: cfg.Port},
		{name: "core", port: cfg.CorePort},
		{name: "litellm", port: cfg.LiteLLMPort},
	}
	lines := make([]string, 0, len(targets))
	for _, t := range targets {
		if t.port <= 0 {
			continue
		}
		if checkPortListening(cfg.Host, t.port) {
			lines = append(lines, fmt.Sprintf("[OK] Port %d (%s) listening", t.port, t.name))
		} else {
			lines = append(lines, fmt.Sprintf("[WARN] Port %d (%s) not listening", t.port, t.name))
		}
	}
	return lines
}

func runDoctorCheck(cfg Config) ([]string, error) {
	doctorPath := filepath.Join(cfg.WorkspaceDir, "bin", "miki-doctor.mjs")
	if !fileExists(doctorPath) {
		return nil, fmt.Errorf("doctor script not found at %s", doctorPath)
	}
	node := firstNonEmpty(cfg.NodePath, "node")
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, node, doctorPath)
	cmd.Dir = cfg.WorkspaceDir
	var buf bytes.Buffer
	cmd.Stdout = &buf
	cmd.Stderr = &buf
	err := cmd.Run()

	raw := strings.Split(strings.ReplaceAll(buf.String(), "\r\n", "\n"), "\n")
	lines := make([]string, 0, 24)
	for _, line := range raw {
		cleaned := strings.TrimSpace(stripANSI(line))
		if cleaned == "" {
			continue
		}
		lines = append(lines, cleaned)
	}
	if len(lines) > 20 {
		lines = append([]string{fmt.Sprintf("[INFO] Doctor output (%d lines, showing last 20)", len(lines))}, lines[len(lines)-20:]...)
	}
	return lines, err
}

func exportLogsToFile(workspaceDir string, lines []string) (string, error) {
	logDir := filepath.Join(workspaceDir, "data", "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		return "", err
	}
	name := fmt.Sprintf("miki-tui-%s.log", time.Now().Format("20060102-150405"))
	fullPath := filepath.Join(logDir, name)
	cleaned := make([]string, 0, len(lines))
	for _, line := range lines {
		cleaned = append(cleaned, stripANSI(line))
	}
	content := strings.Join(cleaned, "\n")
	if content != "" {
		content += "\n"
	}
	if err := os.WriteFile(fullPath, []byte(content), 0o600); err != nil {
		return "", err
	}
	return fullPath, nil
}

func formatConfigSummary(cfg Config) []string {
	return []string{
		fmt.Sprintf("[INFO] Workspace: %s", firstNonEmpty(cfg.WorkspaceDir, ".")),
		fmt.Sprintf("[INFO] Runtime:   %s", firstNonEmpty(cfg.RuntimeRoot, "-")),
		fmt.Sprintf("[INFO] Gateway:   http://%s (core:%d, litellm:%d)", net.JoinHostPort(firstNonEmpty(cfg.Host, "127.0.0.1"), fmt.Sprintf("%d", cfg.Port)), cfg.CorePort, cfg.LiteLLMPort),
		fmt.Sprintf("[INFO] Node:      %s (loader: %s)", firstNonEmpty(cfg.NodePath, "node"), firstNonEmpty(cfg.RuntimeLoader, "default")),
	}
}
