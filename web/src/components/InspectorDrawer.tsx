import { X, GitBranch, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives'
import type { TaskEvent, TaskSnapshot } from '@/lib/host-api'

interface InspectorDrawerProps {
  open: boolean
  onClose: () => void
  snapshot: TaskSnapshot | null
  events: TaskEvent[]
}

function statusBadgeVariant(status: string): 'neutral' | 'active' | 'success' | 'warning' | 'error' {
  if (status === 'succeeded') return 'success'
  if (status === 'failed' || status === 'blocked') return 'error'
  if (status === 'running' || status === 'verifying') return 'active'
  if (status === 'stopped' || status === 'needs_reconciliation') return 'warning'
  return 'neutral'
}

export function InspectorDrawer({ open, onClose, snapshot, events }: InspectorDrawerProps) {
  if (!open) return null

  const nodes = snapshot?.task.nodes ?? []
  const judgments = events.filter(ev => ev.type === 'judgment.decided')

  return (
    <aside className="flex h-full w-[320px] shrink-0 flex-col border-l border-black/[0.06] bg-white px-4 py-3">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-semibold text-zinc-900">运行详情</span>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭详情">
          <X className="h-4 w-4 text-zinc-500" />
        </Button>
      </div>

      <Tabs defaultValue="dag" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="mb-3 w-full grid grid-cols-2">
          <TabsTrigger value="dag">多 Agent</TabsTrigger>
          <TabsTrigger value="jev">JEV 判定</TabsTrigger>
        </TabsList>

        <TabsContent value="dag" className="flex-1 overflow-y-auto space-y-2">
          {nodes.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-400">当前为单 Agent 轻量路径</div>
          ) : (
            nodes.map(node => (
              <div key={node.id} className="squircle-inner border border-black/[0.06] bg-zinc-50/70 p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-700">
                    <GitBranch className="h-3.5 w-3.5 text-zinc-400" />
                    {node.role === 'root' ? 'Root' : node.role === 'team' ? 'Team' : 'Worker'}
                  </span>
                  <Badge variant={statusBadgeVariant(node.status)}>{node.status}</Badge>
                </div>
                <p className="text-xs leading-relaxed text-zinc-600">{node.goal}</p>
              </div>
            ))
          )}
        </TabsContent>

        <TabsContent value="jev" className="flex-1 overflow-y-auto space-y-2">
          {judgments.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-400">暂无判定记录</div>
          ) : (
            judgments.map(ev => {
              const p = ev.payload ?? {}
              return (
                <div key={ev.id} className="squircle-inner border border-black/[0.06] bg-zinc-50/70 p-3">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-800">
                      <ShieldCheck className="h-3.5 w-3.5 text-zinc-400" />
                      {String(p.point ?? 'decision')}
                    </span>
                    <Badge variant={p.intervened ? 'active' : 'neutral'}>{String(p.mode ?? 'rule')}</Badge>
                  </div>
                  <div className="text-xs text-zinc-500">
                    结果：{String(p.choice ?? p.verdict ?? '-')}
                  </div>
                </div>
              )
            })
          )}
        </TabsContent>
      </Tabs>
    </aside>
  )
}
