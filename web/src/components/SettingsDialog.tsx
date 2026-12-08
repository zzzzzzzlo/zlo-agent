import { useCallback, useEffect, useState } from 'react'
import { KeyRound, ShieldCheck, FolderCog, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/primitives'
import { cn } from '@/lib/utils'
import {
  applyJevKey,
  applyProviderKey,
  getJevStatus,
  getProviders,
  saveJevSettings,
  testJevConnection,
  testProvider,
  type JevSettings,
  type JevStatus,
  type JudgmentMode,
  type ManagedProvider,
  type ProviderId,
} from '@/lib/host-api'

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  token: string
  cwd: string
  onSaveConnection: (next: { token: string; cwd: string }) => void
  onProvidersUpdated: (providers: ManagedProvider[]) => void
}

type SettingsTab = 'models' | 'jev' | 'workspace'

const JEV_POINTS: { id: string; label: string }[] = [
  { id: 'tool.injection', label: '注入识别' },
  { id: 'turn.completion', label: '完成与交付审查' },
  { id: 'swarm.patch', label: '子 Agent 修改审查' },
  { id: 'tool.admission', label: '工具输出筛选' },
  { id: 'model.task_fit', label: '模型适配' },
  { id: 'memory.capture', label: '记忆写入' },
  { id: 'delegation.worth', label: '委派价值' },
  { id: 'skills.disclosure', label: '技能选择' },
  { id: 'input.preflight', label: '任务预判' },
  { id: 'files.locate', label: '文件定位' },
  { id: 'context.relevance', label: '上下文相关性' },
  { id: 'collaboration.mode', label: '协作模式' },
  { id: 'task.replan', label: '任务重规划' },
  { id: 'task.frame', label: '任务意图' },
]

const JEV_PROVIDER_DEFAULTS = {
  typesafe: { endpoint: 'https://api.typesafe.ai/v1/systemone', model: 'jev-latest' },
  opencode: { endpoint: 'https://opencode.ai/inference/systemone/v1/systemone', model: 'jev-1.13-free' },
  custom: { endpoint: '', model: '' },
} as const

export function SettingsDialog({
  open,
  onOpenChange,
  token,
  cwd,
  onSaveConnection,
  onProvidersUpdated,
}: SettingsDialogProps) {
  const [tab, setTab] = useState<SettingsTab>('models')
  const [draftToken, setDraftToken] = useState(token)
  const [draftCwd, setDraftCwd] = useState(cwd)

  const [providers, setProviders] = useState<ManagedProvider[]>([])
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({})
  const [busyProvider, setBusyProvider] = useState<string | null>(null)

  const [jevStatus, setJevStatus] = useState<JevStatus | null>(null)
  const [jevKeyInput, setJevKeyInput] = useState('')
  const [busyJev, setBusyJev] = useState(false)

  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)

  const loadRemote = useCallback(async () => {
    try {
      const [list, jev] = await Promise.all([getProviders(token), getJevStatus(token)])
      setProviders(list)
      onProvidersUpdated(list)
      setJevStatus(jev)
    } catch {
      /* Host offline or token mismatch */
    }
  }, [token, onProvidersUpdated])

  useEffect(() => {
    if (open) {
      setDraftToken(token)
      setDraftCwd(cwd)
      setFeedback(null)
      void loadRemote()
    }
  }, [open, token, cwd, loadRemote])

  function flash(tone: 'ok' | 'err', text: string) {
    setFeedback({ tone, text })
  }

  async function handleSaveProviderKey(id: ProviderId) {
    const key = keyInputs[id]?.trim()
    if (!key) return
    setBusyProvider(id)
    try {
      await applyProviderKey(token, id, key)
      setKeyInputs(prev => ({ ...prev, [id]: '' }))
      await loadRemote()
      flash('ok', `已更新 ${id} 密钥`)
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '保存密钥失败')
    } finally {
      setBusyProvider(null)
    }
  }

  async function handleRemoveProviderKey(id: ProviderId) {
    setBusyProvider(id)
    try {
      await applyProviderKey(token, id, null)
      await loadRemote()
      flash('ok', `已移除 ${id} 密钥`)
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '移除密钥失败')
    } finally {
      setBusyProvider(null)
    }
  }

  async function handleTestProvider(id: ProviderId) {
    setBusyProvider(id)
    try {
      const result = await testProvider(token, id)
      await loadRemote()
      flash(result?.connection === 'connected' ? 'ok' : 'err',
        result?.connection === 'connected' ? `${result.name} 连接正常` : `${result?.name ?? id} 连接未通过`)
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '测试连接失败')
    } finally {
      setBusyProvider(null)
    }
  }

  async function updateJev(nextSettings: JevSettings) {
    setBusyJev(true)
    try {
      const updated = await saveJevSettings(token, nextSettings)
      setJevStatus(updated)
      flash('ok', '已保存 JEV 配置')
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '保存 JEV 配置失败')
    } finally {
      setBusyJev(false)
    }
  }

  async function handleSaveJevKey() {
    if (!jevStatus || !jevKeyInput.trim()) return
    setBusyJev(true)
    try {
      const updated = await applyJevKey(token, jevStatus.settings.endpoint, jevKeyInput.trim())
      setJevStatus(updated)
      setJevKeyInput('')
      flash('ok', '已更新 JEV 密钥')
    } catch (err) {
      flash('err', err instanceof Error ? err.message : '更新 JEV 密钥失败')
    } finally {
      setBusyJev(false)
    }
  }

  async function handleTestJev() {
    setBusyJev(true)
    try {
      const updated = await testJevConnection(token)
      setJevStatus(updated)
      flash(updated.connection.state === 'connected' ? 'ok' : 'err',
        updated.connection.state === 'connected' ? 'JEV 连接正常' : 'JEV 连接不可用')
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'JEV 测试失败')
    } finally {
      setBusyJev(false)
    }
  }

  const navItems: { id: SettingsTab; label: string; icon: typeof KeyRound }[] = [
    { id: 'models', label: '模型与 API', icon: KeyRound },
    { id: 'jev', label: 'JEV 判定点', icon: ShieldCheck },
    { id: 'workspace', label: '工作区与连接', icon: FolderCog },
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[760px] p-0 overflow-hidden">
        <div className="flex h-[560px]">
          {/* 左侧极简导航栏 */}
          <nav className="flex w-[184px] shrink-0 flex-col gap-1 border-r border-black/[0.06] bg-[#f4f4f6] p-3">
            <DialogHeader className="mb-2 px-2 pt-1">
              <DialogTitle className="text-[15px]">设置</DialogTitle>
            </DialogHeader>
            {navItems.map(item => {
              const Icon = item.icon
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => { setTab(item.id); setFeedback(null) }}
                  className={cn(
                    'squircle-control flex items-center gap-2 px-2.5 py-2 text-left text-[13px] transition-colors cursor-pointer',
                    active ? 'bg-zinc-200/75 font-medium text-zinc-900' : 'text-zinc-600 hover:bg-zinc-200/45 hover:text-zinc-900',
                  )}
                >
                  <Icon className="h-4 w-4 text-zinc-500" />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </nav>

          {/* 右侧内容区 */}
          <div className="flex min-w-0 flex-1 flex-col bg-white">
            <div className="flex-1 overflow-y-auto p-5">
              {feedback && (
                <div className={cn(
                  'squircle-control mb-4 flex items-center gap-2 border px-3 py-2 text-xs',
                  feedback.tone === 'ok'
                    ? 'border-emerald-200/70 bg-emerald-50/70 text-emerald-700'
                    : 'border-red-200/70 bg-red-50/70 text-red-700',
                )}>
                  {feedback.tone === 'ok' ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                  <span>{feedback.text}</span>
                </div>
              )}

              {/* 1. 模型与 API */}
              {tab === 'models' && (
                <div className="flex flex-col gap-3">
                  {providers.length === 0 ? (
                    <div className="py-12 text-center text-xs text-zinc-400">未获取到 Provider 列表</div>
                  ) : (
                    providers.map(provider => {
                      const id = provider.id as ProviderId
                      const busy = busyProvider === id
                      const credLabel = provider.credential === 'stored' ? '已保存'
                        : provider.credential === 'environment' ? '环境变量' : '未配置'
                      return (
                        <div key={provider.id} className="squircle-inner border border-black/[0.06] bg-zinc-50/60 p-3.5">
                          <div className="mb-2.5 flex items-center justify-between gap-2">
                            <span className="text-sm font-medium text-zinc-900">{provider.name}</span>
                            <div className="flex items-center gap-1.5">
                              <Badge variant={provider.credential === 'missing' ? 'neutral' : 'active'}>{credLabel}</Badge>
                              {provider.connection === 'connected' && <Badge variant="success">已连通</Badge>}
                              {provider.connection === 'unauthorized' && <Badge variant="error">鉴权失败</Badge>}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Input
                              type="password"
                              value={keyInputs[id] ?? ''}
                              onChange={e => setKeyInputs(prev => ({ ...prev, [id]: e.target.value }))}
                              placeholder={`输入 ${provider.name} API Key`}
                              className="h-8 text-xs"
                            />
                            <Button
                              size="sm"
                              disabled={busy || !keyInputs[id]?.trim()}
                              onClick={() => void handleSaveProviderKey(id)}
                            >
                              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '保存'}
                            </Button>
                            <Button
                              variant="subtle"
                              size="sm"
                              disabled={busy || provider.credential === 'missing'}
                              onClick={() => void handleTestProvider(id)}
                            >
                              测试
                            </Button>
                            {provider.credential === 'stored' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busy}
                                onClick={() => void handleRemoveProviderKey(id)}
                              >
                                清除
                              </Button>
                            )}
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              )}

              {/* 2. JEV 判定点 */}
              {tab === 'jev' && (
                !jevStatus ? (
                  <div className="py-12 text-center text-xs text-zinc-400">正在加载 JEV 配置</div>
                ) : (
                  <div className="flex flex-col gap-4">
                    <div className="squircle-inner border border-black/[0.06] bg-zinc-50/60 p-3.5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-zinc-900">启用 JEV 判定</span>
                        <div className="flex items-center gap-2">
                          <Badge variant={jevStatus.connection.state === 'connected' ? 'success' : 'neutral'}>
                            {jevStatus.connection.state === 'connected' ? '已连通'
                              : jevStatus.credential === 'stored' ? '已配密钥' : '未配密钥'}
                          </Badge>
                          <Switch
                            checked={jevStatus.settings.enabled}
                            disabled={busyJev}
                            onCheckedChange={checked => void updateJev({ ...jevStatus.settings, enabled: checked })}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <Select
                          value={jevStatus.settings.provider}
                          onValueChange={val => {
                            const p = val as keyof typeof JEV_PROVIDER_DEFAULTS
                            const preset = JEV_PROVIDER_DEFAULTS[p]
                            void updateJev({
                              ...jevStatus.settings,
                              provider: p,
                              endpoint: preset.endpoint || jevStatus.settings.endpoint,
                              model: preset.model || jevStatus.settings.model,
                            })
                          }}
                        >
                          <SelectTrigger className="h-8 w-full bg-white text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="typesafe">TypeSafe</SelectItem>
                            <SelectItem value="opencode">OpenCode</SelectItem>
                            <SelectItem value="custom">自定义</SelectItem>
                          </SelectContent>
                        </Select>

                        <Input
                          value={jevStatus.settings.model}
                          onChange={e => setJevStatus({ ...jevStatus, settings: { ...jevStatus.settings, model: e.target.value } })}
                          onBlur={() => void updateJev(jevStatus.settings)}
                          placeholder="判定模型"
                          className="h-8 bg-white text-xs"
                        />
                      </div>

                      <div className="flex items-center gap-2">
                        <Input
                          type="password"
                          value={jevKeyInput}
                          onChange={e => setJevKeyInput(e.target.value)}
                          placeholder="输入 JEV API Key"
                          className="h-8 bg-white text-xs"
                        />
                        <Button size="sm" disabled={busyJev || !jevKeyInput.trim()} onClick={() => void handleSaveJevKey()}>
                          保存密钥
                        </Button>
                        <Button variant="subtle" size="sm" disabled={busyJev} onClick={() => void handleTestJev()}>
                          测试
                        </Button>
                      </div>
                    </div>

                    <div className="squircle-inner border border-black/[0.06] bg-white divide-y divide-black/[0.05]">
                      {JEV_POINTS.map(point => {
                        const mode = (jevStatus.settings.modes[point.id] ?? 'off') as JudgmentMode
                        return (
                          <div key={point.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                            <span className="text-[13px] text-zinc-800">{point.label}</span>
                            <div className="squircle-control inline-flex bg-zinc-100 p-0.5 text-xs">
                              {(['off', 'shadow', 'active'] as const).map(opt => (
                                <button
                                  key={opt}
                                  type="button"
                                  disabled={busyJev}
                                  onClick={() => void updateJev({
                                    ...jevStatus.settings,
                                    modes: { ...jevStatus.settings.modes, [point.id]: opt },
                                  })}
                                  className={cn(
                                    'squircle-control px-2.5 py-1 text-xs transition-colors cursor-pointer',
                                    mode === opt ? 'bg-white font-medium text-zinc-900 shadow-xs' : 'text-zinc-500 hover:text-zinc-800',
                                  )}
                                >
                                  {opt === 'off' ? '关闭' : opt === 'shadow' ? '影子' : '生效'}
                                </button>
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              )}

              {/* 3. 工作区与连接 */}
              {tab === 'workspace' && (
                <div className="flex flex-col gap-4">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-zinc-600">默认工作区路径</span>
                    <Input value={draftCwd} onChange={e => setDraftCwd(e.target.value)} placeholder="D:\zlo1agent" />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-zinc-600">本地 Host 令牌</span>
                    <Input type="password" value={draftToken} onChange={e => setDraftToken(e.target.value)} />
                  </label>
                  <div className="flex justify-end">
                    <Button
                      onClick={() => {
                        onSaveConnection({ token: draftToken.trim(), cwd: draftCwd.trim() })
                        flash('ok', '已保存连接配置')
                      }}
                    >
                      保存连接
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
