// @vitest-environment node
import { expect, it } from 'vitest'
import { build } from 'vite'

it('keeps both Three and three-vrm outside the home entry static chunk graph', async () => {
  const result = await build({ logLevel: 'silent', build: { write: false, reportCompressedSize: false } })
  if (!('output' in result)) throw new Error('Expected a single client build')
  const chunks = result.output.filter(chunk => chunk.type === 'chunk')
  const byFile = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
  const main = chunks.find(chunk => chunk.isEntry)!
  const plaza = chunks.find(chunk => chunk.facadeModuleId?.endsWith('/plaza/scene.ts'))!
  const vrm = chunks.find(chunk => chunk.facadeModuleId?.endsWith('/plaza/vrm.ts'))!
  const threeChunks = chunks.filter(chunk => Object.keys(chunk.modules).some(id => /\/node_modules\/three\//.test(id)))
  const vrmChunks = chunks.filter(chunk => Object.keys(chunk.modules).some(id => /\/node_modules\/@pixiv\/three-vrm/.test(id)))
  expect(threeChunks.length).toBeGreaterThan(0)
  expect(vrmChunks.length).toBeGreaterThan(0)
  const reachable = new Set<string>()
  function visit(file: string) {
    if (reachable.has(file)) return
    reachable.add(file)
    byFile.get(file)?.imports.forEach(visit)
  }
  visit(main.fileName)
  expect([...threeChunks, ...vrmChunks].some(chunk => reachable.has(chunk.fileName))).toBe(false)
  expect(main.dynamicImports).toContain(plaza.fileName)
  expect(plaza.dynamicImports).toContain(vrm.fileName)
}, 60_000)
