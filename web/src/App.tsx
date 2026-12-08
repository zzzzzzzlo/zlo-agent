import { useCallback, useEffect, useRef, useState } from 'react'
import { PanelLeft, PanelRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Sidebar, type SidebarTaskItem } from '@/components/Sidebar'
import { ChatTimeline } from '@/components/ChatTimeline'
import { PromptComposer } from '@/components/PromptComposer'
import { InspectorDrawer } from '@/components/InspectorDrawer'
import { SettingsDialog } from '@/components/SettingsDialog'
import {
  createTask,
  getProviders,
  getSavedCwd,
  getSavedToken,
  getTaskEvents,
  getTaskSnapshot,
  listTasks,
  resumeTask,
  saveCwd,
  saveToken,
  sendInstruction,
  stopTask,
  subscribeTaskStream,
  type ManagedProvider,
  type TaskEvent,
  type TaskSnapshot,
  type WorkspaceAccess,
} from '@/lib/host-api'

const STATUS_LABELS: Record<string, string> = {
  ready: '就绪',
  running: '执行中',
  verifying: '验收中',
  succeeded: '已完成',
  failed: '失败',
  blocked: '已阻塞',
  stop_requested: '正在停止',
  stopping: '正在停止',
  stopped: '已停止',
  needs_reconciliation: '待核对',
}

export function App() {
  const [token, setToken] = useState(getSavedToken)
  const [cwd, setCwd] = useState(getSavedCwd)
  const [access, setAccess] = useState<WorkspaceAccess>('write')
  const [modelPreset, setModelPreset] = useState('auto')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const [tasks, setTasks] = useState<SidebarTaskItem[]>([])
  const [providers, setProviders] = useState<ManagedProvider[]>([])
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState<TaskSnapshot | null>(null)
  const [events, setEvents] = useState<TaskEvent[]>([])
  const [streamText, setStreamText] = useState('')
  const [instructions, setInstructions] = useState<string[]>([])
  const [error, setError] = useState<string | undefined>()

  const unsubRef = useRef<(() => void) | null>(null)

  const refreshTaskList = useCallback(async () => {
    try {
      const heads = await listTasks(token)
      const items = await Promise.all(
        heads.slice(0, 30).map(async head => {
          try {
            const snap = await getTaskSnapshot(token, head.id)
            return {
              id: head.id,
              title: snap.task.goal?.slice(0, 32) || head.id.slice(0, 8),
              status: snap.task.status || head.status,
            }
          } catch {
            return { id: head.id, title: head.id.slice(0, 8), status: head.status }
          }
        }),
      )
      setTasks(items)
    } catch {
      /* Host offline or token mismatch */
    }
  }, [token])

  useEffect(() => {
    void refreshTaskList()
    void getProviders(token).then(setProviders).catch(() => {})
  }, [refreshTaskList, token])

  const openTask = useCallback(async (taskId: string) => {
    unsubRef.current?.()
    unsubRef.current = null
    setActiveTaskId(taskId)
    setError(undefined)
    setInstructions([])
    try {
      const [snap, historyEvents] = await Promise.all([
        getTaskSnapshot(token, taskId),
        getTaskEvents(token, taskId, 0),
      ])
      setSnapshot(snap)
      setEvents(historyEvents)
      const initialText = historyEvents
        .filter(e => e.type === 'message.delta' && typeof e.payload?.delta === 'string')
        .map(e => String(e.payload!.delta))
        .join('')
      setStreamText(initialText)

      const lastSeq = historyEvents.at(-1)?.seq ?? 0
      unsubRef.current = subscribeTaskStream(token, taskId, lastSeq, {
        onDelta: delta => setStreamText(prev => prev + delta),
        onEvent: ev => {
          setEvents(prev => (prev.some(item => item.seq === ev.seq) ? prev : [...prev, ev]))
          if (ev.type.startsWith('task.')) {
            void getTaskSnapshot(token, taskId).then(setSnapshot).catch(() => {})
            void refreshTaskList()
          }
        },
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载任务失败')
    }
  }, [token, refreshTaskList])

  useEffect(() => () => { unsubRef.current?.() }, [])

  function handleNewTask() {
    unsubRef.current?.()
    unsubRef.current = null
    setActiveTaskId(null)
    setSnapshot(null)
    setEvents([])
    setStreamText('')
    setInstructions([])
    setError(undefined)
  }

  async function handleSubmit(text: string) {
    setError(undefined)
    try {
      if (activeTaskId && (snapshot?.task.status === 'running' || snapshot?.task.status === 'verifying')) {
        await sendInstruction(token, activeTaskId, text)
        setInstructions(prev => [...prev, text])
        return
      }
      const route = modelPreset !== 'auto'
        ? (() => {
            const [provider, model] = modelPreset.split(':')
            return provider && model ? { provider, model } : undefined
          })()
        : undefined
      const { taskId } = await createTask(token, { goal: text, cwd, workspaceAccess: access, route })
      await refreshTaskList()
      await openTask(taskId)
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交失败')
    }
  }

  async function handleStop() {
    if (!activeTaskId) return
    try {
      await stopTask(token, activeTaskId)
      const snap = await getTaskSnapshot(token, activeTaskId)
      setSnapshot(snap)
      void refreshTaskList()
    } catch (err) {
      setError(err instanceof Error ? err.message : '停止失败')
    }
  }

  async function handleResume() {
    if (!activeTaskId) return
    try {
      await resumeTask(token, activeTaskId)
      await openTask(activeTaskId)
      void refreshTaskList()
    } catch (err) {
      setError(err instanceof Error ? err.message : '恢复失败')
    }
  }

  const currentStatus = snapshot?.task.status
  const isRunning = currentStatus === 'running' || currentStatus === 'verifying' || currentStatus === 'ready' || currentStatus === 'stopping'
  const canResume = currentStatus === 'stopped' || currentStatus === 'blocked'

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#f8f8f9]">
      {sidebarOpen && (
        <Sidebar
          tasks={tasks}
          activeTaskId={activeTaskId}
          cwd={cwd}
          onSelect={id => void openTask(id)}
          onNewTask={handleNewTask}
          onOpenSettings={() => setSettingsOpen(true)}
          onCollapse={() => setSidebarOpen(false)}
        />
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-black/[0.06] bg-[#f8f8f9]/90 px-4 backdrop-blur-xs">
          <div className="flex min-w-0 items-center gap-2">
            {!sidebarOpen && (
              <Button variant="ghost" size="icon" onClick={() => setSidebarOpen(true)} aria-label="展开侧边栏">
                <PanelLeft className="h-4 w-4 text-zinc-500" />
              </Button>
            )}
            <span className="truncate text-sm font-medium text-zinc-800">
              {snapshot?.task.goal ? snapshot.task.goal.slice(0, 48) : '新对话'}
            </span>
            {currentStatus && (
              <Badge variant={currentStatus === 'succeeded' ? 'success' : currentStatus === 'failed' ? 'error' : 'neutral'}>
                {STATUS_LABELS[currentStatus] ?? currentStatus}
              </Badge>
            )}
          </div>

          <Button
            variant={inspectorOpen ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setInspectorOpen(prev => !prev)}
          >
            <PanelRight className="h-4 w-4 text-zinc-500" />
            <span>运行详情</span>
          </Button>
        </header>

        <ChatTimeline
          goal={snapshot?.task.goal}
          status={currentStatus}
          streamText={streamText}
          events={events}
          instructions={instructions}
          error={error}
        />

        <PromptComposer
          isRunning={isRunning}
          canResume={canResume}
          hasActiveTask={!!activeTaskId}
          access={access}
          modelPreset={modelPreset}
          providers={providers}
          onAccessChange={setAccess}
          onModelPresetChange={setModelPreset}
          onNewTask={handleNewTask}
          onSubmit={handleSubmit}
          onStop={handleStop}
          onResume={handleResume}
        />
      </main>

      <InspectorDrawer
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
        snapshot={snapshot}
        events={events}
      />

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        token={token}
        cwd={cwd}
        onSaveConnection={next => {
          setToken(next.token)
          setCwd(next.cwd)
          saveToken(next.token)
          saveCwd(next.cwd)
        }}
        onProvidersUpdated={setProviders}
      />
    </div>
  )
}
