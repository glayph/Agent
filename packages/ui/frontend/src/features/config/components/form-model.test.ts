import { describe, expect, it } from "vitest"

import {
  buildFormFromConfig,
  parseCIDRText,
  parseFloatField,
  parseIntField,
  parseJSONObjectField,
  parseMultilineList,
  parseOptionalPositiveIntField,
} from "./form-model"

describe("config page form model", () => {
  it("builds form state from runtime config without losing nested settings", () => {
    const form = buildFormFromConfig({
      agents: {
        defaults: {
          workspace: "D:/work",
          restrict_to_workspace: false,
          max_completion_tokens: 64000,
          turn_profile: {
            enabled: true,
            history: { mode: "off" },
            skills: { mode: "custom", allow: ["browser", "openai-docs"] },
            tools: { mode: "custom", allow: ["shell_execute"] },
          },
        },
      },
      agent: {
        pre_action_double_check: false,
        security: {
          bypass_restrictions: true,
        },
      },
      tools: {
        exec: {
          enabled: false,
          allow_remote: true,
          timeout_seconds: 45,
        },
        mcp: {
          enabled: true,
          discovery: {
            enabled: true,
            ttl_minutes: 15,
            max_search_results: 12,
            use_bm25: false,
            use_regex: true,
          },
          servers: {
            docs: {
              type: "http",
              url: "http://127.0.0.1:3000/mcp",
              headers: { Authorization: "Bearer token" },
            },
          },
        },
      },
      heartbeat: { proactive: { enabled: false, decision_interval_seconds: 1800 } },
    })

    expect(form.workspace).toBe("D:/work")
    expect(form.restrictToWorkspace).toBe(false)
    expect(form.bypassRestrictions).toBe(true)
    expect(form.preActionDoubleCheck).toBe(false)
    expect(form.maxCompletionTokens).toBe("64000")
    expect(form.contextWindow).toBe("")
    expect(form.heartbeatEnabled).toBe(false)
    expect(form.heartbeatInterval).toBe("1800")
    expect(form.turnProfile).toMatchObject({
      enabled: true,
      historyMode: "off",
      skillsMode: "custom",
      skillsAllowText: "browser\nopenai-docs",
      toolsMode: "custom",
      toolsAllowText: "shell_execute",
    })
    expect(form.mcpServers).toHaveLength(1)
    expect(form.mcpServers[0]).toMatchObject({
      name: "docs",
      enabled: true,
      type: "http",
      url: "http://127.0.0.1:3000/mcp",
      headersText: JSON.stringify({ Authorization: "Bearer token" }, null, 2),
    })
  })

  it("uses the bounded 60-second ambient decision interval when no value is configured", () => {
    expect(buildFormFromConfig({}).heartbeatInterval).toBe("60")
    expect(buildFormFromConfig({ heartbeat: { proactive: { decision_interval_seconds: 15 } } }).heartbeatInterval).toBe("15")
  })

  it("maps the second pre-action verification switch while keeping one check as the default", () => {
    const defaultForm = buildFormFromConfig({})
    const enabledForm = buildFormFromConfig({ agent: { pre_action_double_check: true } })
    const disabledForm = buildFormFromConfig({ agent: { pre_action_double_check: false } })

    expect(defaultForm.preActionDoubleCheck).toBe(false)
    expect(enabledForm.preActionDoubleCheck).toBe(true)
    expect(disabledForm.preActionDoubleCheck).toBe(false)
  })

  it("treats a zero context window as the default unset value", () => {
    const defaultForm = buildFormFromConfig({
      agents: { defaults: { context_window: 0 } },
    })
    expect(defaultForm.preActionDoubleCheck).toBe(false)
    const customForm = buildFormFromConfig({
      agents: { defaults: { context_window: 131072 } },
    })

    expect(defaultForm.contextWindow).toBe("")
    expect(customForm.contextWindow).toBe("131072")
  })

  it("falls back to the runtime workspace when defaults do not contain a path", () => {
    const form = buildFormFromConfig({ workspace: "/runtime/workspace" })

    expect(form.workspace).toBe("/runtime/workspace")
  })

  it("parses and rejects config field inputs with actionable errors", () => {
    expect(parseIntField("12", "Port", { min: 1, max: 65535 })).toBe(12)
    expect(() => parseIntField("12.5", "Port")).toThrow(
      "Port must be an integer.",
    )
    expect(parseFloatField("0.75", "Ratio", { min: 0, max: 1 })).toBe(0.75)
    expect(() => parseFloatField("two", "Ratio")).toThrow(
      "Ratio must be a number.",
    )
    expect(parseCIDRText("127.0.0.1/32, 10.0.0.0/8\n")).toEqual([
      "127.0.0.1/32",
      "10.0.0.0/8",
    ])
    expect(parseMultilineList("alpha\n\n beta ")).toEqual(["alpha", "beta"])
    expect(parseJSONObjectField('{"A":"B"}', "Headers")).toEqual({ A: "B" })
    expect(() => parseJSONObjectField('{"A":1}', "Headers")).toThrow(
      "Headers.A must be a string.",
    )
  })

  it("parses optional positive integer fields without rejecting default zero", () => {
    expect(parseOptionalPositiveIntField("", "Context window")).toBeUndefined()
    expect(parseOptionalPositiveIntField("0", "Context window")).toBeUndefined()
    expect(parseOptionalPositiveIntField(" 4096 ", "Context window")).toBe(4096)
    expect(() => parseOptionalPositiveIntField("-1", "Context window")).toThrow(
      "Context window must be >= 1.",
    )
  })
})
