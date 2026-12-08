import { cp, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const runtimeDir = join(root, 'desktop', 'stage', 'runtime')

await rm(runtimeDir, { recursive: true, force: true })
await mkdir(join(runtimeDir, 'host'), { recursive: true })
await mkdir(join(runtimeDir, 'shared'), { recursive: true })
await mkdir(join(runtimeDir, 'web'), { recursive: true })

await cp(join(root, 'host', 'package.json'), join(runtimeDir, 'host', 'package.json'))
await cp(join(root, 'host', 'src'), join(runtimeDir, 'host', 'src'), { recursive: true })
await cp(join(root, 'host', 'node_modules'), join(runtimeDir, 'host', 'node_modules'), { recursive: true, dereference: true })

await cp(join(root, 'shared', 'package.json'), join(runtimeDir, 'shared', 'package.json'))
await cp(join(root, 'shared', 'diagnostics.ts'), join(runtimeDir, 'shared', 'diagnostics.ts'))
await cp(join(root, 'shared', 'loopback-http.ts'), join(runtimeDir, 'shared', 'loopback-http.ts'))
await cp(join(root, 'shared', 'contracts'), join(runtimeDir, 'shared', 'contracts'), { recursive: true })

await cp(join(root, 'web', 'dist'), join(runtimeDir, 'web', 'dist'), { recursive: true })

console.log('Staged desktop runtime into', runtimeDir)
