import { Button } from "@/shared/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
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
  activityTitle,
  activityTypeLabel,
  formatActivityDuration,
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
    const graph = withMikiAgentLayer(Object.values(state.nodes), Object.values(state.edges), 0, false)
    const nodes = graph.nodes
    const edges = graph.edges
    const key = `${nodes
      .map((node) => `${node.id}:${node.uiState}:${node.hasManualPosition ? `${node.position?.x ?? 0},${node.position?.y ?? 0}` : "auto"}`)
      .join("|")}#${edges.map((edge) => `${edge.id}:${edge.source}:${edge.target}`).join("|")}`
    return { key, nodes, edges }
  },
  (previous, next) => previous.key === next.key,
)

function CanvasInner() {
  const state = useAtomValue(monitorAtom)
  const { fitView } = useReactFlow()
  const hasFitOnce = useRef(false)
  const previousNodeCount = useRef(0)
  const fitViewTimer = useRef<number | undefined>(undefined)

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
      if (fitViewTimer.current !== undefined) window.clearTimeout(fitViewTimer.current)
      fitViewTimer.current = window.setTimeout(() => {
        fitViewTimer.current = undefined
        fitView({ padding: 0.35, duration: 120, maxZoom: 1.1 })
      }, 140)
    }
  }, [fitView, nodes.length])

  useEffect(() => () => {
    if (fitViewTimer.current !== undefined) window.clearTimeout(fitViewTimer.current)
  }, [])

  const handleNodeDoubleClick: NodeMouseHandler = (event, node) => {
    event.stopPropagation()
    if (node.id === MIKI_AGENT_NODE_ID) return
    toggleNodeUIState(node.id)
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

function MonitorWorkspace() {
  const state = useAtomValue(monitorAtom)
  const { t } = useTranslation()
  const [nextBefore, setNextBefore] = useState<MonitorHistoryCursor | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)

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
      } catch {
        // Keep local fallback when Gateway history is unavailable.
      }
    }
    void hydrate()
    return () => { cancelled = true }
  }, [])

  const loadOlderHistory = async () => {
    if (nextBefore === null || loadingOlder) return
    setLoadingOlder(true)
    try {
      const snapshot = await fetchMonitorHistory(nextBefore, true)
      hydrateMonitorHistory(snapshot, true)
      setNextBefore(snapshot.next_before)
    } catch {
      // Ignore transient fetch errors on older history load.
    } finally {
      setLoadingOlder(false)
    }
  }

  const [nodeSearch, setNodeSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<"all" | "running" | "completed" | "failed" | "needs_review">("all")
  const [typeFilter, setTypeFilter] = useState<string>("all")
  const [showNodeList, setShowNodeList] = useState(false)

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
        if (statusFilter === "needs_review" && n.status !== "needs_review") return false
      }
      if (typeFilter !== "all" && n.type !== typeFilter) return false
      if (q) {
        const hay = `${n.displayName ?? ""} ${n.label} ${n.toolName ?? ""} ${n.type} ${n.runId}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [allNodes, nodeSearch, statusFilter, typeFilter])

  return (
    <div className="flex h-full min-h-0 flex-col" data-miki-page-shell="monitor">
      <PageHeader title={t("navigation.monitor", { defaultValue: "Agent Monitor" })} titleLevel={1} />
      <div className="border-border/50 bg-muted/15 flex flex-wrap items-center gap-1.5 border-b px-4 py-1.5 text-[11px]">
        <input
          type="search"
          value={nodeSearch}
          onChange={(e) => setNodeSearch(e.target.value)}
          placeholder={t("pages.monitor.searchNodes", { defaultValue: "Search nodes, tools, runs…" })}
          className="border-border/50 bg-transparent text-foreground placeholder:text-muted-foreground h-7 min-h-0! w-full sm:w-48 rounded-md border px-2.5 text-[11px] shadow-none outline-none focus-visible:border-ring"
        />
        <Select
          value={statusFilter}
          onValueChange={(value) => setStatusFilter(value as "all" | "running" | "completed" | "failed" | "needs_review")}
        >
          <SelectTrigger
            size="sm"
            aria-label="Filter by status"
            className="border-border/50 bg-transparent text-foreground hover:bg-muted/50 data-[size=sm]:h-7 min-h-0 rounded-md px-2.5 text-[11px] font-normal shadow-none"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses ({allNodes.length})</SelectItem>
            <SelectItem value="running">Active / Running</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
            <SelectItem value="needs_review">Needs review</SelectItem>
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger
            size="sm"
            aria-label="Filter by node type"
            className="border-border/50 bg-transparent text-foreground hover:bg-muted/50 data-[size=sm]:h-7 min-h-0 rounded-md px-2.5 text-[11px] font-normal shadow-none"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types ({availableTypes.length})</SelectItem>
            {availableTypes.map((tp) => (
              <SelectItem key={tp} value={tp}>{activityTypeLabel(tp)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
          {nextBefore !== null && (
            <Button
              size="xs"
              variant="ghost"
              disabled={loadingOlder}
              className="text-muted-foreground hover:text-foreground h-7 rounded-md px-2 text-[11px] font-normal"
              onClick={() => void loadOlderHistory()}
            >
              {loadingOlder
                ? t("pages.monitor.historyLoadingOlder", { defaultValue: "Loading…" })
                : t("pages.monitor.loadOlder", { defaultValue: "Load older history" })}
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground hover:text-foreground h-7 rounded-md px-2.5 text-[11px] font-normal"
            onClick={() => setShowNodeList((v) => !v)}
          >
            {showNodeList ? "Hide node list" : `Show node list (${filteredNodes.length})`}
          </Button>
        </div>
      </div>
    <div className="bg-background relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-miki-page="monitor">
      <div className="relative min-h-0 flex-1">
        <ReactFlowProvider>
          <CanvasInner />
        </ReactFlowProvider>
        {filteredNodes.length === 0 && (
          <div className="text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm">
            {t("pages.monitor.emptyCanvas", { defaultValue: "Nothing to show yet. Runs and tool calls appear here." })}
          </div>
        )}
      </div>
      {showNodeList && (
        <div className="border-border/70 bg-card/60 max-h-[40svh] min-h-24 sm:max-h-56 overflow-x-auto overflow-y-auto border-t">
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
