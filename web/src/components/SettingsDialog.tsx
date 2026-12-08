import { useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  token: string
  cwd: string
  onSave: (next: { token: string; cwd: string }) => void
}

export function SettingsDialog({ open, onOpenChange, token, cwd, onSave }: SettingsDialogProps) {
  const [draftToken, setDraftToken] = useState(token)
  const [draftCwd, setDraftCwd] = useState(cwd)

  function handleSave() {
    onSave({ token: draftToken.trim(), cwd: draftCwd.trim() })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>工作区与连接</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-zinc-600">默认工作区路径</span>
            <Input value={draftCwd} onChange={e => setDraftCwd(e.target.value)} placeholder="D:\zlo1agent" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-zinc-600">本地 Host 令牌</span>
            <Input type="password" value={draftToken} onChange={e => setDraftToken(e.target.value)} />
          </label>
          <div className="mt-1 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>取消</Button>
            <Button variant="default" onClick={handleSave}>保存</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
