package main

import (
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/spinner"
	"github.com/charmbracelet/bubbles/viewport"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
)

type menuPage int

const (
	pageMain menuPage = iota
	pageTools
	pageTroubleshoot
	pageLogs
)

func (p menuPage) label() string {
	switch p {
	case pageTools:
		return "Tools"
	case pageTroubleshoot:
		return "Troubleshoot"
	case pageLogs:
		return "Logs"
	default:
		return "Menu"
	}
}

type action int

const (
	actionOpen action = iota
	actionToggle
	actionRestart
	actionForceStop
	actionOpenTools
	actionOpenTroubleshoot
	actionOpenLogs
	actionFocusLogs
	actionHealthCheck
	actionPortCheck
	actionConfigInfo
	actionDoctor
	actionShowError
	actionToggleFollow
	actionCycleFilter
	actionClearLogs
	actionExportLogs
	actionBack
	actionShutdown
)

type actionItem struct {
	id    action
	label string
}

type logFilter int

const (
	filterAll logFilter = iota
	filterInfo
	filterWarn
	filterErr
)

func (f logFilter) label() string {
	switch f {
	case filterInfo:
		return "INFO"
	case filterWarn:
		return "WARN"
	case filterErr:
		return "ERR"
	default:
		return "ALL"
	}
}

func (f logFilter) next() logFilter {
	switch f {
	case filterAll:
		return filterInfo
	case filterInfo:
		return filterWarn
	case filterWarn:
		return filterErr
	default:
		return filterAll
	}
}

type logSeverity int

const (
	sevInfo logSeverity = iota
	sevDebug
	sevOK
	sevWarn
	sevErr
)

func (s logSeverity) matches(f logFilter) bool {
	switch f {
	case filterInfo:
		return s == sevInfo || s == sevOK || s == sevWarn || s == sevErr
	case filterWarn:
		return s == sevWarn || s == sevErr
	case filterErr:
		return s == sevErr
	default:
		return true
	}
}

type tickMsg time.Time
type logMsg string
type logFlushMsg struct{}
type runtimeMsg struct {
	action string
	note   string
	lines  []string
	err    error
}

type tuiModel struct {
	cfg            Config
	runtime        *Runtime
	spinner        spinner.Model
	viewport       viewport.Model
	width          int
	height         int
	page           menuPage
	selected       int
	focusLogs      bool
	followLogs     bool
	filter         logFilter
	logSearch      string
	searchMode     bool
	searchInput    string
	confirmQuit    bool
	lastError      string
	statusNote     string
	lastLogTotal   int
	logsDirty      bool
	flushScheduled bool
	visibleCount   int
}

const wideLayoutMinCols = 84

var (
	ansiEscapeRe = regexp.MustCompile(`\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[@-Z\\-_]`)
	isoTimeRe    = regexp.MustCompile(`^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?\]?\s*`)
	clockTimeRe  = regexp.MustCompile(`^\[?(\d{2}:\d{2}:\d{2})\]?\s*`)
)

func runTUI(cfg Config) error {
	rt := NewRuntime(cfg)
	program := tea.NewProgram(newTUIModel(cfg, rt), tea.WithAltScreen())
	_, err := program.Run()
	return err
}

func newTUIModel(cfg Config, rt *Runtime) tuiModel {
	spin := spinner.New()
	spin.Spinner = spinner.MiniDot
	spin.Style = lipgloss.NewStyle().Foreground(colorBlue)
	return tuiModel{
		cfg:        cfg,
		runtime:    rt,
		spinner:    spin,
		viewport:   viewport.New(60, 16),
		page:       pageMain,
		followLogs: true,
		filter:     filterAll,
	}
}

func (m tuiModel) Init() tea.Cmd {
	return tea.Batch(
		tea.DisableMouse,
		enableTerminalTextSelection,
		m.spinner.Tick,
		waitForLog(m.runtime),
		tick(),
		runtimeAction("start", m.runtime.Start),
	)
}

func (m tuiModel) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	var cmds []tea.Cmd

	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = msg.Width
		m.height = msg.Height
		m.resizeViewport()
	case spinner.TickMsg:
		var cmd tea.Cmd
		m.spinner, cmd = m.spinner.Update(msg)
		cmds = append(cmds, cmd)
	case tickMsg:
		if m.logsDirty || m.runtime.LogsTotal() != m.lastLogTotal {
			m.refreshLogs()
		}
		cmds = append(cmds, tick())
	case logMsg:
		m.logsDirty = true
		cmds = append(cmds, waitForLog(m.runtime))
		if !m.flushScheduled {
			m.flushScheduled = true
			cmds = append(cmds, scheduleLogFlush())
		}
	case logFlushMsg:
		m.flushScheduled = false
		if m.logsDirty {
			m.refreshLogs()
		}
	case runtimeMsg:
		for _, line := range msg.lines {
			m.runtime.AppendLog(line)
		}
		if msg.err != nil {
			m.lastError = msg.err.Error()
			m.statusNote = ""
			m.runtime.AppendLog("[ERROR] " + msg.action + " failed: " + msg.err.Error())
		} else {
			m.lastError = ""
			if msg.note != "" {
				m.statusNote = msg.note
				m.runtime.AppendLog("[OK] " + msg.note)
			}
		}
		m.refreshLogs()
	case tea.KeyMsg:
		return m.handleKey(msg, cmds)
	}

	return m, tea.Batch(cmds...)
}

func (m tuiModel) handleKey(msg tea.KeyMsg, cmds []tea.Cmd) (tea.Model, tea.Cmd) {
	key := msg.String()

	if m.searchMode {
		switch key {
		case "enter":
			m.logSearch = strings.TrimSpace(m.searchInput)
			m.searchMode = false
			m.refreshLogs()
		case "esc":
			m.searchMode = false
			m.searchInput = m.logSearch
		case "backspace":
			runes := []rune(m.searchInput)
			if len(runes) > 0 {
				m.searchInput = string(runes[:len(runes)-1])
			}
		default:
			if msg.Type == tea.KeyRunes {
				m.searchInput += string(msg.Runes)
			} else if key == " " {
				m.searchInput += " "
			}
		}
		return m, tea.Batch(cmds...)
	}

	if m.confirmQuit {
		switch key {
		case "enter", " ", "y", "q", "ctrl+c":
			return m, tea.Sequence(runtimeAction("shutdown", m.runtime.Stop), tea.Quit)
		case "esc", "n":
			m.confirmQuit = false
			return m, tea.Batch(cmds...)
		}
		return m, tea.Batch(cmds...)
	}

	switch key {
	case "ctrl+c", "q":
		m.confirmQuit = true
	case "esc", "backspace":
		if m.page != pageMain {
			m.navigate(pageMain)
		} else if key == "esc" {
			if m.logSearch != "" {
				m.logSearch = ""
				m.searchInput = ""
				m.refreshLogs()
			} else {
				m.confirmQuit = true
			}
		}
	case "tab":
		m.focusLogs = !m.focusLogs
	case "f":
		m.toggleFollow()
	case "l":
		m.cycleFilter()
	case "c":
		m.clearLogs()
	case "/":
		m.searchMode = true
		m.searchInput = m.logSearch
		m.focusLogs = true
	case "up", "k":
		if m.focusLogs {
			m.viewport.LineUp(1)
			m.followLogs = false
		} else if m.selected > 0 {
			m.selected--
		}
	case "down", "j":
		if m.focusLogs {
			m.viewport.LineDown(1)
			m.followLogs = m.viewport.AtBottom()
		} else if m.selected < len(m.actions())-1 {
			m.selected++
		}
	case "pgup":
		m.viewport.HalfPageUp()
		m.followLogs = false
	case "pgdown":
		m.viewport.HalfPageDown()
		m.followLogs = m.viewport.AtBottom()
	case "home", "g":
		if m.focusLogs || key == "home" {
			m.viewport.GotoTop()
			m.followLogs = false
		}
	case "end", "G":
		if m.focusLogs || key == "end" {
			m.viewport.GotoBottom()
			m.followLogs = true
		}
	case "enter", " ":
		if !m.focusLogs {
			cmds = append(cmds, m.activateSelected())
		}
	default:
		if !m.focusLogs && len(key) == 1 && key[0] >= '1' && key[0] <= '9' {
			idx := int(key[0] - '1')
			items := m.actions()
			if idx >= 0 && idx < len(items) {
				m.selected = idx
				cmds = append(cmds, m.activateSelected())
			}
		}
	}

	return m, tea.Batch(cmds...)
}

func (m *tuiModel) navigate(target menuPage) {
	m.page = target
	m.selected = 0
	m.focusLogs = false
}

func (m *tuiModel) toggleFollow() {
	m.followLogs = !m.followLogs
	if m.followLogs {
		m.viewport.GotoBottom()
	}
}

func (m *tuiModel) cycleFilter() {
	m.filter = m.filter.next()
	m.refreshLogs()
}

func (m *tuiModel) clearLogs() {
	m.runtime.ClearLogs()
	m.lastLogTotal = m.runtime.LogsTotal()
	m.statusNote = "Logs cleared"
	m.refreshLogs()
}

func (m tuiModel) isWide() bool {
	return m.width >= wideLayoutMinCols
}

func (m tuiModel) bodyTotalHeight() int {
	return max(6, m.height-2)
}

func (m tuiModel) menuOuterWidth() int {
	if !m.isWide() {
		return max(20, m.width)
	}
	w := m.width / 3
	if w < 26 {
		w = 26
	}
	if w > 30 {
		w = 30
	}
	return w
}

func (m tuiModel) logsOuterWidth() int {
	if !m.isWide() {
		return max(20, m.width)
	}
	return max(24, m.width-m.menuOuterWidth())
}

func (m tuiModel) menuOuterHeight() int {
	bodyH := m.bodyTotalHeight()
	if m.isWide() {
		return bodyH
	}
	// Stacked compact menu height on narrow terminals: 2 borders + 1 title + 1 status + items.
	desired := len(m.actions()) + 4
	maxH := max(6, bodyH/2)
	if desired > maxH {
		return maxH
	}
	return max(6, desired)
}

func (m tuiModel) logsOuterHeight() int {
	bodyH := m.bodyTotalHeight()
	if m.isWide() {
		return bodyH
	}
	return max(4, bodyH-m.menuOuterHeight())
}

func (m *tuiModel) resizeViewport() {
	m.viewport.Width = max(10, m.logsOuterWidth()-4)
	m.viewport.Height = max(2, m.logsOuterHeight()-3)
	m.refreshLogs()
}

func (m *tuiModel) refreshLogs() {
	lines := m.runtime.Logs()
	m.lastLogTotal = m.runtime.LogsTotal()
	m.logsDirty = false

	content, count := formatLogLinesWithOptions(lines, logFormatOptions{
		filter: m.filter,
		search: m.logSearch,
		width:  m.viewport.Width,
	})
	m.visibleCount = count
	m.viewport.SetContent(content)
	if m.followLogs {
		m.viewport.GotoBottom()
	}
}

func (m tuiModel) View() string {
	if m.width == 0 || m.height == 0 {
		return "Starting Miki..."
	}
	header := m.renderHeader()
	var body string
	if m.isWide() {
		body = lipgloss.JoinHorizontal(lipgloss.Top, m.renderMenu(), m.renderLogs())
	} else {
		body = lipgloss.JoinVertical(lipgloss.Left, m.renderMenu(), m.renderLogs())
	}
	footer := m.renderFooter()
	return lipgloss.JoinVertical(lipgloss.Left, header, body, footer)
}

func (m tuiModel) renderHeader() string {
	state := m.runtime.State()
	dotColor := statusColor(state)
	statusIcon := lipgloss.NewStyle().Foreground(dotColor).Render("●")
	if state == stateStarting || state == stateRestarting || state == stateStopping {
		statusIcon = m.spinner.View()
	}
	statusText := lipgloss.NewStyle().Foreground(dotColor).Render(string(state))

	left := brandStyle.Render("Miki") + " " + statusIcon + " " + statusText
	if m.page != pageMain {
		left += breadcrumbStyle.Render("  /  " + m.page.label())
	}

	right := fmt.Sprintf("%s  %s", m.runtime.DashboardURL(), formatDuration(m.runtime.Uptime()))
	avail := max(10, m.width-2)
	leftW := lipgloss.Width(left)
	rightMax := avail - leftW - 2
	if rightMax < 8 {
		right = ""
	} else if lipgloss.Width(right) > rightMax {
		right = truncateText(right, rightMax)
	}
	rightRendered := descStyle.Render(right)
	gap := max(1, avail-leftW-lipgloss.Width(rightRendered))
	line := left + strings.Repeat(" ", gap) + rightRendered
	return headerBarStyle.Width(max(0, m.width)).Render(line)
}

func (m tuiModel) renderMenu() string {
	outerW := m.menuOuterWidth()
	outerH := m.menuOuterHeight()
	innerW := max(10, outerW-4)

	box := paneStyle
	title := paneTitleStyle.Render(m.page.label())
	if !m.focusLogs {
		box = paneFocusedStyle
		title = paneTitleFocusedStyle.Render(m.page.label())
	}

	rows := make([]string, 0, len(m.actions())+3)
	rows = append(rows, title)

	// Compact 1-line runtime meta strip (no duplicate error wall).
	pid := "-"
	if p := m.runtime.PID(); p > 0 {
		pid = fmt.Sprintf("%d", p)
	}
	meta := truncateText(fmt.Sprintf("pid %s · :%d", pid, m.cfg.Port), innerW)
	rows = append(rows, sectionLabelStyle.Render(meta))

	items := m.actions()
	for i, item := range items {
		label := m.itemLabel(item)
		num := fmt.Sprintf("%d", i+1)
		prefix := "  "
		if i == m.selected {
			if !m.focusLogs {
				prefix = "› "
			} else {
				prefix = "· "
			}
		}
		text := truncateText(fmt.Sprintf("%s%s %s", prefix, num, label), innerW)
		if i == m.selected {
			if !m.focusLogs {
				padded := text + strings.Repeat(" ", max(0, innerW-lipgloss.Width(text)))
				rows = append(rows, menuRowSelectedStyle.Render(padded))
			} else {
				rows = append(rows, menuRowSelectedUnfocusedStyle.Render(text))
			}
		} else if item.id == actionBack {
			rows = append(rows, menuRowDimStyle.Render(text))
		} else {
			rows = append(rows, menuRowStyle.Render(text))
		}
	}

	content := strings.Join(rows, "\n")
	return box.Width(max(10, outerW-2)).Height(max(3, outerH-2)).Render(content)
}

func (m tuiModel) renderLogs() string {
	outerW := m.logsOuterWidth()
	outerH := m.logsOuterHeight()
	innerW := max(10, outerW-4)

	box := paneStyle
	title := paneTitleStyle.Render("Logs")
	if m.focusLogs {
		box = paneFocusedStyle
		title = paneTitleFocusedStyle.Render("Logs")
	}

	mode := "follow"
	if !m.followLogs {
		mode = "paused"
	}
	badges := fmt.Sprintf("%s · %s · %d", m.filter.label(), mode, m.visibleCount)
	if m.searchMode {
		badges = "/" + m.searchInput + "▌"
	} else if m.logSearch != "" {
		badges = fmt.Sprintf("/%s · %s", truncateText(m.logSearch, 14), badges)
	}
	badgesRendered := descStyle.Render(truncateText(badges, max(8, innerW-lipgloss.Width(title)-2)))
	gap := max(1, innerW-lipgloss.Width(title)-lipgloss.Width(badgesRendered))
	header := title + strings.Repeat(" ", gap) + badgesRendered

	content := m.viewport.View()
	if m.visibleCount == 0 {
		msg := "Waiting for runtime output..."
		if m.filter != filterAll || m.logSearch != "" {
			msg = "No log lines match the active filter."
		}
		content = descStyle.Render(msg)
	}

	body := header + "\n" + content
	return box.Width(max(10, outerW-2)).Height(max(3, outerH-2)).Render(body)
}

func (m tuiModel) renderFooter() string {
	avail := max(10, m.width-2)
	var text string
	switch {
	case m.searchMode:
		text = "search: type to filter · enter apply · esc cancel"
	case m.confirmQuit:
		text = "Shutdown Miki? enter/y confirm · esc/n cancel"
	case m.focusLogs:
		text = "↑/↓/j/k scroll · g/G top/end · f follow · l level · / find · c clear · tab menu · q quit"
	default:
		hint := fmt.Sprintf("↑/↓/j/k move · 1-%d run · enter select · tab logs", len(m.actions()))
		if m.page != pageMain {
			hint += " · esc back"
		}
		hint += " · q quit"
		text = hint
	}

	if errMsg := m.lastError; errMsg != "" && !m.confirmQuit && !m.searchMode {
		shortErr := errorTextStyle.Render("err: " + truncateText(errMsg, max(12, avail/2)))
		text = shortErr + "  " + truncateText(text, max(10, avail-lipgloss.Width(shortErr)-2))
	} else if m.statusNote != "" && !m.confirmQuit && !m.searchMode && lipgloss.Width(text)+lipgloss.Width(m.statusNote)+4 <= avail {
		text = successTextStyle.Render(m.statusNote) + "  ·  " + text
	} else {
		text = truncateText(text, avail)
	}

	return footerBarStyle.Width(max(0, m.width)).Render(text)
}

func (m tuiModel) actions() []actionItem {
	switch m.page {
	case pageTools:
		return []actionItem{
			{id: actionHealthCheck, label: "Health Check"},
			{id: actionPortCheck, label: "Port Check"},
			{id: actionConfigInfo, label: "Config Info"},
			{id: actionExportLogs, label: "Export Logs"},
			{id: actionBack, label: "‹ Back"},
		}
	case pageTroubleshoot:
		return []actionItem{
			{id: actionDoctor, label: "Run Doctor"},
			{id: actionRestart, label: "Restart Gateway"},
			{id: actionForceStop, label: "Force Stop"},
			{id: actionShowError, label: "Last Error"},
			{id: actionPortCheck, label: "Port Check"},
			{id: actionBack, label: "‹ Back"},
		}
	case pageLogs:
		return []actionItem{
			{id: actionFocusLogs, label: "Focus Log Pane"},
			{id: actionToggleFollow, label: "Follow"},
			{id: actionCycleFilter, label: "Level"},
			{id: actionClearLogs, label: "Clear Logs"},
			{id: actionExportLogs, label: "Export Logs"},
			{id: actionBack, label: "‹ Back"},
		}
	default:
		return []actionItem{
			{id: actionOpen, label: "Open Dashboard"},
			{id: actionToggle, label: "Start / Stop"},
			{id: actionRestart, label: "Restart Gateway"},
			{id: actionOpenTools, label: "Tools ›"},
			{id: actionOpenTroubleshoot, label: "Troubleshoot ›"},
			{id: actionOpenLogs, label: "Logs ›"},
			{id: actionShutdown, label: "Shutdown"},
		}
	}
}

func (m tuiModel) itemLabel(item actionItem) string {
	switch item.id {
	case actionToggle:
		return m.toggleLabel()
	case actionToggleFollow:
		if m.followLogs {
			return "Follow: on"
		}
		return "Follow: off"
	case actionCycleFilter:
		return "Level: " + m.filter.label()
	default:
		return item.label
	}
}

func (m tuiModel) toggleLabel() string {
	switch m.runtime.State() {
	case stateRunning, stateStarting:
		return "Stop Gateway"
	default:
		return "Start Gateway"
	}
}

func (m *tuiModel) activateSelected() tea.Cmd {
	items := m.actions()
	if m.selected < 0 || m.selected >= len(items) {
		return nil
	}
	item := items[m.selected]
	switch item.id {
	case actionOpen:
		target := m.runtime.DashboardURL()
		return func() tea.Msg {
			err := openBrowserURL(target)
			if err != nil {
				return runtimeMsg{action: "open dashboard", err: err}
			}
			return runtimeMsg{action: "open dashboard", note: "Opened " + target}
		}
	case actionToggle:
		if m.runtime.State() == stateRunning || m.runtime.State() == stateStarting {
			return runtimeAction("stop", m.runtime.Stop)
		}
		return runtimeAction("start", m.runtime.Start)
	case actionRestart:
		return runtimeAction("restart", m.runtime.Restart)
	case actionForceStop:
		return runtimeAction("force stop", m.runtime.ForceStop)
	case actionOpenTools:
		m.navigate(pageTools)
		return nil
	case actionOpenTroubleshoot:
		m.navigate(pageTroubleshoot)
		return nil
	case actionOpenLogs:
		m.navigate(pageLogs)
		return nil
	case actionFocusLogs:
		m.focusLogs = true
		m.followLogs = true
		m.viewport.GotoBottom()
		return nil
	case actionHealthCheck:
		target := m.runtime.DashboardURL()
		return func() tea.Msg {
			msg, err := checkGatewayHealth(target)
			if err != nil {
				return runtimeMsg{action: "health check", err: err}
			}
			return runtimeMsg{action: "health check", note: msg}
		}
	case actionPortCheck:
		cfg := m.cfg
		return func() tea.Msg {
			lines := formatPortChecks(cfg)
			return runtimeMsg{action: "port check", note: "Port check complete", lines: lines}
		}
	case actionConfigInfo:
		cfg := m.cfg
		return func() tea.Msg {
			lines := formatConfigSummary(cfg)
			return runtimeMsg{action: "config info", lines: lines}
		}
	case actionDoctor:
		cfg := m.cfg
		return func() tea.Msg {
			lines, err := runDoctorCheck(cfg)
			if err != nil {
				return runtimeMsg{action: "doctor", lines: lines, err: err}
			}
			return runtimeMsg{action: "doctor", note: "Doctor check passed", lines: lines}
		}
	case actionShowError:
		errText := firstNonEmpty(m.lastError, m.runtime.Error())
		if errText == "" {
			m.statusNote = "No recent errors"
			m.runtime.AppendLog("[OK] No recent runtime errors recorded")
		} else {
			m.runtime.AppendLog("[ERROR] Last error: " + errText)
		}
		m.refreshLogs()
		return nil
	case actionToggleFollow:
		m.toggleFollow()
		return nil
	case actionCycleFilter:
		m.cycleFilter()
		return nil
	case actionClearLogs:
		m.clearLogs()
		return nil
	case actionExportLogs:
		workspace := firstNonEmpty(m.cfg.WorkspaceDir, ".")
		snapshot := m.runtime.Logs()
		return func() tea.Msg {
			path, err := exportLogsToFile(workspace, snapshot)
			if err != nil {
				return runtimeMsg{action: "export logs", err: err}
			}
			return runtimeMsg{action: "export logs", note: "Saved " + path}
		}
	case actionBack:
		m.navigate(pageMain)
		return nil
	case actionShutdown:
		return tea.Sequence(runtimeAction("shutdown", m.runtime.Stop), tea.Quit)
	default:
		return nil
	}
}

func waitForLog(rt *Runtime) tea.Cmd {
	return func() tea.Msg {
		line := <-rt.LogChannel()
		return logMsg(line)
	}
}

func scheduleLogFlush() tea.Cmd {
	return tea.Tick(75*time.Millisecond, func(time.Time) tea.Msg {
		return logFlushMsg{}
	})
}

func runtimeAction(name string, fn func() error) tea.Cmd {
	return func() tea.Msg {
		return runtimeMsg{action: name, err: fn()}
	}
}

func tick() tea.Cmd {
	return tea.Tick(time.Second, func(t time.Time) tea.Msg {
		return tickMsg(t)
	})
}

func formatDuration(d time.Duration) string {
	if d <= 0 {
		return "0s"
	}
	return d.Round(time.Second).String()
}

type logFormatOptions struct {
	filter logFilter
	search string
	width  int
}

func formatLogLines(lines []string) string {
	out, _ := formatLogLinesWithOptions(lines, logFormatOptions{filter: filterAll})
	return out
}

func formatLogLinesWithOptions(lines []string, opts logFormatOptions) (string, int) {
	if len(lines) == 0 {
		return "", 0
	}
	searchLower := strings.ToLower(strings.TrimSpace(opts.search))
	formatted := make([]string, 0, len(lines))

	var healthCount int
	var lastHealth string
	flushHealth := func() {
		if healthCount == 0 {
			return
		}
		line := lastHealth
		if healthCount > 1 {
			line = fmt.Sprintf("%s  (%d health checks)", lastHealth, healthCount)
		}
		if opts.filter == filterAll || opts.filter == filterInfo {
			if searchLower == "" || strings.Contains(strings.ToLower(line), searchLower) {
				if opts.width > 0 {
					line = truncateText(line, opts.width)
				}
				formatted = append(formatted, logHealthStyle.Render(line))
			}
		}
		healthCount = 0
		lastHealth = ""
	}

	var dupCount int
	var lastNorm string
	var lastTs string
	var lastSev logSeverity
	flushDup := func() {
		if dupCount == 0 {
			return
		}
		msg := lastNorm
		if dupCount > 1 {
			msg = fmt.Sprintf("%s (×%d)", lastNorm, dupCount)
		}
		formatted = append(formatted, renderLogEntry(lastTs, lastSev, msg, opts.width))
		dupCount = 0
		lastNorm = ""
		lastTs = ""
	}

	for _, raw := range lines {
		cleaned := stripANSI(raw)
		if isHealthPollLine(cleaned) {
			flushDup()
			healthCount++
			lastHealth = cleaned
			continue
		}
		flushHealth()

		ts, body, sev := parseLogEntry(cleaned)
		if !sev.matches(opts.filter) {
			continue
		}
		if searchLower != "" && !strings.Contains(strings.ToLower(cleaned), searchLower) {
			continue
		}

		if dupCount > 0 && body == lastNorm && sev == lastSev {
			dupCount++
			if ts != "" {
				lastTs = ts
			}
			continue
		}
		flushDup()
		dupCount = 1
		lastNorm = body
		lastTs = ts
		lastSev = sev
	}
	flushHealth()
	flushDup()
	return strings.Join(formatted, "\n"), len(formatted)
}

func renderLogEntry(ts string, sev logSeverity, body string, width int) string {
	var tag string
	switch sev {
	case sevErr:
		tag = logTagErrStyle.Render("ERR ")
	case sevWarn:
		tag = logTagWarnStyle.Render("WARN")
	case sevOK:
		tag = logTagOkStyle.Render("OK  ")
	case sevDebug:
		tag = logTagDebugStyle.Render("DBG ")
	default:
		tag = logTagInfoStyle.Render("INFO")
	}

	prefixWidth := 5 // tag (4) + space (1)
	prefix := tag + " "
	if ts != "" {
		prefix = logTimeStyle.Render(ts) + " " + prefix
		prefixWidth += lipgloss.Width(ts) + 1
	}

	msg := body
	if width > 0 {
		msg = truncateText(body, max(4, width-prefixWidth))
	}

	switch sev {
	case sevErr:
		return prefix + logTagErrStyle.Bold(false).Render(msg)
	case sevWarn:
		return prefix + logTagWarnStyle.Bold(false).Render(msg)
	case sevOK:
		return prefix + logTagOkStyle.Bold(false).Render(msg)
	case sevDebug:
		return prefix + logTimeStyle.Render(msg)
	default:
		return prefix + logBodyStyle.Render(msg)
	}
}

func parseLogEntry(line string) (ts string, body string, sev logSeverity) {
	rest := strings.TrimSpace(line)
	if m := isoTimeRe.FindStringSubmatchIndex(rest); m != nil {
		raw := rest[m[2]:m[3]]
		if len(raw) >= 19 {
			ts = raw[11:19]
		}
		rest = strings.TrimSpace(rest[m[1]:])
	} else if m := clockTimeRe.FindStringSubmatchIndex(rest); m != nil {
		ts = rest[m[2]:m[3]]
		rest = strings.TrimSpace(rest[m[1]:])
	}

	lower := strings.ToLower(rest)
	switch {
	case strings.HasPrefix(lower, "[error]"), strings.HasPrefix(lower, "[err]"), strings.HasPrefix(lower, "error:"):
		sev = sevErr
		rest = stripLeadingTag(rest)
	case strings.Contains(lower, "failed") || strings.Contains(lower, "already in use") || strings.Contains(lower, "runtime exited") || strings.Contains(lower, "panic:") || strings.Contains(lower, "eaddrinuse"):
		sev = sevErr
	case strings.HasPrefix(lower, "[warn]"), strings.HasPrefix(lower, "[warning]"), strings.HasPrefix(lower, "warn:"):
		sev = sevWarn
		rest = stripLeadingTag(rest)
	case strings.Contains(lower, "stopping") || strings.Contains(lower, "restart") || strings.Contains(lower, "degraded") || strings.Contains(lower, "timeout"):
		sev = sevWarn
	case strings.HasPrefix(lower, "[ok]"):
		sev = sevOK
		rest = stripLeadingTag(rest)
	case strings.Contains(lower, "healthy") || strings.Contains(lower, "listening") || strings.Contains(lower, "ready"):
		sev = sevOK
	case strings.HasPrefix(lower, "[debug]"), strings.HasPrefix(lower, "[trace]"), strings.HasPrefix(lower, "debug:"):
		sev = sevDebug
		rest = stripLeadingTag(rest)
	case strings.HasPrefix(lower, "[info]"), strings.HasPrefix(lower, "info:"):
		sev = sevInfo
		rest = stripLeadingTag(rest)
	default:
		sev = sevInfo
	}
	return ts, rest, sev
}

func stripLeadingTag(s string) string {
	if strings.HasPrefix(s, "[") {
		if idx := strings.Index(s, "]"); idx > 0 && idx < 12 {
			return strings.TrimSpace(s[idx+1:])
		}
	}
	for _, p := range []string{"error:", "ERROR:", "warn:", "WARN:", "info:", "INFO:", "debug:", "DEBUG:"} {
		if strings.HasPrefix(s, p) {
			return strings.TrimSpace(strings.TrimPrefix(s, p))
		}
	}
	return s
}

func stripANSI(line string) string {
	cleaned := ansiEscapeRe.ReplaceAllString(line, "")
	cleaned = strings.ReplaceAll(cleaned, "\r", "")
	cleaned = strings.ReplaceAll(cleaned, "\t", "  ")
	return cleaned
}

func isHealthPollLine(line string) bool {
	return strings.Contains(line, "GET /gateway/health -> 200")
}

func truncateText(value string, limit int) string {
	if limit <= 0 {
		return ""
	}
	if lipgloss.Width(value) <= limit {
		return value
	}
	if limit <= 3 {
		return strings.Repeat(".", limit)
	}
	runes := []rune(value)
	for len(runes) > 0 && lipgloss.Width(string(runes))+3 > limit {
		runes = runes[:len(runes)-1]
	}
	return string(runes) + "..."
}

func max(a int, b int) int {
	if a > b {
		return a
	}
	return b
}
