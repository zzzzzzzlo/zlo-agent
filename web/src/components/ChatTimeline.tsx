import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ChevronRight, Wrench, GitBranch, ShieldCheck, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/primitives'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { TaskEvent } from '@/lib/host-api'

interface ChatTimelineProps {
  goal?: string
  status?: string
  streamText: string
  events: TaskEvent[]
  instructions: string[]
  error?: string
}

interface StepSummary {
  id: string
  kind: 'tool' | 'node' | 'jev'
  label: string
  detail?: string
  state: 'running' | 'done' | 'failed'
}

function extractSteps(events: TaskEvent[]): StepSummary[] {
  const map = new Map<string, StepSummary>()
  for (const ev of events) {
    const p = ev.payload ?? {}
    if (ev.type === 'tool.started') {
      const id = String(p.id ?? ev.id)
      map.set('tool:' + id, {
        id: 'tool:' + id,
        kind: 'tool',
        label: String(p.tool ?? '工具调用'),
        detail: typeof p.target === 'string' ? p.target : undefined,
        state: 'running',
      })
    } else if (ev.type === 'tool.finished') {
      const id = String(p.id ?? ev.id)
      const prev = map.get('tool:' + id)
      map.set('tool:' + id, {
        id: 'tool:' + id,
        kind: 'tool',
        label: prev?.label ?? String(p.tool ?? '工具调用'),
        detail: prev?.detail ?? (typeof p.target === 'string' ? p.target : undefined),
        state: p.status === 'succeeded' ? 'done' : 'failed',
      })
    } else if (ev.type === 'task.node_created' || ev.type === 'task.node_settled') {
      const id = String(p.nodeId ?? ev.nodeId ?? ev.id)
      const role = p.role === 'team' ? 'Team' : p.role === 'worker' ? 'Worker' : '子任务'
      const prev = map.get('node:' + id)
      map.set('node:' + id, {
        id: 'node:' + id,
        kind: 'node',
        label: `${role} · ${String(p.goal ?? prev?.label ?? id.slice(0, 8)).slice(0, 48)}`,
        state: ev.type === 'task.node_settled' ? (p.status === 'succeeded' ? 'done' : 'failed') : 'running',
      })
    } else if (ev.type === 'judgment.decided') {
      const point = String(p.point ?? '')
      if (point && (p.intervened || p.mode === 'active')) {
        map.set('jev:' + ev.id, {
          id: 'jev:' + ev.id,
          kind: 'jev',
          label: `判定 · ${point}`,
          detail: typeof p.choice === 'string' ? p.choice : undefined,
          state: 'done',
        })
      }
    }
  }
  return [...map.values()]
}

export function ChatTimeline({ goal, status, streamText, events, instructions, error }: ChatTimelineProps) {
  const bottomRef = useRef<HTMLDivElement>(null)
  const [stepsOpen, setStepsOpen] = useState(true)
  const steps = extractSteps(events)
  const isRunning = status === 'running' || status === 'verifying' || status === 'ready'

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [streamText, steps.length, instructions.length])

  if (!goal) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <div className="squircle-outer mb-4 flex h-12 w-12 items-center justify-center border border-black/[0.06] bg-white shadow-soft">
          <span className="h-3.5 w-3.5 rounded-full bg-zinc-300" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-900">开始一个编码任务</h1>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6">
      <div className="mx-auto flex w-full max-w-[740px] flex-col gap-5">
        {/* 用户目标气泡（柔和浅灰，非纯黑） */}
        <div className="flex justify-end">
          <div className="squircle-inner max-w-[82%] border border-black/[0.05] bg-zinc-200/70 px-4 py-2.5 text-[14.5px] leading-relaxed text-zinc-900">
            {goal}
          </div>
        </div>

        {/* 追加指令气泡 */}
        {instructions.map((text, idx) => (
          <div key={idx} className="flex justify-end">
            <div className="squircle-inner max-w-[82%] border border-black/[0.05] bg-zinc-200/60 px-4 py-2 text-[14px] text-zinc-800">
              {text}
            </div>
          </div>
        ))}

        {/* 可折叠的执行步骤（工具调用 / Sub-agent / JEV 判定） */}
        {steps.length > 0 && (
          <Collapsible open={stepsOpen} onOpenChange={setStepsOpen}>
            <div className="squircle-inner border border-black/[0.06] bg-white/90 px-3.5 py-2.5 shadow-xs">
              <CollapsibleTrigger className="flex w-full items-center justify-between text-left text-xs font-medium text-zinc-600 cursor-pointer">
                <span className="flex items-center gap-1.5">
                  <ChevronRight className={cn('h-3.5 w-3.5 text-zinc-400 transition-transform duration-150', stepsOpen && 'rotate-90')} />
                  <span>执行过程</span>
                  <Badge variant="neutral" className="ml-1">{steps.length}</Badge>
                </span>
                {isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-400" />}
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-2.5 flex flex-col gap-1.5 border-t border-black/[0.05] pt-2.5">
                {steps.map(step => (
                  <div key={step.id} className="flex items-center justify-between gap-2 text-xs text-zinc-700">
                    <span className="flex min-w-0 items-center gap-2">
                      {step.kind === 'tool' && <Wrench className="h-3.5 w-3.5 shrink-0 text-zinc-400" />}
                      {step.kind === 'node' && <GitBranch className="h-3.5 w-3.5 shrink-0 text-zinc-500" />}
                      {step.kind === 'jev' && <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-zinc-500" />}
                      <span className="truncate font-medium">{step.label}</span>
                      {step.detail && <span className="truncate text-zinc-400">{step.detail}</span>}
                    </span>
                    {step.state === 'running' && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-zinc-400" />}
                    {step.state === 'done' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600/80" />}
                    {step.state === 'failed' && <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-500/80" />}
                  </div>
                ))}
              </CollapsibleContent>
            </div>
          </Collapsible>
        )}

        {/* Agent 流式 Markdown 输出 */}
        {(streamText || isRunning) && (
          <div className="prose-agent px-1">
            {streamText ? (
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamText}</ReactMarkdown>
            ) : (
              <span className="inline-flex items-center gap-2 text-sm text-zinc-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                思考中
              </span>
            )}
          </div>
        )}

        {error && (
          <div className="squircle-inner border border-red-200/70 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-700">
            {error}
          </div>
        )}

        <div ref={bottomRef} />
      </div>
    </div>
  )
}
