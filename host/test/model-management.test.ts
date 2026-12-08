import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { fauxAssistantMessage, fauxProvider, fauxThinking, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { LocalAgentHost } from '../src/host.ts'
import { fetchProviderCatalog } from '../src/model-management.ts'
import { PiExecution } from '../src/pi.ts'

const fixtureKey = 'fixture-credential-for-regression'

test('DeepSeek recovers once, retains completed tool history, and resumes a persisted output-limit block', async () => {
  const route = { provider: 'deepseek', model: 'deepseek-flash' }
  const root = await mkdtemp(join(tmpdir(), 'zlo-deepseek-output-'))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  const provider = fauxProvider({ provider: route.provider, models: [{ id: route.model, input: ['text'], reasoning: true, maxTokens: 32_768 }] })
  const execution = new PiExecution(async () => {
    const runtime = await ModelRuntime.create({ authPath: join(root, 'auth.json'), modelsPath: null })
    runtime.registerNativeProvider(provider.provider)
    return runtime
  })
  const budgets: (number | undefined)[] = []
  const efforts: (string | undefined)[] = []
  const thinking = 'thinking fixture kept inside the Pi transcript'
  const truncated = 'truncated reasoning fixture'
  provider.setResponses([
    (_, options) => {
      budgets.push(options?.maxTokens)
      efforts.push(options?.reasoning)
      return fauxAssistantMessage([fauxThinking(thinking), fauxToolCall('list_directory', { path: '.' })], { stopReason: 'toolUse' })
    },
    (_, options) => {
      budgets.push(options?.maxTokens)
      efforts.push(options?.reasoning)
      return fauxAssistantMessage(fauxThinking(truncated), { stopReason: 'length' })
    },
    (context, options) => {
      budgets.push(options?.maxTokens)
      efforts.push(options?.reasoning)
      assert.ok(context.messages.some(message => message.role === 'toolResult' && message.toolName === 'list_directory'))
      assert.ok(JSON.stringify(context).includes(thinking))
      assert.ok(!JSON.stringify(context).includes(truncated))
      return fauxAssistantMessage(fauxThinking('second output-limit fixture'), { stopReason: 'length' })
    },
  ])
  const host = new LocalAgentHost({ directory: join(root, 'state'), execution, harnessMode: 'fast' })
  try {
    const conversation = host.createConversation({ requestId: 'create', workspace, workspaceAccess: 'write', route })
    const { taskId } = await host.sendMessage({ conversationId: conversation.id, requestId: 'message', text: 'Inspect the workspace and create demo.html' })
    await host.idle()
    assert.deepEqual(budgets, [32_768, 32_768, 32_768])
    assert.deepEqual(efforts, ['low', 'low', undefined])
    const task = host.getHistory(taskId)
    assert.equal(task.task.status, 'blocked')
    assert.equal(task.task.reason, 'model_output_limit')
    assert.deepEqual(task.operations.map(item => [item.tool, item.status]), [['list_directory', 'succeeded']])
    assert.match(await readFile(task.session!.path, 'utf8'), /thinking fixture kept inside the Pi transcript/u)
    assert.ok(!JSON.stringify(host.getConversationHistory({ conversationId: conversation.id })).includes(thinking))
    assert.ok(!JSON.stringify(host.events(taskId)).includes(thinking))
    assert.deepEqual(host.events(taskId).filter(event => event.type === 'model.output_recovery')
      .map(event => event.payload.trigger), ['automatic'])

    provider.setResponses([
      (context, options) => {
        efforts.push(options?.reasoning)
        assert.ok(context.messages.some(message => message.role === 'toolResult' && message.toolName === 'list_directory'))
        return fauxAssistantMessage(fauxToolCall('create_text_file', { path: 'demo.html', content: '<p>Done</p>' }), { stopReason: 'toolUse' })
      },
      (_, options) => {
        efforts.push(options?.reasoning)
        return fauxAssistantMessage('Done')
      },
    ])
    assert.equal(host.resumeConversation({ conversationId: conversation.id, taskId, requestId: 'resume' }).accepted, true)
    await host.idle()
    assert.equal(host.getTask(taskId).status, 'succeeded')
    const resumed = host.getHistory(taskId)
    assert.equal(resumed.session?.id, task.session?.id)
    assert.deepEqual(resumed.operations.map(item => [item.tool, item.status]).sort(), [
      ['create_text_file', 'succeeded'], ['list_directory', 'succeeded'],
    ])
    assert.equal(await readFile(join(workspace, 'demo.html'), 'utf8'), '<p>Done</p>')
    assert.deepEqual(efforts, ['low', 'low', undefined, undefined, undefined])
    assert.deepEqual(host.events(taskId).filter(event => event.type === 'model.output_recovery')
      .map(event => event.payload.trigger), ['automatic', 'resume'])
  } finally {
    await host.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('the DeepSeek wire uses Pi defaults, disables thinking for recovery and obeys an explicit request budget', async (t) => {
  const route = { provider: 'deepseek', model: 'deepseek-flash' }
  const cwd = await mkdtemp(join(tmpdir(), 'zlo-deepseek-wire-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const requests: Record<string, unknown>[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    assert.equal(String(input), 'https://api.deepseek.com/chat/completions')
    requests.push(JSON.parse(String(init?.body)))
    const finish = requests.length === 2 ? 'stop' : 'length'
    const common = { id: 'chatcmpl-fixture', object: 'chat.completion.chunk', created: 1, model: route.model }
    const delta = finish === 'stop' ? { content: 'Done' } : { reasoning_content: 'reasoning-only wire fixture' }
    const chunks = [
      { ...common, choices: [{ index: 0, delta, finish_reason: null }] },
      { ...common, choices: [{ index: 0, delta: {}, finish_reason: finish }] },
      { ...common, choices: [], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } },
    ]
    return new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } })
  })
  const execution = new PiExecution()
  await execution.setProviderKey('deepseek', fixtureKey)
  const config = { cwd, sessionDirectory: join(cwd, 'sessions'), route, tools: [], systemPrompt: 'Use concise output.',
    onEvent: () => {} }
  const session = await execution.open({ ...config, canRecoverModelOutput: () => true })
  try {
    assert.deepEqual(await session.run('Return a short answer.'), { status: 'completed', text: 'Done' })
    assert.deepEqual(requests.map(request => [request.max_tokens, request.thinking, request.reasoning_effort]), [
      [384_000, { type: 'enabled' }, 'high'],
      [384_000, { type: 'disabled' }, undefined],
    ])
    assert.ok(!JSON.stringify(requests[1]).includes('reasoning-only wire fixture'))
  } finally {
    await session.dispose()
  }
  const guarded = await execution.open({ ...config, reasoningEffort: 'low', canRecoverModelOutput: () => false,
    reserveRequest(request) {
      assert.equal(request.maxOutputTokens, 384_000)
      assert.equal(request.fixedMaxOutputTokens, false)
      return 12_345
    } })
  try {
    assert.deepEqual(await guarded.run('Return a short answer.'), { status: 'model_output_limit' })
    assert.equal(requests.length, 3)
    assert.deepEqual([requests[2].max_tokens, requests[2].thinking, requests[2].reasoning_effort],
      [12_345, { type: 'enabled' }, 'low'])
  } finally {
    await guarded.dispose()
  }
})

test('the authenticated model catalog uses the fixed provider URL and does not follow redirects', async () => {
  const result = await fetchProviderCatalog('google', fixtureKey, AbortSignal.timeout(2_000), async (url, request) => {
    assert.equal(new URL(String(url)).origin, 'https://generativelanguage.googleapis.com')
    assert.equal(request?.redirect, 'error')
    assert.equal(new Headers(request?.headers).get('x-goog-api-key'), fixtureKey)
    assert.equal(new URL(String(url)).searchParams.get('key'), null)
    return Response.json({ models: [{ name: 'models/gemini-test' }, { name: ['unsafe'] }] })
  })
  assert.deepEqual(result, { connection: 'connected', ids: new Set(['gemini-test']) })
})

test('provider errors and excessive response bodies never cross the management boundary', async () => {
  const unauthorized = await fetchProviderCatalog('openai', fixtureKey, AbortSignal.timeout(2_000), async () =>
    Response.json({ error: `Provider echoed ${fixtureKey}` }, { status: 403 }))
  assert.deepEqual(unauthorized, { connection: 'unauthorized' })
  const oversized = await fetchProviderCatalog('openai', fixtureKey, AbortSignal.timeout(2_000), async () =>
    new Response('X'.repeat(3 * 1024 * 1024)))
  assert.deepEqual(oversized, { connection: 'unavailable' })
})

test('Pi provider key installation, bad update and revocation preserve the credential boundary', async () => {
  const route = { provider: 'deepseek', model: 'deepseek-flash' }
  let probeAuthorized = true
  const pi = new PiExecution(undefined, async (_url, request) => {
    assert.match(new Headers(request?.headers).get('authorization')!, /^Bearer fixture-/u)
    return probeAuthorized ? Response.json({ data: [{ id: route.model }, { id: fixtureKey }] })
      : Response.json({ error: fixtureKey }, { status: 401 })
  })
  const candidate = await pi.validateProviderKey('deepseek', fixtureKey)
  assert.equal(candidate.connection, 'connected')
  assert.deepEqual(candidate.models.map(model => model.route), [route])
  assert.ok(!JSON.stringify(candidate).includes(fixtureKey))
  await pi.setProviderKey('deepseek', fixtureKey)
  await pi.validateRoute(route)
  assert.deepEqual(await pi.discoverModels('deepseek').then(models => models.map(model => model.route)), [route])
  probeAuthorized = false
  assert.equal((await pi.validateProviderKey('deepseek', 'fixture-bad-key')).connection, 'unauthorized')
  await pi.validateRoute(route)
  assert.equal((await pi.testProviderAccount('deepseek')).connection, 'unauthorized')
  await assert.rejects(pi.validateRoute(route), /authorization or model/u)
  await pi.setProviderKey('deepseek', null)
  assert.deepEqual(await pi.discoverModels('deepseek'), [])
  assert.equal((await pi.listProviderAccounts()).find(account => account.id === 'deepseek')?.credential, 'missing')
})
