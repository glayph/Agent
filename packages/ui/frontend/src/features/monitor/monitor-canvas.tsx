import {
  IconActivity,
  IconAlertTriangle,
  IconCheck,
  IconClock,
  IconExternalLink,
  IconInfoCircle,
  IconLoader2,
  IconRefresh,
  IconX,
} from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import { Button } from "@/shared/ui/button"
import { PageHeader } from "@/app/layout/page-header"
import {
  Background,
  BackgroundVariant,
  Controls,
  type EdgeMouseHandler,
  type EdgeTypes,
  type NodeMouseHandler,
  type NodeTypes,
  type OnNodeDrag,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import { useAtomValue } from "jotai"
import { selectAtom } from "jotai/utils"
import { useTranslation } from "react-i18next"
import { useEffect, useMemo, useRef, useState } from "react"

import {
  activityStatusLabel,
  activitySummary,
  activityTitle,
  activityTypeLabel,
  formatActivityDuration,
  formatActivityTime,
} from "@/features/monitor/activity-copy"
import { AgentNode } from "@/features/monitor/agent-node"
import { FlowEdge } from "@/features/monitor/flow-edge"
import {
  computeLayout,
  toReactFlowEdges,
  toReactFlowNodes,
} from "@/features/monitor/layout"
import { MIKI_AGENT_NODE_ID, withMikiAgentLayer } from "@/features/monitor/miki-agent-layer"
import "@/features/monitor/monitor.css"
import {
  type MonitorNode,
  type MonitorRun,
  type MonitorState,
  monitorAtom,
  selectMonitorNode,
  setNodePosition,
  toggleNodeUIState,
  hydrateMonitorHistory,
} from "@/features/monitor/store"
import { cn } from "@/lib/utils"
import { fetchMonitorHistory, importLocalMonitorHistory, type MonitorHistoryCursor } from "@/features/monitor/history-api"

const nodeTypes: NodeTypes = { agentNode: AgentNode }
const edgeTypes: EdgeTypes = { flowEdge: FlowEdge }

type MonitorLayoutSnapshot = {
  key: string
  nodes: MonitorNode[]
  edges: MonitorState["edges"][string][]
}

/** Keep layout inputs stable across status/output-only updates so Dagre runs only for geometry changes. */
const monitorLayoutAtom = selectAtom(
  monitorAtom,
  (state): MonitorLayoutSnapshot => {
    const graph = withMikiAgentLayer(Object.values(state.nodes), Object.values(state.edges), Date.now(), true)
    const nodes = graph.nodes
    const edges = graph.edges
    const key = `${nodes
      .map((node) => `${node.id}:${node.uiState}:${node.hasManualPosition ? `${node.position?.x ?? 0},${node.position?.y ?? 0}` : "auto"}`)
      .join("|")}#${edges.map((edge) => `${edge.id}:${edge.source}:${edge.target}`).join("|")}`
    return { key, nodes, edges }
  },
  (previous, next) => previous.key === next.key,
)

function stringifyInspectorValue(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function StatusGlyph({ node }: { node: MonitorNode }) {
  if (node.status === "running" || node.status === "retrying") {
    return <IconLoader2 className="text-primary size-4 animate-spin" />
  }
  if (node.status === "failed") {
    return <IconAlertTriangle className="text-destructive size-4" />
  }
  return <IconCheck className="text-success size-4" />
}

function CanvasInner({ selectedNodeId }: { selectedNodeId?: string }) {
  const state = useAtomValue(monitorAtom)
  const { fitView } = useReactFlow()
  const hasFitOnce = useRef(false)
  const previousNodeCount = useRef(0)

  const graph = useMemo(
    () => withMikiAgentLayer(Object.values(state.nodes), Object.values(state.edges)),
    [state.nodes, state.edges],
  )
  // `selectAtom` preserves this geometry-only snapshot when live status/output
  // events arrive, so rendering never mutates or reads refs during render and
  // Dagre only runs when topology, node size, or manual positions change.
  const layoutInput = useAtomValue(monitorLayoutAtom)
  const positions = useMemo(() => {
    const positioned = computeLayout(layoutInput.nodes, layoutInput.edges).nodes
    return new Map(positioned.flatMap((node) => node.position ? [[node.id, node.position] as const] : []))
  }, [layoutInput])
  const nodes = toReactFlowNodes(graph.nodes.map((node) => ({
    ...node,
    position: node.hasManualPosition && node.position ? node.position : positions.get(node.id),
  }))).map((node) => ({
    ...node,
    selected: node.id === selectedNodeId,
    draggable: node.id !== MIKI_AGENT_NODE_ID,
    selectable: node.id !== MIKI_AGENT_NODE_ID,
  }))
  const edges = toReactFlowEdges(graph.edges)

  useEffect(() => {
    if (nodes.length === 0) return
    const grew = nodes.length > previousNodeCount.current
    previousNodeCount.current = nodes.length
    if (!hasFitOnce.current || grew) {
      hasFitOnce.current = true
      const id = window.setTimeout(() => {
        fitView({ padding: 0.35, duration: 120, maxZoom: 1.1 })
      }, 50)
      return () => window.clearTimeout(id)
    }
  }, [fitView, nodes.length])

  const handleNodeDoubleClick: NodeMouseHandler = (event, node) => {
    event.stopPropagation()
    if (node.id === MIKI_AGENT_NODE_ID) return
    toggleNodeUIState(node.id)
  }

  const handleNodeClick: NodeMouseHandler = (event, node) => {
    event.stopPropagation()
    if (node.id === MIKI_AGENT_NODE_ID) return
    selectMonitorNode(node.id)
  }

  const handleNodeDragStop: OnNodeDrag = (_event, node) => {
    setNodePosition(node.id, node.position)
  }

  const handleEdgeClick: EdgeMouseHandler = (event, edge) => {
    event.stopPropagation()
    const targetNode = state.nodes[edge.target] ?? state.nodes[edge.source]
    if (targetNode) selectMonitorNode(targetNode.id)
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodeClick={handleNodeClick}
      onNodeDoubleClick={handleNodeDoubleClick}
      onEdgeClick={handleEdgeClick}
      onPaneClick={() => selectMonitorNode(undefined)}
      onNodeDragStop={handleNodeDragStop}
      proOptions={{ hideAttribution: true }}
      minZoom={0.15}
      maxZoom={2}
      defaultEdgeOptions={{ type: "flowEdge" }}
      panOnScroll
      selectionOnDrag={false}
      className="agent-monitor-flow"
    >
      <Background
        variant={BackgroundVariant.Dots}
        gap={28}
        size={1}
        color="var(--md-sys-color-outline-variant)"
      />
      <Controls showInteractive={false} position="bottom-right" />
    </ReactFlow>
  )
}

function ActivityInspector({
  node,
  run,
}: {
  node: MonitorNode
  run?: MonitorRun
}) {
  const { t } = useTranslation()
  const input = stringifyInspectorValue(node.input)
  const action = stringifyInspectorValue(node.action)
  const result = stringifyInspectorValue(node.resultMessage)
  const output = stringifyInspectorValue(node.outputPreview)

  return (
    <aside
      aria-label={t("pages.monitor.inspector", { defaultValue: "Live activity inspector" })}
      className="border-primary/25 bg-card/95 text-card-foreground shadow-primary/10 pointer-events-auto absolute top-4 right-4 z-20 flex max-h-[calc(100%-2rem)] w-[min(390px,calc(100%-2rem))] flex-col overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-xl"
    >
      <div className="border-border/70 bg-primary/[0.06] flex items-start gap-3 border-b px-4 py-3.5">
        <div className="border-primary/25 bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-xl border">
          <IconActivity className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-primary flex items-center gap-2 text-[10px] font-semibold tracking-[0.16em] uppercase">
            <span>{t("pages.monitor.liveInspector", { defaultValue: "Live inspector" })}</span>
            <span className="bg-primary size-1 rounded-full" />
            <span>{activityTypeLabel(node.type)}</span>
          </div>
          <h2
            className="mt-1 truncate text-[15px] font-semibold"
            title={activityTitle(node)}
          >
            {activityTitle(node)}
          </h2>
          <p className="text-muted-foreground mt-1 text-[11px] leading-4">
            {activitySummary(node)}
          </p>
        </div>
        <button
          type="button"
          aria-label={t("pages.monitor.closeInspector", { defaultValue: "Close activity inspector" })}
          onClick={() => selectMonitorNode(undefined)}
          className="border-border/70 text-muted-foreground hover:border-primary/35 hover:bg-primary/10 hover:text-foreground focus-visible:ring-ring inline-flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:ring-2 focus-visible:outline-none"
        >
          <IconX className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="border-border/60 bg-muted/35 rounded-xl border px-3 py-2.5">
            <div className="text-muted-foreground">{t("pages.monitor.status", { defaultValue: "Status" })}</div>
            <div className="mt-1 flex items-center gap-2 font-medium">
              <StatusGlyph node={node} />
              <span>{activityStatusLabel(node.status)}</span>
            </div>
          </div>
          <div className="border-border/60 bg-muted/35 rounded-xl border px-3 py-2.5">
            <div className="text-muted-foreground">{t("pages.monitor.duration", { defaultValue: "Duration" })}</div>
            <div className="mt-1 flex items-center gap-1.5 font-medium">
              <IconClock className="text-primary size-3.5" />
              {formatActivityDuration(node.durationMs)}
            </div>
          </div>
          <div className="border-border/60 bg-muted/35 rounded-xl border px-3 py-2.5">
            <div className="text-muted-foreground">{t("pages.monitor.started", { defaultValue: "Started" })}</div>
            <div className="mt-1 font-medium">
              {formatActivityTime(node.createdAt) || "—"}
            </div>
          </div>
          <div className="border-border/60 bg-muted/35 rounded-xl border px-3 py-2.5">
            <div className="text-muted-foreground">{t("pages.monitor.plannerLevel", { defaultValue: "Planner level" })}</div>
            <div className="mt-1 font-medium">{node.level + 1}</div>
          </div>
        </div>
        {node.effectConfirmed !== undefined && (
          <div className={cn(
            "mt-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-[11px] font-medium",
            node.effectConfirmed
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
              : "border-amber-500/30 bg-amber-500/10 text-amber-500",
          )}>
            {node.effectConfirmed ? <IconCheck className="size-3.5" /> : <IconAlertTriangle className="size-3.5" />}
            {node.effectConfirmed
              ? t("pages.monitor.effectVerified", { defaultValue: "Execution effect verified" })
              : t("pages.monitor.effectUnconfirmed", { defaultValue: "Finished without confirmed effect" })}
          </div>
        )}

        {node.parallel && (
          <div className="border-primary/20 bg-primary/[0.07] text-primary mt-3 flex items-center gap-2 rounded-xl border px-3 py-2.5 text-[11px]">
            <IconRefresh className="size-3.5" />
            {t("pages.monitor.parallel", { defaultValue: "Running in parallel with sibling activities" })}
          </div>
        )}

        <div className="mt-4 space-y-3">
          {action && <InspectorBlock label={t("pages.monitor.action", { defaultValue: "Action" })} value={action} />}
          {input && <InspectorBlock label={t("pages.monitor.input", { defaultValue: "Input" })} value={input} code />}
          {result && <InspectorBlock label={t("pages.monitor.result", { defaultValue: "Result" })} value={result} />}
          {output && (
            <InspectorBlock label={t("pages.monitor.outputPreview", { defaultValue: "Output preview" })} value={output} code />
          )}
          {node.error && (
            <InspectorBlock label={t("pages.monitor.error", { defaultValue: "Error" })} value={node.error} tone="danger" />
          )}
          {!action && !input && !result && !output && !node.error && (
            <div className="border-border/70 text-muted-foreground flex items-start gap-2 rounded-xl border border-dashed px-3 py-3 text-[11px] leading-5">
              <IconInfoCircle className="text-primary mt-0.5 size-3.5 shrink-0" />
              {t("pages.monitor.detailPending", { defaultValue: "Activity details will appear here as Miki receives execution events." })}
            </div>
          )}
        </div>

        <div className="border-border/60 text-muted-foreground mt-4 space-y-2 border-t pt-3 text-[11px]">
          <div className="flex items-center justify-between gap-3">
            <span>{t("pages.monitor.run", { defaultValue: "Run" })}</span>
            <span className="truncate font-mono" title={run?.id}>
              {run?.id?.slice(0, 18) || "—"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span>{t("pages.monitor.node", { defaultValue: "Node" })}</span>
            <span className="truncate font-mono" title={node.id}>
              {node.id.slice(-18)}
            </span>
          </div>
          {node.attempt !== undefined && (
            <div className="flex items-center justify-between gap-3">
              <span>{t("pages.monitor.attempt", { defaultValue: "Attempt" })}</span>
              <span className="font-mono">{node.attempt}</span>
            </div>
          )}
        </div>
      </div>

      <Link
        to="/"
        onClick={() => selectMonitorNode(undefined)}
        className="border-border/70 text-muted-foreground hover:border-primary/35 hover:bg-primary/[0.07] hover:text-foreground m-3 inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-[12px] font-medium transition-colors"
      >
        <IconExternalLink className="size-3.5" />
        {t("pages.monitor.openConversation", { defaultValue: "Open conversation" })}
      </Link>
    </aside>
  )
}

function InspectorBlock({
  label,
  value,
  code = false,
  tone = "default",
}: {
  label: string
  value: string
  code?: boolean
  tone?: "default" | "danger"
}) {
  return (
    <section
      className={cn(
        "rounded-xl border px-3 py-2.5",
        tone === "danger"
          ? "border-destructive/25 bg-destructive/[0.07]"
          : "border-border/60 bg-muted/25",
      )}
    >
      <div
        className={cn(
          "text-[10px] font-semibold tracking-[0.14em] uppercase",
          tone === "danger" ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {label}
      </div>
      {code ? (
        <pre className="text-foreground/75 mt-2 max-h-36 overflow-auto font-mono text-[10px] leading-4 break-words whitespace-pre-wrap">
          {value}
        </pre>
      ) : (
        <p className="text-foreground/75 mt-1.5 text-[11px] leading-5 break-words whitespace-pre-wrap">
          {value}
        </p>
      )}
    </section>
  )
}

function MonitorHistoryStatusBar({
  source,
  loadingOlder,
  hasOlder,
  error,
  onLoadOlder,
}: {
  source: "loading" | "server" | "offline"
  loadingOlder: boolean
  hasOlder: boolean
  error?: string
  onLoadOlder: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5 text-[11px]">
      <div className="min-w-0">
        <span>{t("pages.monitor.historyInfo", { defaultValue: "Run and node metadata is shared through the local Gateway; sensitive inputs and outputs are not saved." })}</span>
        {source === "offline" && <span> · {t("pages.monitor.historyOffline", { defaultValue: "Gateway history is unavailable; showing local fallback." })}</span>}
        {source === "loading" && <span> · {t("pages.monitor.historyLoading", { defaultValue: "Syncing history…" })}</span>}
        {error && <span role="alert" className="text-destructive"> · {error}</span>}
      </div>
      {hasOlder && <Button size="sm" variant="outline" disabled={loadingOlder} onClick={onLoadOlder}>
        {loadingOlder ? t("pages.monitor.historyLoadingOlder", { defaultValue: "Loading…" }) : t("pages.monitor.loadOlder", { defaultValue: "Load older history" })}
      </Button>}
    </div>
  )
}

function MonitorWorkspace() {
  const state = useAtomValue(monitorAtom)
  const { t } = useTranslation()
  const [historySource, setHistorySource] = useState<"loading" | "server" | "offline">("loading")
  const [nextBefore, setNextBefore] = useState<MonitorHistoryCursor | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [historyError, setHistoryError] = useState<string>()

  useEffect(() => {
    let cancelled = false
    const hydrate = async () => {
      try {
        // Import old metadata once. Never delete the local fallback unless the API confirms the import.
        const localHistory = window.localStorage.getItem("miki.monitor.history.v1")
        if (localHistory && !window.localStorage.getItem("miki.monitor.history.migrated.v1")) {
          const importId = window.localStorage.getItem("miki.monitor.history.import-id.v1") || crypto.randomUUID()
          window.localStorage.setItem("miki.monitor.history.import-id.v1", importId)
          try {
            await importLocalMonitorHistory(JSON.parse(localHistory) as unknown, importId)
            window.localStorage.setItem("miki.monitor.history.migrated.v1", "1")
          } catch {
            // Keep local fallback intact; a later mount retries the idempotent migration.
          }
        }
        const snapshot = await fetchMonitorHistory(undefined, true)
        if (cancelled) return
        hydrateMonitorHistory(snapshot, true)
        setNextBefore(snapshot.next_before)
        setHistorySource("server")
      } catch {
        if (!cancelled) setHistorySource("offline")
      }
    }
    void hydrate()
    return () => { cancelled = true }
  }, [])

  const loadOlderHistory = async () => {
    if (nextBefore === null || loadingOlder) return
    setLoadingOlder(true)
    setHistoryError(undefined)
    try {
      const snapshot = await fetchMonitorHistory(nextBefore, true)
      hydrateMonitorHistory(snapshot, true)
      setNextBefore(snapshot.next_before)
      setHistorySource("server")
    } catch {
      setHistoryError(t("pages.monitor.historyOlderFailed", { defaultValue: "Could not load older history. Try again." }))
    } finally {
      setLoadingOlder(false)
    }
  }

  const runs = useMemo(
    () => Object.values(state.runs).sort((a, b) => b.startedAt - a.startedAt),
    [state.runs],
  )
  const selectedRun = state.selectedRunId
    ? runs.find((run) => run.id === state.selectedRunId)
    : runs[0]
  const [nodeSearch, setNodeSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<"all" | "running" | "completed" | "failed">("all")
  const [typeFilter, setTypeFilter] = useState<string>("all")
  const [showNodeList, setShowNodeList] = useState(true)

  const allNodes = useMemo(
    () => Object.values(state.nodes).sort((a, b) => b.updatedAt - a.updatedAt),
    [state.nodes],
  )
  const availableTypes = useMemo(
    () => [...new Set(allNodes.map((n) => n.type))].sort(),
    [allNodes],
  )
  const filteredNodes = useMemo(() => {
    const q = nodeSearch.trim().toLowerCase()
    return allNodes.filter((n) => {
      if (statusFilter !== "all") {
        if (statusFilter === "running" && !["running", "pending", "retrying"].includes(n.status)) return false
        if (statusFilter === "completed" && n.status !== "completed") return false
        if (statusFilter === "failed" && n.status !== "failed") return false
      }
      if (typeFilter !== "all" && n.type !== typeFilter) return false
      if (q) {
        const hay = `${n.displayName ?? ""} ${n.label} ${n.toolName ?? ""} ${n.type} ${n.runId}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [allNodes, nodeSearch, statusFilter, typeFilter])

  const selectedNode = state.selectedNodeId
    ? state.nodes[state.selectedNodeId]
    : undefined
  return (
    <div className="flex h-full min-h-0 flex-col" data-miki-page-shell="monitor">
      <PageHeader title={t("navigation.monitor", { defaultValue: "Agent Monitor" })} titleLevel={1} />
      <MonitorHistoryStatusBar source={historySource} loadingOlder={loadingOlder} hasOlder={nextBefore !== null} error={historyError} onLoadOlder={() => void loadOlderHistory()} />
      <div className="border-border/60 bg-muted/20 flex flex-wrap items-center gap-2 border-b px-4 py-2 text-[11px]">
        <input
          type="search"
          value={nodeSearch}
          onChange={(e) => setNodeSearch(e.target.value)}
          placeholder={t("pages.monitor.searchNodes", { defaultValue: "Search nodes, tools, runs…" })}
          className="border-border/70 bg-background text-foreground placeholder:text-muted-foreground h-7 w-48 rounded-md border px-2 text-[11px] outline-none"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "all" | "running" | "completed" | "failed")}
          aria-label="Filter by status"
          className="border-border/70 bg-background text-foreground h-7 rounded-md border px-2 text-[11px]"
        >
          <option value="all">All statuses ({allNodes.length})</option>
          <option value="running">Active / Running</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
        </select>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="Filter by node type"
          className="border-border/70 bg-background text-foreground h-7 rounded-md border px-2 text-[11px]"
        >
          <option value="all">All types ({availableTypes.length})</option>
          {availableTypes.map((tp) => (
            <option key={tp} value={tp}>{activityTypeLabel(tp)}</option>
          ))}
        </select>
        <Button size="sm" variant="outline" className="ml-auto h-7 text-[11px]" onClick={() => setShowNodeList((v) => !v)}>
          {showNodeList ? "Hide node list" : `Show node list (${filteredNodes.length})`}
        </Button>
      </div>
    <div className="bg-background relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-miki-page="monitor">
      <div className="relative min-h-0 flex-1">
        <ReactFlowProvider>
          <CanvasInner selectedNodeId={state.selectedNodeId} />
        </ReactFlowProvider>
        {selectedNode && (
          <ActivityInspector node={selectedNode} run={selectedRun} />
        )}
      </div>
      {showNodeList && (
        <div className="border-border/70 bg-card/60 max-h-56 min-h-32 overflow-y-auto border-t">
          <table className="w-full text-left text-[11px]">
            <thead className="bg-muted/60 text-muted-foreground sticky top-0 text-[10px] uppercase">
              <tr>
                <th className="px-3 py-1.5">Node</th>
                <th className="px-3 py-1.5">Type</th>
                <th className="px-3 py-1.5">Status</th>
                <th className="px-3 py-1.5">Duration</th>
                <th className="px-3 py-1.5">Run</th>
              </tr>
            </thead>
            <tbody className="divide-border/40 divide-y">
              {filteredNodes.slice(0, 100).map((n) => (
                <tr
                  key={n.id}
                  onClick={() => selectMonitorNode(n.id)}
                  className={cn(
                    "hover:bg-accent/50 cursor-pointer transition-colors",
                    state.selectedNodeId === n.id && "bg-accent/70",
                  )}
                >
                  <td className="max-w-[220px] truncate px-3 py-1.5 font-medium">{n.displayName || activityTitle(n)}</td>
                  <td className="px-3 py-1.5">{activityTypeLabel(n.type)}</td>
                  <td className="px-3 py-1.5">{activityStatusLabel(n.status)}</td>
                  <td className="px-3 py-1.5 font-mono">{formatActivityDuration(n.durationMs)}</td>
                  <td className="text-muted-foreground max-w-[140px] truncate px-3 py-1.5 font-mono">{n.runId}</td>
                </tr>
              ))}
              {filteredNodes.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-muted-foreground px-3 py-4 text-center">
                    No matching nodes found yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
    </div>
  )
}

/**
 * The live monitoring workspace. The graph is driven exclusively by node.*
 * websocket events, while the canvas keeps the conversation surface available
 * and opens details only when a specific activity is selected.
 */
export function MonitorCanvas() {
  return <MonitorWorkspace />
}
