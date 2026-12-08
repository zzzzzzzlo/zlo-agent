import { app, BrowserWindow, shell } from 'electron'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      server.close(() => resolvePort(port))
    })
  })
}

function resolveRuntimeRoot() {
  if (app.isPackaged) return join(process.resourcesPath, 'runtime')
  return resolve(fileURLToPath(new URL('..', import.meta.url)))
}

function spawnHost(runtimeRoot, hostPort, token) {
  const cliPath = join(runtimeRoot, 'host', 'src', 'cli.ts')
  const dataDir = join(app.getPath('userData'), 'agent-data')
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', cliPath, '--pi', '--data', dataDir],
    {
      cwd: join(runtimeRoot, 'host'),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        ZLO_TELEMETRY_TOKEN: token,
        ZLO_TELEMETRY_PORT: String(hostPort),
        ZLO_CONTROL_HTTP: '1',
      },
    },
  )

  const ready = new Promise((resolveReady) => {
    let settled = false
    const done = () => {
      if (!settled) {
        settled = true
        resolveReady()
      }
    }
    const timer = setTimeout(done, 8000)
    let buf = ''
    child.stdout?.on('data', chunk => {
      buf += chunk.toString('utf8')
      if (buf.includes('"kind":"ready"')) {
        clearTimeout(timer)
        done()
      }
    })
    child.once('exit', () => {
      clearTimeout(timer)
      done()
    })
  })

  return { child, ready }
}

function startLocalUiServer(webDistDir, hostPort, token) {
  return new Promise((resolveServer, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
        if (reqUrl.pathname.startsWith('/api/host/')) {
          const upstreamPath = '/v1/' + reqUrl.pathname.slice('/api/host/'.length) + reqUrl.search
          const upstream = http.request({
            hostname: '127.0.0.1',
            port: hostPort,
            path: upstreamPath,
            method: req.method,
            headers: {
              ...req.headers,
              host: `127.0.0.1:${hostPort}`,
              authorization: `Bearer ${token}`,
            },
          }, upstreamRes => {
            res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers)
            upstreamRes.pipe(res)
          })
          upstream.on('error', () => {
            if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: 'Host 暂不可用' }))
          })
          req.on('close', () => upstream.destroy())
          req.pipe(upstream)
          return
        }

        const rel = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '')
        const safePath = resolve(webDistDir, normalize(rel))
        if (!safePath.startsWith(webDistDir)) {
          res.writeHead(403)
          res.end('Forbidden')
          return
        }
        let target = safePath
        let data
        try {
          data = await readFile(target)
        } catch {
          target = join(webDistDir, 'index.html')
          data = await readFile(target)
        }
        res.writeHead(200, { 'content-type': MIME[extname(target)] || 'application/octet-stream' })
        res.end(data)
      } catch {
        if (!res.headersSent) res.writeHead(500)
        res.end('Internal Error')
      }
    })
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      resolveServer({ server, origin: `http://127.0.0.1:${port}` })
    })
  })
}

let hostChild = null
let uiServer = null

function stopHost() {
  if (!hostChild || hostChild.killed) return
  try {
    hostChild.stdin?.write(JSON.stringify({ schemaVersion: 1, type: 'exit' }) + '\n')
  } catch { /* ignore */ }
  const pid = hostChild.pid
  setTimeout(() => {
    if (hostChild && !hostChild.killed && pid) {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true })
      } else {
        try { hostChild.kill('SIGKILL') } catch { /* ignore */ }
      }
    }
  }, 1200)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let mainWindow = null

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    const runtimeRoot = resolveRuntimeRoot()
    const hostPort = await getFreePort()
    const token = randomBytes(32).toString('base64url')
    const { child, ready } = spawnHost(runtimeRoot, hostPort, token)
    hostChild = child
    await ready

    const webDistDir = join(runtimeRoot, 'web', 'dist')
    const started = await startLocalUiServer(webDistDir, hostPort, token)
    uiServer = started.server

    mainWindow = new BrowserWindow({
      width: 1220,
      height: 820,
      minWidth: 920,
      minHeight: 620,
      title: 'Zlo Agent',
      backgroundColor: '#f8f8f9',
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })

    await mainWindow.loadURL(started.origin)
  })

  app.on('before-quit', () => {
    stopHost()
    uiServer?.close()
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
