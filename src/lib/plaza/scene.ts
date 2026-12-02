import type { CanvasTexture, Color, InstancedMesh, Mesh, Sprite, Vector3, WebGLRenderer } from 'three'
import type { BillboardMember } from './members'
import { createWander, PLAZA_CAP, plazaSlots, seededRandom } from './wander'
import type { AvatarRig } from './vrm'
import { createVrmSource } from '../identity/vrmSource'
import { createVrmQueue, VRM_DESKTOP_CAP, VRM_MOBILE_CAP } from './vrmQueue'

type Three = typeof import('three')
type Labels = { online: string; offline: string; ai: string }
type LoadImage = (cid: string, legacy?: boolean) => Promise<string>
type Entry = {
  member: BillboardMember
  slot: number
  wander: ReturnType<typeof createWander>
  sprite: Sprite
  texture: CanvasTexture
  imageCanvas: HTMLCanvasElement
  label: HTMLButtonElement
  imageVersion: number
  rig?: AvatarRig
  pick?: Mesh
}

export type PlazaScene = {
  setMembers(members: readonly BillboardMember[], labels: Labels): void
  updateTheme(): void
  zoom(delta: number): void
  dispose(): void
}

export function createPlazaScene(three: Three, canvas: HTMLCanvasElement, overlay: HTMLElement,
  loadImage: LoadImage, select: (did: string) => void, onLost: () => void,
  source = createVrmSource(), blocks: () => ReadonlySet<string> = () => new Set()): PlazaScene {
  const context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'low-power' })
  if (!context) throw new Error('WebGL2 unavailable')
  const renderer: WebGLRenderer = new three.WebGLRenderer({ canvas, context, antialias: true })
  const scene = new three.Scene()
  const camera = new three.PerspectiveCamera(44, 1, .1, 110)
  const target = new three.Vector3(0, 1, 0)
  const fog = new three.FogExp2(0xffffff, .033)
  scene.fog = fog
  const sky = new three.Color()
  scene.background = sky
  const groundMaterial = new three.MeshStandardMaterial({ roughness: 1 })
  const pathMaterial = new three.MeshStandardMaterial({ roughness: 1 })
  const leafMaterial = new three.MeshStandardMaterial({ roughness: 1 })
  const trunkMaterial = new three.MeshStandardMaterial({ roughness: 1 })
  const stoneMaterial = new three.MeshStandardMaterial({ roughness: .95 })
  const flowerMaterial = new three.MeshStandardMaterial({ roughness: 1 })
  const ambient = new three.HemisphereLight(0xffffff, 0xffffff, 1.5)
  const sun = new three.DirectionalLight(0xffffff, 1.7)
  sun.position.set(-8, 15, 9)
  scene.add(ambient, sun)

  const floor = new three.Mesh(new three.PlaneGeometry(180, 180), groundMaterial)
  floor.rotation.x = -Math.PI / 2
  scene.add(floor)
  const clearing = new three.Mesh(new three.CircleGeometry(13.6, 96), pathMaterial)
  clearing.rotation.x = -Math.PI / 2
  clearing.position.y = .012
  scene.add(clearing)
  const border = new three.Mesh(new three.RingGeometry(13.5, 13.9, 96), stoneMaterial)
  border.rotation.x = -Math.PI / 2
  border.position.y = .025
  scene.add(border)

  // A low-poly ring of flowering trees, stones and petals frames the clearing.
  // Instance repeating objects rather than creating a draw call for each.
  const trees = 18, random = seededRandom('plaza-garden')
  const trunks = new three.InstancedMesh(new three.CylinderGeometry(.15, .26, 1, 7), trunkMaterial, trees)
  const leaves = new three.InstancedMesh(new three.IcosahedronGeometry(1, 1), leafMaterial, trees * 3)
  const stones = new three.InstancedMesh(new three.DodecahedronGeometry(1, 0), stoneMaterial, 48)
  const flowers = new three.InstancedMesh(new three.IcosahedronGeometry(1, 0), flowerMaterial, 130)
  const transform = new three.Object3D()
  function place(mesh: InstancedMesh, i: number, x: number, y: number, z: number,
    sx: number, sy: number, sz: number, rotation = 0) {
    transform.position.set(x, y, z)
    transform.scale.set(sx, sy, sz)
    transform.rotation.set(0, rotation, 0)
    transform.updateMatrix()
    mesh.setMatrixAt(i, transform.matrix)
  }
  for (let i = 0; i < trees; i++) {
    const angle = (i + random() * .6) * Math.PI * 2 / trees
    const radius = 16 + random() * 6
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius
    const height = 2.6 + random() * 2.1
    place(trunks, i, x, height / 2, z, 1, height, 1)
    for (let j = 0; j < 3; j++) {
      const offset = j * Math.PI * 2 / 3
      const size = 1.5 + random() * .8
      place(leaves, i * 3 + j, x + Math.cos(offset), height + .25 + (j === 0 ? .6 : 0), z + Math.sin(offset), size, size * .8, size, random() * 6)
    }
  }
  for (let i = 0; i < 48; i++) {
    const angle = random() * Math.PI * 2, radius = 14.6 + random() * 9, size = .3 + random() * .55
    place(stones, i, Math.cos(angle) * radius, size * .3, Math.sin(angle) * radius, size, size * .55, size, random() * 6)
  }
  for (let i = 0; i < 130; i++) {
    const angle = random() * Math.PI * 2, radius = 14.1 + random() * 7, size = .07 + random() * .13
    place(flowers, i, Math.cos(angle) * radius, size, Math.sin(angle) * radius, size, size * 1.5, size)
  }
  const shadowMaterial = new three.MeshBasicMaterial({ transparent: true, opacity: .18, depthWrite: false })
  const shadows = new three.InstancedMesh(new three.CircleGeometry(.68, 32).rotateX(-Math.PI / 2), shadowMaterial, PLAZA_CAP)
  shadows.frustumCulled = false
  shadows.count = 0
  scene.add(trunks, leaves, stones, flowers, shadows)

  let disposed = false, frame = 0, width = 0, height = 0, pixelRatio = 0
  let azimuth = .55, elevation = .66, radius = 12, autoFit = true, fittedCount = 0
  let drag: { id: number; x: number; y: number; startX: number; startY: number; moved: boolean } | undefined
  const entries = new Map<string, Entry>()
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const mobile = window.matchMedia('(pointer: coarse), (max-width: 600px)')
  const pickGeometry = new three.BoxGeometry(1.35, 1.95, 1.1)
  const pickMaterial = new three.MeshBasicMaterial({ visible: false })
  let loader: Promise<ReturnType<typeof import('./vrm').createVrmLoader>> | undefined
  let vrmTargets: { id: string; ref: string }[] = []
  let requests = new Map<string, BillboardMember>()
  const digests = new Map<string, string>()
  const vrms = createVrmQueue<AvatarRig>({
    async load(key) {
      loader ??= import('./vrm').then(({ createVrmLoader }) => createVrmLoader(source))
      const loaded = await loader
      const member = requests.get(key)
      if (disposed || !member?.vrmRef) throw new Error('Avatar no longer requested')
      const rig = await loaded.load(member.vrmRef, member)
      if (!requests.has(key) || blocks().has(rig.sha256)) { rig.dispose(); throw new Error('Avatar unavailable') }
      digests.set(key, rig.sha256)
      return rig
    },
    release: rig => rig.dispose(),
    change(id, rig) {
      const entry = entries.get(id)
      if (!entry) return
      entry.pick?.removeFromParent()
      entry.rig?.root.removeFromParent()
      entry.rig = rig
      entry.pick = undefined
      entry.sprite.visible = !rig
      if (rig) {
        rig.reset()
        rig.root.position.set(entry.sprite.position.x, .045, entry.sprite.position.z)
        const pick = new three.Mesh(pickGeometry, pickMaterial)
        pick.position.y = .975
        rig.root.add(pick)
        entry.pick = pick
        scene.add(rig.root)
      }
    },
  })
  function updateVrmTargets() {
    vrms.setTargets(vrmTargets, mobile.matches ? VRM_MOBILE_CAP : VRM_DESKTOP_CAP)
  }
  mobile.addEventListener('change', updateVrmTargets)
  const projected: Vector3 = new three.Vector3()
  const pointer = new three.Vector2()
  const raycaster = new three.Raycaster()
  const probe = document.createElement('span')
  probe.hidden = true
  overlay.append(probe)
  function cssColor(token: string): Color {
    probe.style.color = 'var(' + token + ')'
    return new three.Color(getComputedStyle(probe).color)
  }
  function updateTheme() {
    sky.copy(cssColor('--aurora-pearl')).lerp(cssColor('--background'), .35)
    fog.color.copy(sky)
    groundMaterial.color.copy(cssColor('--rose-soft')).lerp(cssColor('--surface-muted'), .3)
    pathMaterial.color.copy(cssColor('--surface-muted')).lerp(cssColor('--aurora-rose'), .3)
    leafMaterial.color.copy(cssColor('--accent')).lerp(cssColor('--aurora-rose'), .35)
    trunkMaterial.color.copy(cssColor('--rose')).lerp(cssColor('--text-muted'), .5)
    stoneMaterial.color.copy(cssColor('--border')).lerp(cssColor('--surface-muted'), .45)
    flowerMaterial.color.copy(cssColor('--accent'))
    shadowMaterial.color.copy(cssColor('--rose')).multiplyScalar(.45)
    ambient.groundColor.copy(cssColor('--aurora-rose'))
    sun.color.copy(cssColor('--surface')).lerp(new three.Color(0xffffff), .65)
  }

  function drawAvatar(entry: Entry, image?: HTMLImageElement) {
    const ctx = entry.imageCanvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, 256, 256)
    const hue = Math.floor(seededRandom(entry.member.did)() * 360)
    ctx.beginPath()
    ctx.arc(128, 128, 122, 0, 2 * Math.PI)
    ctx.fillStyle = '#fff7fa'
    ctx.fill()
    ctx.save()
    ctx.beginPath()
    ctx.arc(128, 128, 111, 0, 2 * Math.PI)
    ctx.clip()
    ctx.fillStyle = 'hsl(' + hue + ' 38% 58%)'
    ctx.fillRect(0, 0, 256, 256)
    if (image && image.naturalWidth && image.naturalHeight) {
      const scale = 256 / Math.min(image.naturalWidth, image.naturalHeight)
      const w = image.naturalWidth * scale, h = image.naturalHeight * scale
      ctx.drawImage(image, (256 - w) / 2, (256 - h) / 2, w, h)
    } else {
      ctx.font = 'bold 88px system-ui, sans-serif'
      ctx.fillStyle = '#fff'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(Array.from(entry.member.name).slice(0, 2).join(''), 128, 132, 180)
    }
    ctx.restore()
    entry.texture.needsUpdate = true
  }

  function refreshImage(entry: Entry) {
    const version = ++entry.imageVersion
    drawAvatar(entry)
    const { imageCid, legacyImage } = entry.member
    if (!imageCid) return
    void loadImage(imageCid, legacyImage).then(async url => {
      try {
        if (disposed || entry.imageVersion !== version) return
        const image = new Image()
        image.src = url
        await image.decode()
        if (!disposed && entry.imageVersion === version) drawAvatar(entry, image)
      } finally { URL.revokeObjectURL(url) }
    }).catch(() => { /* Keep the initials when a profile image is unavailable. */ })
  }

  function drop(entry: Entry) {
    entry.imageVersion++
    entry.label.remove()
    scene.remove(entry.sprite)
    entry.pick?.removeFromParent()
    entry.rig?.root.removeFromParent()
    entry.sprite.material.dispose()
    entry.texture.dispose()
  }

  function createEntry(member: BillboardMember, slot: number): Entry {
    const imageCanvas = document.createElement('canvas')
    imageCanvas.width = imageCanvas.height = 256
    const texture = new three.CanvasTexture(imageCanvas)
    texture.colorSpace = three.SRGBColorSpace
    const sprite = new three.Sprite(new three.SpriteMaterial({ map: texture, transparent: true, alphaTest: .04, depthWrite: false, fog: false }))
    sprite.scale.set(1.55, 1.55, 1)
    scene.add(sprite)
    const label = document.createElement('button')
    label.type = 'button'
    label.className = 'plaza-label'
    label.dir = 'auto'
    label.addEventListener('click', () => select(member.did))
    overlay.append(label)
    const entry = { member, slot, wander: createWander(member.did, plazaSlots[slot]), sprite, texture, imageCanvas, label, imageVersion: 0 }
    refreshImage(entry)
    return entry
  }

  function setMembers(members: readonly BillboardMember[], labels: Labels) {
    if (disposed) return
    const ids = new Set(members.map(member => member.did))
    for (const [id, entry] of entries) if (!ids.has(id)) { drop(entry); entries.delete(id) }
    const occupied = new Set([...entries.values()].map(entry => entry.slot))
    for (const member of members) {
      let entry = entries.get(member.did)
      if (!entry) {
        const slot = plazaSlots.findIndex((_, i) => !occupied.has(i))
        if (slot < 0) continue
        entry = createEntry(member, slot)
        entries.set(member.did, entry)
        occupied.add(slot)
      } else {
        const previous = entry.member
        entry.member = member
        if (previous.imageCid !== member.imageCid || previous.legacyImage !== member.legacyImage || previous.name !== member.name) refreshImage(entry)
      }
      entry.sprite.material.opacity = member.wandering ? 1 : .64
      entry.label.replaceChildren()
      if (member.online || member.standIn) {
        const badge = document.createElement('span')
        badge.className = member.online ? 'plaza-online' : 'plaza-ai'
        badge.setAttribute('aria-hidden', 'true')
        if (member.standIn) badge.textContent = labels.ai
        entry.label.append(badge)
      }
      const name = document.createElement('bdi')
      name.textContent = member.name
      entry.label.append(name)

      entry.label.setAttribute('aria-label', member.name + ' · ' + (member.online ? labels.online : member.standIn ? labels.ai : labels.offline))
      entry.label.title = entry.label.getAttribute('aria-label')!
    }
    if (autoFit && entries.size > fittedCount) {
      fitMembers()
      fittedCount = entries.size
    }
    const previous = requests
    requests = new Map()
    vrmTargets = members.flatMap(member => {
      if (!member.vrmRef || !entries.has(member.did)) return []
      const key = JSON.stringify([member.vrmRef, member.sha256, !!member.attested])
      if (blocks().has(digests.get(key) ?? '')) return []
      requests.set(key, member)
      return [{ id: member.did, ref: key }]
    })
    if ([...previous.keys()].some(key => !requests.has(key))) source.clear()
    for (const key of digests.keys()) if (!requests.has(key)) digests.delete(key)
    updateVrmTargets()
  }

  function fitMembers() {
    if (!entries.size) return
    const span = Math.max(...[...entries.values()].map(entry => Math.hypot(plazaSlots[entry.slot].x, plazaSlots[entry.slot].z)))
    radius = Math.min(45, Math.max(8.5, (span + 2.2) * 2.25 / Math.min(1, camera.aspect * 1.5)))
  }
  function zoom(delta: number) {
    autoFit = false
    radius = Math.max(4, Math.min(48, radius * Math.exp(delta)))
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (!w || !h || (w === width && h === height && dpr === pixelRatio)) return
    width = w; height = h; pixelRatio = dpr
    renderer.setPixelRatio(dpr)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.fov = camera.aspect < 1 ? 60 : 44
    camera.updateProjectionMatrix()
    if (autoFit) fitMembers()
  }
  let lastFrame: number | undefined, elapsed = 0
  function draw(time: number) {
    const dt = lastFrame === undefined ? 0 : Math.min(.1, Math.max(0, (time - lastFrame) / 1000))
    lastFrame = time
    elapsed += dt * 1000
    resize()
    camera.position.set(Math.sin(azimuth) * radius * Math.cos(elevation), target.y + radius * Math.sin(elevation),
      Math.cos(azimuth) * radius * Math.cos(elevation))
    camera.lookAt(target)
    camera.updateMatrixWorld()
    let shadowIndex = 0
    for (const entry of entries.values()) {
      const motion = !reducedMotion.matches
      const point = entry.member.wandering && motion ? entry.wander(elapsed) : plazaSlots[entry.slot]
      entry.sprite.position.set(point.x, 1.03, point.z)
      place(shadows, shadowIndex++, point.x, .045, point.z, 1, 1, 1)
      if (entry.rig) {
        try {
          entry.rig.update(point, dt, motion, camera.position)
          entry.rig.labelPosition(projected)
        } catch { vrms.fail(entry.member.did) }
      }
      if (!entry.rig) {
        projected.copy(entry.sprite.position)
        projected.y += 1.20
      }
      projected.project(camera)
      const visible = projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1
      entry.label.hidden = !visible
      if (visible) {
        entry.label.style.left = ((projected.x + 1) * width / 2) + 'px'
        entry.label.style.top = ((1 - projected.y) * height / 2) + 'px'
        entry.label.style.zIndex = String(Math.round((1 - projected.z) * 10000))
      }
    }
    shadows.count = shadowIndex
    shadows.instanceMatrix.needsUpdate = true
    renderer.render(scene, camera)
    vrms.setPaused(false)
  }
  function tick(time: number) {
    frame = 0
    if (disposed || document.hidden) return
    draw(time)
    frame = requestAnimationFrame(tick)
  }
  function visibilityChanged() {
    if (document.hidden) { cancelAnimationFrame(frame); frame = 0; lastFrame = undefined; vrms.setPaused(true) }
    else if (!disposed && !frame) frame = requestAnimationFrame(tick)
  }
  function down(event: PointerEvent) {
    if (drag || event.button !== 0) return
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, moved: false }
    canvas.setPointerCapture(event.pointerId)
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 5) drag.moved = true
    if (!drag.moved) return
    autoFit = false
    azimuth -= (event.clientX - drag.x) * .007
    elevation = Math.max(.18, Math.min(1.30, elevation + (event.clientY - drag.y) * .006))
    drag.x = event.clientX; drag.y = event.clientY
  }
  function up(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id) return
    const tap = !drag.moved && event.type === 'pointerup'
    drag = undefined
    if (!tap) return
    const box = canvas.getBoundingClientRect()
    pointer.set((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2)
    raycaster.setFromCamera(pointer, camera)
    const hit = raycaster.intersectObjects([...entries.values()].map(entry => entry.pick ?? entry.sprite), false)[0]
    if (hit) {
      const entry = [...entries.values()].find(entry => (entry.pick ?? entry.sprite) === hit.object)
      if (entry) select(entry.member.did)
    }
  }
  function wheel(event: WheelEvent) { event.preventDefault(); zoom(Math.max(-.2, Math.min(.2, event.deltaY * .0015))) }
  function key(event: KeyboardEvent) {
    if (event.key === 'ArrowLeft') azimuth += .18
    else if (event.key === 'ArrowRight') azimuth -= .18
    else if (event.key === 'ArrowUp') elevation = Math.max(.18, elevation - .10)
    else if (event.key === 'ArrowDown') elevation = Math.min(1.30, elevation + .10)
    else if (event.key === '+' || event.key === '=') zoom(-.18)
    else if (event.key === '-') zoom(.18)
    else return
    autoFit = false
    event.preventDefault()
  }
  function lost(event: Event) { event.preventDefault(); onLost() }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', up)
  canvas.addEventListener('lostpointercapture', up)
  canvas.addEventListener('wheel', wheel, { passive: false })
  canvas.addEventListener('keydown', key)
  canvas.addEventListener('webglcontextlost', lost)
  document.addEventListener('visibilitychange', visibilityChanged)
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(frame)
    observer.disconnect()
    document.removeEventListener('visibilitychange', visibilityChanged)
    mobile.removeEventListener('change', updateVrmTargets)
    vrms.dispose()
    void loader?.then(loaded => loaded.dispose(), () => {})
    pickGeometry.dispose()
    pickMaterial.dispose()
    canvas.removeEventListener('pointerdown', down)
    canvas.removeEventListener('pointermove', move)
    canvas.removeEventListener('pointerup', up)
    canvas.removeEventListener('pointercancel', up)
    canvas.removeEventListener('lostpointercapture', up)
    canvas.removeEventListener('wheel', wheel)
    canvas.removeEventListener('keydown', key)
    canvas.removeEventListener('webglcontextlost', lost)
    probe.remove()
    entries.forEach(drop)
    entries.clear()
    for (const mesh of [floor, clearing, border, trunks, leaves, stones, flowers, shadows]) {
      mesh.geometry.dispose()
      if (mesh instanceof three.InstancedMesh) mesh.dispose()
    }
    for (const material of [groundMaterial, pathMaterial, leafMaterial, trunkMaterial, stoneMaterial, flowerMaterial, shadowMaterial]) material.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
  try {
    updateTheme()
    resize()
    if (!document.hidden) { draw(performance.now()); frame = requestAnimationFrame(tick) }
  } catch (error) {
    dispose()
    throw error
  }
  return { setMembers, updateTheme, zoom, dispose }
}
