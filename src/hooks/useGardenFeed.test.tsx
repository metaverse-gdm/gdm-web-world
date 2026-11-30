import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { approve, identities, upsert } from '../test/fixtures'
import { deriveCatalog } from '../lib/catalogStore'
import { initLastVisit } from '../lib/lastVisit'
import type { Runtime } from '../lib/runtime'
import { useGardenFeed } from './useGardenFeed'

afterEach(() => { localStorage.clear(); vi.restoreAllMocks() })

it('subscribes to the live catalog with the previous visit and local viewer as defaults', async () => {
  const [viewer, author] = await identities()
  const records = [
    await approve(viewer, author, 'member', 10),
    await upsert(viewer, { projectId: crypto.randomUUID(), createdAt: 40, updatedAt: 40 }),
  ]
  let catalog = deriveCatalog(records, [viewer.did], 100)
  let listener: (() => void) | undefined
  const unsubscribe = vi.fn()
  const runtime = {
    getCatalog: () => catalog, getSelf: () => ({ id: viewer.did }),
    subscribe: (callback: () => void) => { listener = callback; return unsubscribe },
  } as unknown as Runtime
  const host = document.body.appendChild(document.createElement('div'))
  localStorage.setItem('gdm-world:last-visit:v1', '30')
  const stop = initLastVisit()
  function Feed() {
    const events = useGardenFeed(runtime)
    return <div>{events.map(event => event.type).join(',')}</div>
  }
  try {
    act(() => render(<Feed />, host))
    expect(host.textContent).toBe('')
    const project = await upsert(author, { createdAt: 50, updatedAt: 50 })
    act(() => {
      catalog = deriveCatalog([...records, project], [viewer.did], 100)
      listener?.()
    })
    expect(host.textContent).toBe('project.published')
  } finally {
    act(() => render(null, host))
    host.remove()
    stop()
  }
  expect(unsubscribe).toHaveBeenCalledOnce()
})
