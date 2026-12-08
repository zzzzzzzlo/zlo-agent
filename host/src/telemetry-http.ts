import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import { bearer, bodyRecord, HttpError, json, listenLoopback, validLocalToken } from '../../shared/loopback-http.ts'
import type { AgentEvent, ModelRoute, WorkspaceAccess } from './contracts/domain.ts'
import type { LocalAgentHost } from './host.ts'
import { evaluationEvidence } from './telemetry-evidence.ts'
import { isTaskId, telemetryEvent } from './telemetry-projection.ts'

type TelemetrySource = Pick<LocalAgentHost, 'telemetryHeads' | 'telemetrySnapshot' | 'getHistory' | 'events' | 'subscribe'> &
  Partial<Pick<LocalAgentHost, 'createTask' | 'stop' | 'resume' | 'addInstruction' | 'subscribeOutput' | 'managementCommand'>>
const tasksPath = /^\/v1\/tasks\/([^/]+)(?:\/(events|evidence))?$/u
const controlTaskPath = /^\/v1\/control\/tasks\/([^/]+)\/(stop|resume|instruction|stream)$/u
const pageSize = 128
const maxWatch = 48
const validAccess = new Set<WorkspaceAccess>(['read', 'write', 'trusted'])

function cursor(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new HttpError(400, 'Invalid cursor')
  return value
}

function checkedTask<T>(operation: () => T): T {
  try { return operation() } catch { throw new HttpError(404, 'Task unavailable') }
}

function waitForChange(host: TelemetrySource, watches: { id: string; after: number }[], res: ServerResponse): Promise<boolean> {
  return new Promise(resolve => {
    const unsubscribes: (() => void)[] = []
    const finish = (changed: boolean) => {
      clearTimeout(timer)
      res.off('close', closed)
      for (const unsubscribe of unsubscribes) unsubscribe()
      resolve(changed)
    }
    const closed = () => finish(false)
    const timer = setTimeout(closed, 1_500)
    res.once('close', closed)
    for (const { id, after } of watches) {
      try { unsubscribes.push(host.subscribe(id, after, (_event: AgentEvent) => finish(true))) }
      catch { /* The task may have disappeared after listing. The next discovery will reconcile it. */ }
    }
  })
}

export function startTelemetryHttp(host: TelemetrySource, { port, token, enableControl = false }: { port: number; token: string; enableControl?: boolean }) {
  if (!validLocalToken(token)) throw new Error('Invalid telemetry access token')
  return listenLoopback(port, async (req, res, url) => {
    bearer(req, token)
    if (url.pathname.startsWith('/v1/control/')) {
      if (!enableControl || !host.createTask || !host.stop || !host.resume || !host.addInstruction) {
        throw new HttpError(404, 'Control API is not enabled')
      }
      if (req.method === 'POST' && url.pathname === '/v1/control/tasks') {
        const body = await bodyRecord(req)
        const goal = typeof body.goal === 'string' ? body.goal.trim() : ''
        const cwd = typeof body.cwd === 'string' ? body.cwd.trim() : ''
        const access = (typeof body.workspaceAccess === 'string' ? body.workspaceAccess : 'write') as WorkspaceAccess
        if (!goal || goal.length > 16_000 || !cwd || cwd.length > 1024 || !validAccess.has(access)) {
          throw new HttpError(400, 'Invalid task parameters')
        }
        let route: ModelRoute | undefined
        if (body.route && typeof body.route === 'object') {
          const r = body.route as { provider?: unknown; model?: unknown }
          if (typeof r.provider === 'string' && r.provider.trim() && typeof r.model === 'string' && r.model.trim()) {
            route = { provider: r.provider.trim(), model: r.model.trim() }
          }
        }
        const requestId = typeof body.requestId === 'string' && body.requestId.trim() ? body.requestId.trim().slice(0, 128) : randomUUID()
        try {
          const created = await host.createTask({ requestId, goal, cwd, workspaceAccess: access, ...(route ? { route } : {}) })
          json(res, { schemaVersion: 1, ...created }, 201)
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : 'Failed to create task')
        }
        return
      }
      if (url.pathname === '/v1/control/providers' && req.method === 'GET' && host.managementCommand) {
        const snap = await host.managementCommand({ schemaVersion: 1, type: 'managementSnapshot' }) as { providers?: unknown[] }
        json(res, { schemaVersion: 1, providers: snap.providers ?? [] })
        return
      }
      if (url.pathname === '/v1/control/providers/key' && req.method === 'POST' && host.managementCommand) {
        const body = await bodyRecord(req)
        try {
          const provider = await host.managementCommand({
            schemaVersion: 1,
            type: 'applyProviderKey',
            provider: body.provider as never,
            key: body.key === null ? null : typeof body.key === 'string' ? body.key : undefined,
          })
          json(res, { schemaVersion: 1, provider })
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : 'Failed to update provider key')
        }
        return
      }
      if (url.pathname === '/v1/control/providers/test' && req.method === 'POST' && host.managementCommand) {
        const body = await bodyRecord(req)
        try {
          const provider = await host.managementCommand({
            schemaVersion: 1,
            type: 'testProviderAccount',
            provider: body.provider as never,
            model: typeof body.model === 'string' ? body.model : undefined,
          })
          json(res, { schemaVersion: 1, provider })
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : 'Provider test failed')
        }
        return
      }
      if (url.pathname === '/v1/control/jev' && host.managementCommand) {
        if (req.method === 'GET') {
          json(res, { schemaVersion: 1, jev: await host.managementCommand({ schemaVersion: 1, type: 'getJevStatus' }) })
          return
        }
        if (req.method === 'POST') {
          const body = await bodyRecord(req)
          try {
            const jev = await host.managementCommand({ schemaVersion: 1, type: 'saveJevSettings', settings: body.settings as never })
            json(res, { schemaVersion: 1, jev })
          } catch (error) {
            throw new HttpError(400, error instanceof Error ? error.message : 'Invalid JEV settings')
          }
          return
        }
      }
      if (url.pathname === '/v1/control/jev/key' && req.method === 'POST' && host.managementCommand) {
        const body = await bodyRecord(req)
        try {
          const jev = await host.managementCommand({
            schemaVersion: 1,
            type: 'applyJevKey',
            endpoint: String(body.endpoint ?? ''),
            key: body.key === null ? null : String(body.key ?? ''),
          })
          json(res, { schemaVersion: 1, jev })
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : 'Invalid JEV key')
        }
        return
      }
      if (url.pathname === '/v1/control/jev/test' && req.method === 'POST' && host.managementCommand) {
        try {
          const jev = await host.managementCommand({ schemaVersion: 1, type: 'testJevConnection' })
          json(res, { schemaVersion: 1, jev })
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : 'JEV test failed')
        }
        return
      }
      const match = controlTaskPath.exec(url.pathname)
      if (!match || !isTaskId(match[1])) throw new HttpError(404, 'Unknown control route')
      const [, taskId, action] = match
      if (action === 'stream' && req.method === 'GET') {
        const raw = url.searchParams.get('after') ?? '0'
        if (!/^\d{1,16}$/u.test(raw)) throw new HttpError(400, 'Invalid cursor')
        const after = cursor(Number(raw))
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        })
        const writeEvent = (name: string, data: unknown) => {
          if (!res.writableEnded) res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
        }
        let unsubEvents: (() => void) | undefined
        let unsubOutput: (() => void) | undefined
        const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n') }, 15_000)
        const cleanup = () => {
          clearInterval(heartbeat)
          unsubEvents?.()
          unsubOutput?.()
        }
        res.once('close', cleanup)
        try {
          unsubEvents = host.subscribe(taskId, after, (ev: AgentEvent) => writeEvent('task', telemetryEvent(ev)))
          unsubOutput = host.subscribeOutput?.(ev => {
            if (ev.taskId === taskId) writeEvent('delta', { delta: ev.delta, agentRunId: ev.agentRunId })
          })
          writeEvent('ready', { taskId })
        } catch {
          cleanup()
          if (!res.writableEnded) res.end()
        }
        return
      }
      if (req.method !== 'POST') throw new HttpError(405, 'Method not supported by control API')
      const body = await bodyRecord(req).catch(() => ({} as Record<string, unknown>))
      const requestId = typeof body.requestId === 'string' && body.requestId.trim() ? body.requestId.trim().slice(0, 128) : randomUUID()
      try {
        if (action === 'stop') json(res, { schemaVersion: 1, result: host.stop(taskId, requestId) })
        else if (action === 'resume') json(res, { schemaVersion: 1, result: host.resume(taskId, requestId) })
        else if (action === 'instruction') {
          const text = typeof body.text === 'string' ? body.text.trim() : ''
          if (!text || text.length > 8_000) throw new HttpError(400, 'Invalid instruction text')
          json(res, { schemaVersion: 1, result: host.addInstruction(taskId, requestId, text) })
        }
      } catch (error) {
        if (error instanceof HttpError) throw error
        throw new HttpError(400, error instanceof Error ? error.message : 'Control action failed')
      }
      return
    }
    if (req.method === 'GET' && url.pathname === '/v1/tasks') {
      const before = url.searchParams.get('before')
      if (before !== null && !isTaskId(before)) throw new HttpError(400, 'Invalid task page cursor')
      const tasks = host.telemetryHeads(before, pageSize)
      json(res, { schemaVersion: 1, tasks, next: tasks.length === pageSize ? tasks.at(-1)!.id : null })
      return
    }
    if (req.method === 'POST' && url.pathname === '/v1/watch') {
      const { tasks } = await bodyRecord(req)
      if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > maxWatch) throw new HttpError(400, 'Invalid task watch list')
      const watches = tasks.map(value => {
        if (!value || !isTaskId(value.id)) throw new HttpError(400, 'Invalid task watch')
        return { id: value.id, after: cursor(value.after) }
      })
      json(res, { schemaVersion: 1, changed: await waitForChange(host, watches, res) })
      return
    }
    const [, id, kind] = tasksPath.exec(url.pathname) ?? []
    if (!isTaskId(id)) throw new HttpError(404, 'Unknown telemetry route')
    if (req.method === 'GET' && !kind) json(res, checkedTask(() => host.telemetrySnapshot(id)))
    else if (req.method === 'GET' && kind === 'events') {
      const raw = url.searchParams.get('after') ?? '0'
      if (!/^\d{1,16}$/u.test(raw)) throw new HttpError(400, 'Invalid cursor')
      const after = cursor(Number(raw))
      const events = checkedTask(() => host.events(id, after, pageSize)).map(telemetryEvent)
      json(res, { schemaVersion: 1, events })
    } else if (req.method === 'POST' && kind === 'evidence') {
      const { nodeId, artifacts = [] } = await bodyRecord(req)
      if (nodeId !== undefined && !isTaskId(nodeId)) throw new HttpError(400, 'Invalid node ID')
      if (!Array.isArray(artifacts) || artifacts.length > 6 || artifacts.some(value => typeof value !== 'string' || value.length < 1 || value.length > 512)) {
        throw new HttpError(400, 'Invalid artifact selection')
      }
      const controller = new AbortController()
      const closed = () => controller.abort()
      res.once('close', closed)
      try {
        const history = checkedTask(() => host.getHistory(id))
        const before = checkedTask(() => host.telemetrySnapshot(id)).cursor
        const result = await evaluationEvidence(history, nodeId, artifacts, AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]))
          .catch(() => { throw new HttpError(409, 'Evaluation evidence unavailable') })
        if (checkedTask(() => host.telemetrySnapshot(id)).cursor !== before) throw new HttpError(409, 'The task changed during evidence capture')
        json(res, result)
      } finally { res.off('close', closed) }
    } else throw new HttpError(405, 'Method not supported by telemetry')
  })
}
