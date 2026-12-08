export type WorkspaceAccess = 'read' | 'write' | 'trusted'

export interface TaskHead {
  id: string
  status: string
  updatedAt?: string
  cursor?: number
}

export interface TaskEvent {
  id: string
  seq: number
  type: string
  timestamp?: number
  nodeId?: string
  agentRunId?: string
  payload?: Record<string, unknown>
}

export interface TaskSnapshot {
  task: {
    id: string
    goal?: string
    status: string
    cwd?: string
    workspaceAccess?: WorkspaceAccess
    route?: { provider: string; model: string }
    nodes?: {
      id: string
      role: 'root' | 'team' | 'worker'
      goal: string
      status: string
      parentNodeId?: string
      dependencies?: string[]
      route?: { provider: string; model: string }
    }[]
  }
  cursor: number
}

export interface CreateTaskPayload {
  goal: string
  cwd: string
  workspaceAccess: WorkspaceAccess
  route?: { provider: string; model: string }
}

const DEFAULT_TOKEN = 'zlo_local_console_token_2026_abcdef12345678'
const TOKEN_KEY = 'zlo-web-host-token'
const CWD_KEY = 'zlo-web-default-cwd'

export function getSavedToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || DEFAULT_TOKEN
  } catch {
    return DEFAULT_TOKEN
  }
}

export function saveToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token.trim())
  } catch { /* ignore */ }
}

export function getSavedCwd(): string {
  try {
    return localStorage.getItem(CWD_KEY) || 'D:\\zlo1agent'
  } catch {
    return 'D:\\zlo1agent'
  }
}

export function saveCwd(cwd: string): void {
  try {
    localStorage.setItem(CWD_KEY, cwd.trim())
  } catch { /* ignore */ }
}

async function apiRequest<T>(path: string, token: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch('/api/host' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
    cache: 'no-store',
  })
  const text = await res.text()
  let parsed: unknown
  try { parsed = text ? JSON.parse(text) : {} } catch { parsed = { error: text } }
  if (!res.ok) {
    const msg = (parsed as { error?: string; message?: string })?.error || (parsed as { message?: string })?.message || `HTTP ${res.status}`
    throw new Error(msg)
  }
  return parsed as T
}

export async function listTasks(token: string): Promise<TaskHead[]> {
  const data = await apiRequest<{ tasks?: TaskHead[] }>('/tasks', token)
  return data.tasks ?? []
}

export async function getTaskSnapshot(token: string, taskId: string): Promise<TaskSnapshot> {
  return apiRequest<TaskSnapshot>(`/tasks/${encodeURIComponent(taskId)}`, token)
}

export async function getTaskEvents(token: string, taskId: string, after = 0): Promise<TaskEvent[]> {
  const data = await apiRequest<{ events?: TaskEvent[] }>(`/tasks/${encodeURIComponent(taskId)}/events?after=${after}`, token)
  return data.events ?? []
}

export async function createTask(token: string, payload: CreateTaskPayload): Promise<{ taskId: string }> {
  return apiRequest<{ taskId: string }>('/control/tasks', token, payload)
}

export async function stopTask(token: string, taskId: string): Promise<void> {
  await apiRequest(`/control/tasks/${encodeURIComponent(taskId)}/stop`, token, {})
}

export async function resumeTask(token: string, taskId: string): Promise<void> {
  await apiRequest(`/control/tasks/${encodeURIComponent(taskId)}/resume`, token, {})
}

export async function sendInstruction(token: string, taskId: string, text: string): Promise<void> {
  await apiRequest(`/control/tasks/${encodeURIComponent(taskId)}/instruction`, token, { text })
}

export type ProviderId = 'deepseek' | 'openai' | 'anthropic' | 'google'
export type JudgmentMode = 'off' | 'shadow' | 'active'

export interface ManagedProvider {
  id: string
  name: string
  credential: 'stored' | 'environment' | 'missing'
  connection: 'untested' | 'connected' | 'unauthorized' | 'unavailable'
  models: { route: { provider: string; model: string }; name: string }[]
}

export interface JevSettings {
  enabled: boolean
  provider: 'typesafe' | 'opencode' | 'custom'
  endpoint: string
  model: string
  modes: Record<string, JudgmentMode>
}

export interface JevStatus {
  settings: JevSettings
  credential: 'stored' | 'missing'
  connection: { state: 'untested' | 'connected' | 'degraded'; at?: string; reason?: string; model?: string }
  decisions: Record<string, { at: string; mode: JudgmentMode; reason?: string; model?: string }>
}

export async function getProviders(token: string): Promise<ManagedProvider[]> {
  const data = await apiRequest<{ providers?: ManagedProvider[] }>('/control/providers', token)
  return data.providers ?? []
}

export async function applyProviderKey(token: string, provider: ProviderId, key: string | null): Promise<ManagedProvider | undefined> {
  const data = await apiRequest<{ provider?: ManagedProvider }>('/control/providers/key', token, { provider, key })
  return data.provider
}

export async function testProvider(token: string, provider: ProviderId, model?: string): Promise<ManagedProvider | undefined> {
  const data = await apiRequest<{ provider?: ManagedProvider }>('/control/providers/test', token, { provider, model })
  return data.provider
}

export async function getJevStatus(token: string): Promise<JevStatus> {
  const data = await apiRequest<{ jev: JevStatus }>('/control/jev', token)
  return data.jev
}

export async function saveJevSettings(token: string, settings: JevSettings): Promise<JevStatus> {
  const data = await apiRequest<{ jev: JevStatus }>('/control/jev', token, { settings })
  return data.jev
}

export async function applyJevKey(token: string, endpoint: string, key: string | null): Promise<JevStatus> {
  const data = await apiRequest<{ jev: JevStatus }>('/control/jev/key', token, { endpoint, key })
  return data.jev
}

export async function testJevConnection(token: string): Promise<JevStatus> {
  const data = await apiRequest<{ jev: JevStatus }>('/control/jev/test', token, {})
  return data.jev
}

export function subscribeTaskStream(
  token: string,
  taskId: string,
  after: number,
  handlers: {
    onDelta: (delta: string) => void
    onEvent: (event: TaskEvent) => void
    onError?: (err: string) => void
  },
): () => void {
  const controller = new AbortController()
  void (async () => {
    try {
      const res = await fetch(`/api/host/control/tasks/${encodeURIComponent(taskId)}/stream?after=${after}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
        signal: controller.signal,
        cache: 'no-store',
      })
      if (!res.ok || !res.body) {
        handlers.onError?.(`HTTP ${res.status}`)
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let idx = buffer.indexOf('\n\n')
          while (idx >= 0) {
            const block = buffer.slice(0, idx).replace(/\r/g, '')
            buffer = buffer.slice(idx + 2)
            let name = 'message'
            const lines: string[] = []
            for (const line of block.split('\n')) {
              if (!line || line.startsWith(':')) continue
              if (line.startsWith('event:')) name = line.slice(6).trim()
              else if (line.startsWith('data:')) lines.push(line.slice(5).trimStart())
            }
            if (lines.length) {
              try {
                const data = JSON.parse(lines.join('\n'))
                if (name === 'delta' && typeof data?.delta === 'string') handlers.onDelta(data.delta)
                else if (name === 'task') handlers.onEvent(data as TaskEvent)
              } catch { /* ignore */ }
            }
            idx = buffer.indexOf('\n\n')
          }
        }
      } finally {
        reader.releaseLock()
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        handlers.onError?.(error instanceof Error ? error.message : '连接断开')
      }
    }
  })()
  return () => controller.abort()
}
