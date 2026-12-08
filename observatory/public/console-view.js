import { el, link, panel } from './components.js'

let activeStreamController = null

export function stopConsoleStream() {
  activeStreamController?.abort()
  activeStreamController = null
}

function parseSseBlock(block, onEvent) {
  let eventName = 'message'
  const dataLines = []
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue
    if (line.startsWith('event:')) eventName = line.slice(6).trim()
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
  }
  if (!dataLines.length) return
  try {
    onEvent(eventName, JSON.parse(dataLines.join('\n')))
  } catch { /* ignore malformed frame */ }
}

async function connectSse(taskId, token, onEvent, onStatus) {
  stopConsoleStream()
  const controller = new AbortController()
  activeStreamController = controller
  onStatus('正在连接实时事件流...')
  try {
    const response = await fetch('/api/control/tasks/' + encodeURIComponent(taskId) + '/stream?after=0', {
      headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
    })
    if (!response.ok || !response.body) {
      onStatus('无法连接实时流 (HTTP ' + response.status + ')')
      return
    }
    onStatus('实时流已连接 · 任务 ' + taskId)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let boundary = buffer.indexOf('\n\n')
        while (boundary >= 0) {
          const block = buffer.slice(0, boundary).replace(/\r/g, '')
          buffer = buffer.slice(boundary + 2)
          parseSseBlock(block, onEvent)
          boundary = buffer.indexOf('\n\n')
        }
      }
    } finally {
      reader.releaseLock()
    }
  } catch (error) {
    if (!controller.signal.aborted) onStatus('实时流断开：' + (error?.message ?? '网络错误'))
  }
}

export function consoleView(tasks, { request, getToken, notify, refresh }) {
  let currentTaskId = tasks[0]?.id ?? ''
  const outputPre = el('pre', { className: 'console-output', style: 'white-space:pre-wrap;max-height:320px;overflow:auto;padding:12px;border-radius:10px;background:rgba(15,23,42,0.06);font-family:ui-monospace,Consolas,monospace;font-size:13px;line-height:1.55' }, '提交或选择一个任务后，这里会实时显示模型流式输出。')
  const eventList = el('ul', { className: 'console-events', style: 'list-style:none;padding:0;margin:0;max-height:260px;overflow:auto;display:grid;gap:6px;font-size:13px' })
  const streamStatus = el('span', { className: 'muted', style: 'font-size:12px' }, currentTaskId ? '待连接：' + currentTaskId : '暂无活动任务')
  const traceLinkWrap = el('span', {})

  function updateTraceLink(taskId) {
    traceLinkWrap.replaceChildren(taskId ? link('打开 DAG / Judgment Trace', 'traces', { task: taskId }) : '')
  }

  function appendEvent(ev) {
    const summary = [
      ev.type,
      ev.nodeId ? 'node=' + ev.nodeId.slice(0, 8) : '',
      ev.payload?.status ? 'status=' + ev.payload.status : '',
      ev.payload?.point ? 'jev=' + ev.payload.point : '',
      ev.payload?.tool ? 'tool=' + ev.payload.tool : '',
    ].filter(Boolean).join(' · ')
    const li = el('li', { style: 'padding:6px 10px;border-radius:8px;background:rgba(15,23,42,0.04);display:flex;justify-content:space-between;gap:12px' },
      el('code', {}, summary),
      el('span', { className: 'muted' }, '#' + (ev.seq ?? '-')),
    )
    eventList.prepend(li)
    while (eventList.children.length > 80) eventList.lastElementChild?.remove()
  }

  function watchTask(taskId) {
    currentTaskId = taskId
    updateTraceLink(taskId)
    outputPre.textContent = ''
    eventList.replaceChildren()
    if (!taskId) return
    void connectSse(taskId, getToken(), (name, data) => {
      if (name === 'delta' && typeof data?.delta === 'string') {
        outputPre.textContent += data.delta
        outputPre.scrollTop = outputPre.scrollHeight
      } else if (name === 'task') {
        appendEvent(data)
      }
    }, text => { streamStatus.textContent = text })
  }

  const goalInput = el('textarea', { name: 'goal', rows: 3, required: true, placeholder: '输入 Coding 任务目标（例如：分析仓库架构并补齐单元测试）...', style: 'width:100%;padding:10px;border-radius:8px;border:1px solid rgba(15,23,42,0.16);font:inherit' })
  const cwdInput = el('input', { name: 'cwd', required: true, placeholder: '工作区绝对路径（例如 D:\\zlo1agent）', style: 'width:100%;padding:8px 10px;border-radius:8px;border:1px solid rgba(15,23,42,0.16)' })
  const accessSelect = el('select', { name: 'workspaceAccess', style: 'padding:8px 10px;border-radius:8px;border:1px solid rgba(15,23,42,0.16)' },
    el('option', { value: 'write' }, 'write（读写文件）'),
    el('option', { value: 'read' }, 'read（仅只读）'),
    el('option', { value: 'trusted' }, 'trusted（允许运行命令/Git）'),
  )
  const providerInput = el('input', { name: 'provider', placeholder: '可选 Provider（如 deepseek）', style: 'padding:8px 10px;border-radius:8px;border:1px solid rgba(15,23,42,0.16)' })
  const modelInput = el('input', { name: 'model', placeholder: '可选 Model（如 deepseek-chat）', style: 'padding:8px 10px;border-radius:8px;border:1px solid rgba(15,23,42,0.16)' })
  const submitBtn = el('button', { type: 'submit', className: 'button primary' }, '提交任务')

  const createForm = el('form', { style: 'display:grid;gap:10px' },
    el('label', { style: 'display:grid;gap:4px' }, el('span', {}, '任务目标'), goalInput),
    el('div', { style: 'display:grid;grid-template-columns:2fr 1fr;gap:10px' },
      el('label', { style: 'display:grid;gap:4px' }, el('span', {}, '工作区路径'), cwdInput),
      el('label', { style: 'display:grid;gap:4px' }, el('span', {}, '权限级别'), accessSelect),
    ),
    el('div', { style: 'display:grid;grid-template-columns:1fr 1fr auto;gap:10px;align-items:end' },
      el('label', { style: 'display:grid;gap:4px' }, el('span', {}, 'Provider（留空走默认）'), providerInput),
      el('label', { style: 'display:grid;gap:4px' }, el('span', {}, 'Model（留空走默认）'), modelInput),
      submitBtn,
    ),
  )

  createForm.addEventListener('submit', async event => {
    event.preventDefault()
    submitBtn.disabled = true
    try {
      const payload = {
        goal: goalInput.value.trim(),
        cwd: cwdInput.value.trim(),
        workspaceAccess: accessSelect.value,
        ...(providerInput.value.trim() && modelInput.value.trim()
          ? { route: { provider: providerInput.value.trim(), model: modelInput.value.trim() } } : {}),
      }
      const created = await request('/api/control/tasks', { body: payload })
      notify('任务已创建：' + created.taskId, 'good', true)
      watchTask(created.taskId)
      void refresh({ forced: true })
    } catch (error) {
      notify('提交任务失败（请确认 Host 已开启控制接口）：' + (error?.statusCode ?? ''), 'bad')
    } finally {
      submitBtn.disabled = false
    }
  })

  const steerInput = el('input', { placeholder: '向当前任务追加指令（Steer）...', style: 'flex:1;padding:8px 10px;border-radius:8px;border:1px solid rgba(15,23,42,0.16)' })
  const steerBtn = el('button', { type: 'button', className: 'button' }, '追加指令')
  const stopBtn = el('button', { type: 'button', className: 'button subtle' }, '停止任务')
  const resumeBtn = el('button', { type: 'button', className: 'button subtle' }, '恢复任务')

  steerBtn.addEventListener('click', async () => {
    if (!currentTaskId || !steerInput.value.trim()) return
    try {
      await request('/api/control/tasks/' + encodeURIComponent(currentTaskId) + '/instruction', { body: { text: steerInput.value.trim() } })
      steerInput.value = ''
      notify('已发送补充指令。', 'good', true)
    } catch { notify('发送补充指令失败。', 'bad') }
  })
  stopBtn.addEventListener('click', async () => {
    if (!currentTaskId) return
    try {
      await request('/api/control/tasks/' + encodeURIComponent(currentTaskId) + '/stop', { body: {} })
      notify('已发送停止信号。', 'good', true)
    } catch { notify('停止任务失败。', 'bad') }
  })
  resumeBtn.addEventListener('click', async () => {
    if (!currentTaskId) return
    try {
      await request('/api/control/tasks/' + encodeURIComponent(currentTaskId) + '/resume', { body: {} })
      notify('已请求恢复任务。', 'good', true)
      watchTask(currentTaskId)
    } catch { notify('恢复任务失败。', 'bad') }
  })

  const taskSelector = el('select', { style: 'padding:6px 10px;border-radius:8px;border:1px solid rgba(15,23,42,0.16)' },
    el('option', { value: '' }, '选择历史/活动任务...'),
    ...tasks.slice(0, 30).map(task => el('option', { value: task.id, selected: task.id === currentTaskId },
      task.id.slice(0, 8) + ' · ' + task.status + ' · ' + (task.goal ?? '').slice(0, 36))),
  )
  taskSelector.addEventListener('change', () => {
    if (taskSelector.value) watchTask(taskSelector.value)
  })

  updateTraceLink(currentTaskId)

  const controlBar = el('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px' },
    taskSelector, steerInput, steerBtn, stopBtn, resumeBtn, traceLinkWrap,
  )

  return el('div', { className: 'stack', style: 'display:grid;gap:16px' },
    panel('提交新任务', createForm),
    panel('实时执行流与控制', el('div', { style: 'display:grid;gap:10px' },
      controlBar,
      streamStatus,
      outputPre,
      el('h3', { style: 'margin:8px 0 4px;font-size:14px' }, '实时事件（DAG / 工具 / JEV 判定）'),
      eventList,
    )),
  )
}
