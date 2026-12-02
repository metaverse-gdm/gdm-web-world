import { expect, it } from 'vitest'
import appSource from '../../app.tsx?raw'
import gardenSource from '../../components/GardenPage.tsx?raw'
import plazaSource from '../../components/PlazaPage.tsx?raw'

it('keeps Three and the scene implementation out of static imports from the app and garden', () => {
  for (const source of [appSource, gardenSource, plazaSource]) {
    expect(source).not.toMatch(/import\s+(?!type\b)[^;\n]+\s+from\s+['"](?:three|@pixiv\/three-vrm|[^'"]*plaza\/(?:scene|vrm))['"]/)
  }
  expect(plazaSource).toContain("import('three')")
  expect(plazaSource).toContain("import('../lib/plaza/scene')")
})
