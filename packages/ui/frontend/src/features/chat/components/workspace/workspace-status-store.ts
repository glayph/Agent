import { atom } from "jotai"

import type { WorkspaceStatusPill } from "./types"

export interface WorkspaceTopBarStatus {
  statuses: WorkspaceStatusPill[]
  isWorking: boolean
  workingLabel: string
  onWorkingClick?: () => void
}

export const workspaceTopBarStatusAtom = atom<WorkspaceTopBarStatus | null>(null)
