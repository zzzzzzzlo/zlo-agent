import { useState, type KeyboardEvent } from 'react'
import { ArrowRight, Plus, RotateCcw, Shield, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import type { ManagedProvider, WorkspaceAccess } from '@/lib/host-api'

interface PromptComposerProps {
  isRunning: boolean
  canResume: boolean
  hasActiveTask: boolean
  access: WorkspaceAccess
  modelPreset: string
  providers: ManagedProvider[]
  onAccessChange: (value: WorkspaceAccess) => void
  onModelPresetChange: (value: string) => void
  onNewTask: () => void
  onSubmit: (text: string) => Promise<void>
  onStop: () => Promise<void>
  onResume: () => Promise<void>
}

const FALLBACK_MODELS = [
  { value: 'deepseek:deepseek-chat', label: 'DeepSeek Chat' },
  { value: 'deepseek:deepseek-reasoner', label: 'DeepSeek Reasoner' },
  { value: 'openai:gpt-4.1', label: 'GPT-4.1' },
  { value: 'anthropic:claude-sonnet-4-5', label: 'Claude Sonnet' },
]

export function PromptComposer({
  isRunning,
  canResume,
  hasActiveTask,
  access,
  modelPreset,
  providers,
  onAccessChange,
  onModelPresetChange,
  onNewTask,
  onSubmit,
  onStop,
  onResume,
}: PromptComposerProps) {
  const [text, setText] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const liveModels = providers.flatMap(provider =>
    provider.models.map(item => ({
      value: `${item.route.provider}:${item.route.model}`,
      label: item.name || item.route.model,
    })),
  )
  const modelOptions = liveModels.length > 0 ? liveModels : FALLBACK_MODELS
  const hasText = text.trim().length > 0

  async function handleSend() {
    const trimmed = text.trim()
    if (!trimmed || submitting) return
    setSubmitting(true)
    try {
      setText('')
      await onSubmit(trimmed)
    } finally {
      setSubmitting(false)
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSend()
    }
  }

  return (
    <div className="px-4 pb-5 pt-2">
      {/* 双层同心连续曲率外框（参照 Antigravity 悬浮输入框） */}
      <div
        className="mx-auto w-full max-w-[760px] rounded-[26px] border border-black/[0.04] bg-zinc-200/45 p-[4px]"
        style={{ cornerShape: 'squircle' } as React.CSSProperties}
      >
        <div
          className="rounded-[22px] border border-black/[0.07] bg-white px-4 pb-2.5 pt-3.5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 focus-within:border-black/[0.12] focus-within:shadow-[0_4px_20px_rgba(0,0,0,0.05)]"
          style={{ cornerShape: 'squircle' } as React.CSSProperties}
        >
          <Textarea
            rows={2}
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={hasActiveTask ? '补充指令或继续对话...' : '输入你的编码任务...'}
            className="max-h-44 min-h-[42px] px-0.5 py-0 text-[15px] leading-relaxed text-zinc-900 placeholder:text-zinc-400"
          />

          <div className="mt-2 flex items-center justify-between gap-2">
            {/* 左侧：+ 按钮 + 无边框模型选择 */}
            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={onNewTask}
                aria-label="新建任务"
                title="新建任务"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-zinc-500 transition-[background-color,color,transform] duration-150 hover:bg-zinc-100 hover:text-zinc-800 active:scale-[0.95] cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>

              <Select value={modelPreset} onValueChange={onModelPresetChange}>
                <SelectTrigger
                  aria-label="模型选择"
                  className="h-7 max-w-[240px] border-0 bg-transparent px-2 text-[13px] font-medium text-zinc-700 hover:bg-zinc-100/90"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">自动选择模型</SelectItem>
                  {modelOptions.map(item => (
                    <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 右侧：无边框权限选择 + 圆形发送/停止按钮 */}
            <div className="flex shrink-0 items-center gap-1.5">
              {canResume && !isRunning && (
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-zinc-600" onClick={() => void onResume()}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>恢复</span>
                </Button>
              )}

              <Select value={access} onValueChange={v => onAccessChange(v as WorkspaceAccess)}>
                <SelectTrigger
                  aria-label="权限级别"
                  className="h-7 border-0 bg-transparent px-2 text-[13px] font-medium text-zinc-700 hover:bg-zinc-100/90"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Shield className="h-3.5 w-3.5 text-zinc-500" />
                    <SelectValue />
                  </span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="read">只读</SelectItem>
                  <SelectItem value="write">读写</SelectItem>
                  <SelectItem value="trusted">完整权限</SelectItem>
                </SelectContent>
              </Select>

              {isRunning ? (
                <button
                  type="button"
                  onClick={() => void onStop()}
                  aria-label="停止"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-red-200/70 bg-red-50 text-red-600 transition-[background-color,transform] duration-150 hover:bg-red-100 active:scale-[0.95] cursor-pointer"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!hasText || submitting}
                  onClick={() => void handleSend()}
                  aria-label="发送"
                  className={cn(
                    'inline-flex h-8 w-8 items-center justify-center rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.95]',
                    hasText && !submitting
                      ? 'bg-[#2b72d6] text-white hover:bg-[#2362bd] cursor-pointer shadow-xs'
                      : 'bg-zinc-200/80 text-zinc-400 cursor-not-allowed',
                  )}
                >
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
