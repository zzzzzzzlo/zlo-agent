import { useState, type KeyboardEvent } from 'react'
import { ArrowUp, Square, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { WorkspaceAccess } from '@/lib/host-api'

interface PromptComposerProps {
  isRunning: boolean
  canResume: boolean
  hasActiveTask: boolean
  access: WorkspaceAccess
  modelPreset: string
  onAccessChange: (value: WorkspaceAccess) => void
  onModelPresetChange: (value: string) => void
  onSubmit: (text: string) => Promise<void>
  onStop: () => Promise<void>
  onResume: () => Promise<void>
}

export function PromptComposer({
  isRunning,
  canResume,
  hasActiveTask,
  access,
  modelPreset,
  onAccessChange,
  onModelPresetChange,
  onSubmit,
  onStop,
  onResume,
}: PromptComposerProps) {
  const [text, setText] = useState('')
  const [submitting, setSubmitting] = useState(false)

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
      <div className="squircle-outer shadow-soft mx-auto w-full max-w-[740px] border border-black/[0.07] bg-white p-3">
        <Textarea
          rows={2}
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={hasActiveTask ? '补充指令或继续提问...' : '描述你的编码任务...'}
          className="max-h-40 min-h-[48px] px-1.5 py-1 text-[14.5px] leading-relaxed"
        />

        <div className="mt-2.5 flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5">
            <Select value={access} onValueChange={v => onAccessChange(v as WorkspaceAccess)}>
              <SelectTrigger aria-label="权限级别">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="read">只读</SelectItem>
                <SelectItem value="write">读写文件</SelectItem>
                <SelectItem value="trusted">完整权限</SelectItem>
              </SelectContent>
            </Select>

            <Select value={modelPreset} onValueChange={onModelPresetChange}>
              <SelectTrigger aria-label="模型选择">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">默认模型</SelectItem>
                <SelectItem value="deepseek:deepseek-chat">DeepSeek Chat</SelectItem>
                <SelectItem value="deepseek:deepseek-reasoner">DeepSeek Reasoner</SelectItem>
                <SelectItem value="openai:gpt-4.1">GPT-4.1</SelectItem>
                <SelectItem value="anthropic:claude-sonnet-4-5">Claude Sonnet</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-1.5">
            {canResume && !isRunning && (
              <Button variant="subtle" size="sm" onClick={() => void onResume()}>
                <RotateCcw className="h-3.5 w-3.5" />
                <span>恢复</span>
              </Button>
            )}
            {isRunning ? (
              <Button variant="danger" size="sm" onClick={() => void onStop()}>
                <Square className="h-3 w-3 fill-current" />
                <span>停止</span>
              </Button>
            ) : (
              <Button
                variant="default"
                size="icon"
                disabled={!text.trim() || submitting}
                onClick={() => void handleSend()}
                aria-label="发送"
              >
                <ArrowUp className="h-4 w-4 text-zinc-800" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
