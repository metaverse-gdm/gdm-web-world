export function glb(extensions: Record<string, unknown>) {
  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, extensions }))
  const length = Math.ceil(json.length / 4) * 4
  const bytes = new Uint8Array(20 + length).fill(32)
  const header = new DataView(bytes.buffer)
  for (const [i, value] of [0x46546c67, 2, bytes.length, length, 0x4e4f534a].entries()) header.setUint32(i * 4, value, true)
  bytes.set(json, 20)
  return bytes
}
export const modernMeta = { name: 'Garden model', authors: ['Sora'], licenseUrl: 'https://vrm.dev/licenses/1.0/' }
export const modernVrm = (meta: unknown = modernMeta) => glb({ VRMC_vrm: { specVersion: '1.0', meta } })
export const legacyVrm = (meta: unknown) => glb({ VRM: { meta } })
export const sealedRef = (cid: string) => cid + '.' + 'A'.repeat(43)
