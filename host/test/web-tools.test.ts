import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BraveSearch, DeepSeekFetch, DeepSeekSearch, HackerNewsSearch, PublicWebClient, cleanWebText, createWebTools, extractWebText, isPublicWebAddress, publicWebUrl } from '../src/web-tools.ts'
import type { WebClient, WebResponse } from '../src/web-tools.ts'
import type { CodingWorkspace } from '../src/workspace.ts'

const publicV4 = { address: '1.1.1.1', family: 4 }
const publicV6 = { address: '2606:4700:4700::1111', family: 6 }
const response: WebResponse = { status: 200, contentType: 'text/html', body: Buffer.from('<main><p>Example</p></main>') }

test('public web policy rejects non-HTTPS, credential-bearing and internal URLs', (t) => {
  const envSecret = 'zlowebsubdomainsecret9911'
  process.env.ZLO_WEB_URL_TEST_API_KEY = envSecret
  t.after(() => { delete process.env.ZLO_WEB_URL_TEST_API_KEY })
  for (const url of [
    'http://example.com/', 'https://example.com:444/', 'https://root:secret@example.com/',
    'https://localhost/', 'https://metadata.google.internal/', 'https://169.254.169.254/',
    'https://0177.0.0.1/', 'https://[::ffff:127.0.0.1]/', 'https://example.com/?session_id=hidden',
    'https://example.com/?x=%73%6b%2dthis_is_a_test_fixture_key',
    'https://sk-fixturesecretkey12345678.example.com/',
    `https://${envSecret}.example.com/docs`,
  ]) assert.throws(() => publicWebUrl(url), /policy/, url)
  assert.equal(publicWebUrl('https://example.com:443/?q=patch#heading').href, 'https://example.com/?q=patch')
})

test('address policy accepts ordinary public routes and rejects mapped, special and private DNS answers', () => {
  assert.ok(isPublicWebAddress(publicV4))
  assert.ok(isPublicWebAddress(publicV6))
  for (const address of ['127.0.0.1', '169.254.169.254', '168.63.129.16', '192.168.1.2', '100.100.100.200',
    '::ffff:8.8.8.8', '::1', 'fd00:ec2::254', 'fe80::1%eth0', '2002:c0a8:101::', '64:ff9b::a9fe:a9fe', '2001:db8::1']) {
    assert.equal(isPublicWebAddress({ address, family: address.includes(':') ? 6 : 4 }), false, address)
  }
})

test('public transport rejects mixed DNS sets, reuses a pinned address on retry, and checks redirects anew', async () => {
  const attempts: string[] = []
  const mixed = new PublicWebClient({
    resolve: async () => [publicV4, { address: '::1', family: 6 }],
    send: async url => { attempts.push(url.href); return response },
  })
  await assert.rejects(mixed.get('https://example.com/'), /policy/)
  assert.equal(attempts.length, 0)

  let resolutions = 0
  const pinned = new PublicWebClient({
    resolve: async () => ++resolutions === 1 ? [publicV4, publicV6] : [{ address: '127.0.0.1', family: 4 }],
    send: async (url, address) => {
      attempts.push(url.href)
      assert.deepEqual(address, publicV4)
      return attempts.length === 1 ? { ...response, status: 503 } : response
    },
  })
  assert.equal((await pinned.get('https://example.com/')).status, 200)
  assert.equal(resolutions, 1)
  assert.equal(attempts.length, 2)

  const redirect = new PublicWebClient({
    resolve: async hostname => hostname === 'example.com' ? [publicV4] : [{ address: '169.254.169.254', family: 4 }],
    send: async url => {
      assert.equal(url.hostname, 'example.com')
      return { ...response, status: 302, location: 'https://redirect.example.net/private' }
    },
  })
  await assert.rejects(redirect.get('https://example.com/'), /policy/)
  await assert.rejects(redirect.get('https://example.com/', { allowedOrigin: 'https://example.com' }), /policy/)
})

test('public transport bounds response size and settles on abort even if DNS has not finished', async () => {
  const limited = new PublicWebClient({ resolve: async () => [publicV4], send: async () => response })
  await assert.rejects(limited.get('https://example.com/', { maxBytes: 1 }), /limit/)
  const slow = new PublicWebClient({
    resolve: () => new Promise(() => {}),
    send: async () => { throw new Error('Should not send') },
  })
  const abort = new AbortController()
  const result = slow.get('https://example.com/', { signal: abort.signal })
  abort.abort()
  await assert.rejects(result, /timeout/)
})

test('web tools extract useful source data and use a replaceable keyless search provider', async () => {
  const client: WebClient = {
    async get(input) {
      const url = new URL(input)
      if (url.hostname === 'hn.algolia.com') {
        assert.equal(url.searchParams.get('query'), 'type systems')
        return { ...response, url, body: Buffer.from(JSON.stringify({ hits: [
          { objectID: '123', title: 'Type system', url: 'https://example.com/types', story_text: '<span>Types</span> &amp; rules' },
        ] })) }
      }
      return { ...response, url,
        body: Buffer.from('<title>Source &amp; record</title><nav>menu</nav><main><h1>Main</h1><script>discard()</script><p> Evidence </p></main>') }
    },
  }
  const tools = createWebTools({} as CodingWorkspace, { client, provider: new HackerNewsSearch(client) })
  const search = tools.find(tool => tool.name === 'web_search')!
  const fetch = tools.find(tool => tool.name === 'web_fetch')!
  assert.equal(search.policy?.approval, 'network')
  assert.equal(fetch.policy?.approval, 'network')
  assert.deepEqual(await search.execute('search', { query: 'type systems' }), {
    ok: true, untrusted: true,
    results: [{ url: 'https://example.com/types', title: 'Type system', snippet: 'Types & rules',
      source: 'Hacker News via Algolia', sourceUrl: 'https://news.ycombinator.com/item?id=123' }],
  })
  assert.deepEqual(await fetch.execute('fetch', { url: 'https://example.com/info?lang=en' }), {
    ok: true, untrusted: true, url: 'https://example.com/info', source: 'example.com', title: 'Source & record', text: 'Main Evidence',
  })
  assert.deepEqual(extractWebText('<article>hello <style>not shown</style>test</article>', 9), { title: '', text: 'hello tes' })
  assert.equal(cleanWebText('Set-Cookie: session=example-fixture', 128), '[redacted]')
})

test('Brave provider uses its fixed HTTPS web endpoint and bounded source fields', async () => {
  const provider = new BraveSearch('test-fixture', {
    async get(input, options) {
      const url = new URL(input)
      assert.equal(url.origin + url.pathname, 'https://api.search.brave.com/res/v1/web/search')
      assert.equal(options?.allowedOrigin, url.origin)
      assert.equal(url.searchParams.get('q'), 'a search query')
      assert.equal(url.href.includes('test-fixture'), false)
      return { ...response, url, body: Buffer.from(JSON.stringify({ web: { results: [
        { title: 'Result', url: 'https://example.com/', description: '<strong>Example</strong>' },
      ] } })) }
    },
  })
  assert.deepEqual(await provider.search('a search query', 2), [
    { title: 'Result', url: 'https://example.com/', snippet: 'Example', source: 'Brave Search' },
  ])
})

test('web_fetch handles Markdown, JSON and XML safely and web_search clarifies keyless fallback', async () => {
  const client: WebClient = {
    async get(input) {
      const url = new URL(input)
      if (url.hostname === 'hn.algolia.com') {
        return { url, status: 200, contentType: 'application/json', body: Buffer.from(JSON.stringify({ hits: [] })) }
      }
      if (url.pathname === '/doc.md') {
        return {
          url, status: 200, contentType: 'text/markdown; charset=utf-8',
          body: Buffer.from('# Guide Title\n\nParagraph 1\n\nAuthorization: Bearer secret-markdown-token\n\n```ts\nconst x = 1\n```\n'),
        }
      }
      if (url.pathname === '/api.json') {
        return {
          url, status: 200, contentType: 'application/problem+json',
          body: Buffer.from(JSON.stringify({ ok: true, api_key: 'should-be-redacted', items: [{ name: 'alpha' }] })),
        }
      }
      if (url.pathname === '/bad.json') {
        return { url, status: 200, contentType: 'application/json', body: Buffer.from('{not-json') }
      }
      if (url.pathname === '/feed.xml') {
        return {
          url, status: 200, contentType: 'application/xml',
          body: Buffer.from('<?xml version="1.0"?><feed><entry>hello</entry><secret>token=abcd1234</secret></feed>'),
        }
      }
      return { url, status: 200, contentType: 'application/octet-stream', body: Buffer.from([1, 2, 3]) }
    },
  }
  const previousKey = process.env.ZLO_AGENT_BRAVE_SEARCH_API_KEY
  delete process.env.ZLO_AGENT_BRAVE_SEARCH_API_KEY
  try {
    const tools = createWebTools({} as CodingWorkspace, { client })
    const search = tools.find(tool => tool.name === 'web_search')!
    const fetch = tools.find(tool => tool.name === 'web_fetch')!
    assert.match(search.description, /Hacker News.*ZLO_AGENT_BRAVE_SEARCH_API_KEY/u)

    const emptySearch = await search.execute('s1', { query: 'obscure query with zero hits' }) as {
      ok: boolean; untrusted: boolean; results: unknown[]; provider?: string; notice?: string
    }
    assert.equal(emptySearch.ok, true)
    assert.equal(emptySearch.untrusted, true)
    assert.deepEqual(emptySearch.results, [])
    assert.equal(emptySearch.provider, 'hacker_news')
    assert.match(emptySearch.notice ?? '', /ZLO_AGENT_BRAVE_SEARCH_API_KEY/u)

    const md = await fetch.execute('f-md', { url: 'https://example.com/doc.md' }) as {
      ok: boolean; untrusted: boolean; title: string; text: string
    }
    assert.equal(md.ok, true)
    assert.equal(md.untrusted, true)
    assert.equal(md.title, 'Guide Title')
    assert.match(md.text, /# Guide Title\n\nParagraph 1/u)
    assert.match(md.text, /\[redacted\]/u)
    assert.doesNotMatch(md.text, /secret-markdown-token/u)

    const json = await fetch.execute('f-json', { url: 'https://example.com/api.json' }) as {
      ok: boolean; untrusted: boolean; text: string
    }
    assert.equal(json.ok, true)
    assert.equal(json.untrusted, true)
    assert.deepEqual(JSON.parse(json.text), { ok: true, api_key: '[redacted]', items: [{ name: 'alpha' }] })

    const badJson = await fetch.execute('f-bad-json', { url: 'https://example.com/bad.json' }) as { ok: boolean }
    assert.equal(badJson.ok, false)

    const xml = await fetch.execute('f-xml', { url: 'https://example.com/feed.xml' }) as {
      ok: boolean; untrusted: boolean; text: string
    }
    assert.equal(xml.ok, true)
    assert.match(xml.text, /<feed><entry>hello<\/entry>/u)
    assert.doesNotMatch(xml.text, /abcd1234/u)

    const bin = await fetch.execute('f-bin', { url: 'https://example.com/data.bin' }) as { ok: boolean }
    assert.equal(bin.ok, false)

    // Invalid inputs must not consume rate-limit quota.
    for (let i = 0; i < 15; i++) {
      assert.equal((await fetch.execute('invalid-' + i, { url: 'http://127.0.0.1/' }) as { ok: boolean }).ok, false)
    }
    assert.equal((await fetch.execute('still-allowed', { url: 'https://example.com/doc.md' }) as { ok: boolean }).ok, true)
  } finally {
    if (previousKey !== undefined) process.env.ZLO_AGENT_BRAVE_SEARCH_API_KEY = previousKey
  }
})

test('DeepSeekSearch and DeepSeekFetch call official DeepSeek tool endpoints with isolated per-instance quota', async () => {
  const calls: { url: string; auth: string | null; body: Record<string, unknown> }[] = []
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input)
    const headers = new Headers(init?.headers)
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    calls.push({ url, auth: headers.get('authorization'), body })
    if (url.endsWith('/v1/tools/search')) {
      return new Response(JSON.stringify({
        results: [{ title: 'DeepSeek Docs', url: 'https://api-docs.deepseek.com/guides/search', snippet: 'Official search guide' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({
      title: 'DeepSeek Search Guide',
      markdown: '# Search Guide\n\nUse POST /v1/tools/search',
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const [searchTool, fetchTool] = createWebTools({} as CodingWorkspace, {
    provider: new DeepSeekSearch('sk-deepseek-fixture-key', mockFetch),
    fetcher: new DeepSeekFetch('sk-deepseek-fixture-key', mockFetch),
    rateLimit: { maxPerMinute: 2, maxConcurrent: 2 },
  })
  const searchResult = await searchTool.execute('ds-1', { query: 'DeepSeek search API', limit: 3 }) as {
    ok: boolean; untrusted: boolean; results: { title: string; url: string; source: string }[]
  }
  assert.equal(searchResult.ok, true)
  assert.equal(searchResult.untrusted, true)
  assert.equal(searchResult.results.length, 1)
  assert.equal(searchResult.results[0].source, 'DeepSeek Search')
  assert.equal(calls[0].url, 'https://api.deepseek.com/v1/tools/search')
  assert.equal(calls[0].auth, 'Bearer sk-deepseek-fixture-key')
  assert.deepEqual(calls[0].body, { query: 'DeepSeek search API', count: 3, need_content: false })

  const fetchResult = await fetchTool.execute('ds-2', { url: 'https://api-docs.deepseek.com/guides/search' }) as {
    ok: boolean; untrusted: boolean; title: string; text: string
  }
  assert.equal(fetchResult.ok, true)
  assert.equal(fetchResult.untrusted, true)
  assert.equal(fetchResult.title, 'DeepSeek Search Guide')
  assert.match(fetchResult.text, /POST \/v1\/tools\/search/u)
  assert.equal(calls[1].url, 'https://api.deepseek.com/v1/tools/fetch')

  // Exhausting this instance's quota (2/min) must not block a separate tool instance.
  const throttled = await searchTool.execute('ds-3', { query: 'rate limited' }) as { ok: boolean; error: string }
  assert.equal(throttled.ok, false)
  assert.match(throttled.error, /rate or concurrency limit/u)

  const [independentSearch] = createWebTools({} as CodingWorkspace, {
    provider: new DeepSeekSearch('sk-deepseek-fixture-key', mockFetch),
  })
  const independentResult = await independentSearch.execute('ds-4', { query: 'independent instance' }) as { ok: boolean }
  assert.equal(independentResult.ok, true)
})
