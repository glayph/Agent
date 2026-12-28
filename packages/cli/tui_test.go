package main

import (
	"strings"
	"testing"

	tea "github.com/charmbracelet/bubbletea"
)

func TestTUIMainPageActions(t *testing.T) {
	model := newTUIModel(Config{}, NewRuntime(Config{}))
	actions := model.actions()
	want := []action{
		actionOpen,
		actionToggle,
		actionRestart,
		actionOpenTools,
		actionOpenTroubleshoot,
		actionOpenLogs,
		actionShutdown,
	}
	if len(actions) != len(want) {
		t.Fatalf("len(actions) = %d, want %d", len(actions), len(want))
	}
	for i, expected := range want {
		if actions[i].id != expected {
			t.Fatalf("actions[%d] = %v, want %v", i, actions[i].id, expected)
		}
	}
}

func TestTUISubpageNavigationAndFocus(t *testing.T) {
	model := newTUIModel(Config{Port: 18800, Host: "127.0.0.1"}, NewRuntime(Config{}))
	model.navigate(pageTools)
	if model.page != pageTools || model.selected != 0 {
		t.Fatalf("expected pageTools selected=0, got page=%v selected=%d", model.page, model.selected)
	}
	updated, _ := model.handleKey(tea.KeyMsg{Type: tea.KeyTab}, nil)
	m := updated.(tuiModel)
	if !m.focusLogs {
		t.Fatalf("expected tab to focus logs")
	}
	updated, _ = m.handleKey(tea.KeyMsg{Type: tea.KeyEsc}, nil)
	m = updated.(tuiModel)
	if m.page != pageMain {
		t.Fatalf("expected esc on subpage to return to pageMain, got %v", m.page)
	}
}

func TestTUISplitPaneMath(t *testing.T) {
	model := newTUIModel(Config{}, NewRuntime(Config{}))
	model.width = 100
	model.height = 30
	if !model.isWide() {
		t.Fatalf("expected 100 cols to use wide split-pane layout")
	}
	if got := model.menuOuterWidth() + model.logsOuterWidth(); got != model.width {
		t.Fatalf("wide widths = %d, want %d", got, model.width)
	}

	model.width = 70
	if model.isWide() {
		t.Fatalf("expected 70 cols to use stacked narrow layout")
	}
	if got := model.menuOuterHeight() + model.logsOuterHeight(); got != model.bodyTotalHeight() {
		t.Fatalf("narrow heights = %d, want %d", got, model.bodyTotalHeight())
	}
}

func TestFormatLogLinesCollapsesHealthPolls(t *testing.T) {
	got := formatLogLines([]string{
		"[2026-06-01T15:22:19.112Z] [INFO] GET /gateway/health -> 200 (1ms)",
		"[2026-06-01T15:22:20.112Z] [INFO] GET /gateway/health -> 200 (1ms)",
		"[2026-06-01T15:22:21.112Z] [ERROR] Port 18800 is already in use",
	})
	if strings.Count(got, "GET /gateway/health") != 1 {
		t.Fatalf("expected health checks to be collapsed, got %q", got)
	}
	if !strings.Contains(got, "(2 health checks)") {
		t.Fatalf("expected collapsed health count, got %q", got)
	}
	if !strings.Contains(got, "Port 18800 is already in use") {
		t.Fatalf("expected error log to be preserved, got %q", got)
	}
}

func TestFormatLogLinesStripsANSIAndFilters(t *testing.T) {
	lines := []string{
		"\x1b[32m[2026-06-01T15:22:19.112Z] [INFO] boot sequence\x1b[0m",
		"[2026-06-01T15:22:20.112Z] [WARN] slow response",
		"[2026-06-01T15:22:21.112Z] [ERROR] bind failed",
	}
	out, count := formatLogLinesWithOptions(lines, logFormatOptions{filter: filterErr, width: 60})
	if count != 1 {
		t.Fatalf("expected 1 error line, got %d (%q)", count, out)
	}
	if strings.Contains(out, "\x1b[32m") {
		t.Fatalf("expected ANSI escape codes stripped, got %q", out)
	}
	if !strings.Contains(out, "bind failed") {
		t.Fatalf("expected error message preserved, got %q", out)
	}
}
