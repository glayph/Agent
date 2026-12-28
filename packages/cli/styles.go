package main

import "github.com/charmbracelet/lipgloss"

var (
	// Adaptive minimal palette — calm and legible on both dark and light terminals.
	colorInk         = lipgloss.AdaptiveColor{Light: "#1F2328", Dark: "#E6EDF3"}
	colorMuted       = lipgloss.AdaptiveColor{Light: "#656D76", Dark: "#7D8590"}
	colorBlue        = lipgloss.AdaptiveColor{Light: "#0969DA", Dark: "#58A6FF"}
	colorGreen       = lipgloss.AdaptiveColor{Light: "#1A7F37", Dark: "#3FB950"}
	colorYellow      = lipgloss.AdaptiveColor{Light: "#9A6700", Dark: "#D29922"}
	colorRed         = lipgloss.AdaptiveColor{Light: "#CF222E", Dark: "#F85149"}
	colorBorder      = lipgloss.AdaptiveColor{Light: "#D0D7DE", Dark: "#30363D"}
	colorBorderFocus = lipgloss.AdaptiveColor{Light: "#0969DA", Dark: "#58A6FF"}
	colorSelectedBg  = lipgloss.AdaptiveColor{Light: "#EBF4FF", Dark: "#162436"}
	colorBarBg       = lipgloss.AdaptiveColor{Light: "#F6F8FA", Dark: "#161B22"}

	// Slim borderless chrome bars.
	headerBarStyle = lipgloss.NewStyle().
			Foreground(colorInk).
			Background(colorBarBg).
			Padding(0, 1)

	footerBarStyle = lipgloss.NewStyle().
			Foreground(colorMuted).
			Background(colorBarBg).
			Padding(0, 1)

	brandStyle = lipgloss.NewStyle().
			Foreground(colorBlue).
			Bold(true)

	breadcrumbStyle = lipgloss.NewStyle().
			Foreground(colorMuted)

	// Compact split panes — single border, tight padding(0, 1).
	paneStyle = lipgloss.NewStyle().
			Border(lipgloss.RoundedBorder()).
			BorderForeground(colorBorder).
			Padding(0, 1)

	paneFocusedStyle = lipgloss.NewStyle().
				Border(lipgloss.RoundedBorder()).
				BorderForeground(colorBorderFocus).
				Padding(0, 1)

	paneTitleStyle = lipgloss.NewStyle().
			Foreground(colorMuted).
			Bold(false)

	paneTitleFocusedStyle = lipgloss.NewStyle().
				Foreground(colorBlue).
				Bold(true)

	sectionLabelStyle = lipgloss.NewStyle().
				Foreground(colorMuted)

	// Single-line menu rows — no per-item borders.
	menuRowStyle = lipgloss.NewStyle().
			Foreground(colorInk)

	menuRowDimStyle = lipgloss.NewStyle().
			Foreground(colorMuted)

	menuRowSelectedStyle = lipgloss.NewStyle().
				Foreground(colorInk).
				Background(colorSelectedBg).
				Bold(true)

	menuRowSelectedUnfocusedStyle = lipgloss.NewStyle().
					Foreground(colorBlue).
					Bold(false)

	menuKeyStyle = lipgloss.NewStyle().
			Foreground(colorMuted)

	menuKeySelectedStyle = lipgloss.NewStyle().
				Foreground(colorBlue).
				Background(colorSelectedBg).
				Bold(true)

	labelStyle = lipgloss.NewStyle().
			Foreground(colorInk).
			Bold(true)

	descStyle = lipgloss.NewStyle().
			Foreground(colorMuted)

	keyHintStyle = lipgloss.NewStyle().
			Foreground(colorBlue)

	errorTextStyle = lipgloss.NewStyle().
			Foreground(colorRed).
			Bold(true)

	warnTextStyle = lipgloss.NewStyle().
			Foreground(colorYellow)

	successTextStyle = lipgloss.NewStyle().
				Foreground(colorGreen)

	// Structured log styles.
	logTimeStyle = lipgloss.NewStyle().
			Foreground(colorMuted)

	logBodyStyle = lipgloss.NewStyle().
			Foreground(colorInk)

	logHealthStyle = lipgloss.NewStyle().
			Foreground(colorMuted)

	logTagErrStyle = lipgloss.NewStyle().
			Foreground(colorRed).
			Bold(true)

	logTagWarnStyle = lipgloss.NewStyle().
			Foreground(colorYellow).
			Bold(true)

	logTagOkStyle = lipgloss.NewStyle().
			Foreground(colorGreen).
			Bold(true)

	logTagInfoStyle = lipgloss.NewStyle().
			Foreground(colorBlue)

	logTagDebugStyle = lipgloss.NewStyle().
				Foreground(colorMuted)
)

func statusColor(state RuntimeState) lipgloss.TerminalColor {
	switch state {
	case stateRunning:
		return colorGreen
	case stateStarting, stateRestarting:
		return colorYellow
	case stateError:
		return colorRed
	default:
		return colorMuted
	}
}
