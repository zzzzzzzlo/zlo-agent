import { Folder, Plus, Settings, PanelLeftClose } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface SidebarTaskItem {
  id: string
  title: string
  status: string
}

interface SidebarProps {
  tasks: SidebarTaskItem[]
  activeTaskId: string | null
  cwd: string
  onSelect: (id: string) => void
  onNewTask: () => void
  onOpenSettings: () => void
  onCollapse: () => void
}

function statusDot(status: string): string {
  if (status === 'running' || status === 'verifying') return 'bg-zinc-600 animate-pulse'
  if (status === 'succeeded') return 'bg-emerald-500/80'
  if (status === 'failed' || status === 'blocked') return 'bg-red-400/90'
  if (status === 'stopped' || status === 'needs_reconciliation') return 'bg-amber-400/90'
  return 'bg-zinc-300'
}

export function Sidebar({
  tasks,
  activeTaskId,
  cwd,
  onSelect,
  onNewTask,
  onOpenSettings,
  onCollapse,
}: SidebarProps) {
  const folderName = cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd

  return (
    <aside className="flex h-full w-[252px] shrink-0 flex-col border-r border-black/[0.06] bg-[#f4f4f6] px-3 py-3 select-none">
      <div className="mb-3 flex items-center justify-between px-1">
        <span className="text-[14px] font-semibold tracking-tight text-zinc-900">Zlo Agent</span>
        <Button variant="ghost" size="icon" onClick={onCollapse} aria-label="收起侧边栏">
          <PanelLeftClose className="h-4 w-4 text-zinc-500" />
        </Button>
      </div>

      <Button variant="default" className="mb-3 w-full justify-start gap-2" onClick={onNewTask}>
        <Plus className="h-4 w-4 text-zinc-600" />
        <span>新建任务</span>
      </Button>

      <div className="flex-1 overflow-y-auto pr-0.5">
        <div className="flex flex-col gap-0.5">
          {tasks.length === 0 ? (
            <div className="px-2.5 py-6 text-center text-xs text-zinc-400">暂无任务</div>
          ) : (
            tasks.map(task => {
              const active = task.id === activeTaskId
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onSelect(task.id)}
                  className={cn(
                    'squircle-control flex w-full items-center gap-2.5 px-2.5 py-2 text-left text-[13px] transition-colors duration-150 cursor-pointer',
                    active
                      ? 'bg-zinc-200/75 font-medium text-zinc-900'
                      : 'text-zinc-600 hover:bg-zinc-200/45 hover:text-zinc-900',
                  )}
                >
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', statusDot(task.status))} />
                  <span className="truncate">{task.title}</span>
                </button>
              )
            })
          )}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between gap-1 border-t border-black/[0.06] pt-2.5">
        <button
          type="button"
          onClick={onOpenSettings}
          className="squircle-control flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs text-zinc-600 transition-colors hover:bg-zinc-200/55 hover:text-zinc-900 cursor-pointer"
          title={cwd}
        >
          <Folder className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="truncate">{folderName}</span>
        </button>
        <Button variant="ghost" size="icon" onClick={onOpenSettings} aria-label="设置">
          <Settings className="h-4 w-4 text-zinc-500" />
        </Button>
      </div>
    </aside>
  )
}
