import { VRMLoaderPlugin, VRMMetaLoaderPlugin, VRMUtils } from '@pixiv/three-vrm'
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import { Box3, Euler, Group, LoadingManager, MathUtils, Vector3 } from 'three'
import type { Object3D } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { AVATAR_FETCH_TIMEOUT_MS, withTimeout } from '@tik-choco/mistseed/avatar/core'
import { createVrmSource } from '../identity/vrmSource'
import type { VrmPolicy } from '../identity/vrmSource'
import type { PlazaPoint } from './wander'

/** Lightweight normalized humanoid idle/walk rig, with a consistent +Z facing
 * direction and head-relative HTML label across VRM versions. */
export function createAvatarRig(vrm: VRM) {
  const root = new Group()
  VRMUtils.rotateVRM0(vrm)
  root.add(vrm.scene)
  root.updateMatrixWorld(true)
  const head = vrm.humanoid.getRawBoneNode('head')
  if (!head) throw new Error('Avatar has no head')
  const bounds = new Box3().setFromObject(vrm.scene)
  const height = bounds.max.y - bounds.min.y
  if (!Number.isFinite(height) || height <= 0) throw new Error('Invalid avatar height')
  // Match the plaza's existing billboard scale rather than letting extreme
  // model sizes obscure the garden. Keep the feet on the ground.
  const scale = 1.85 / height
  vrm.scene.scale.multiplyScalar(scale)
  vrm.scene.position.y -= bounds.min.y * scale
  root.updateMatrixWorld(true)
  const headTop = MathUtils.clamp(1.85 - head.getWorldPosition(new Vector3()).y, .12, .45)
  const flip = vrm.meta.metaVersion === '0'
  const euler = new Euler()
  const names = ['hips', 'spine', 'chest', 'head', 'leftUpperArm', 'rightUpperArm',
    'leftLowerArm', 'rightLowerArm', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg'] as const
  const bones = new Map<VRMHumanBoneName, Object3D | null>(names.map(name => [name, vrm.humanoid.getNormalizedBoneNode(name)]))
  const hips = bones.get('hips')
  const hipsY = hips?.position.y ?? 0
  let last: PlazaPoint | undefined, phase = 0, time = 0, blend = 0
  function pose(name: VRMHumanBoneName, x: number, y: number, z: number) {
    const bone = bones.get(name)
    if (!bone) return
    bone.quaternion.setFromEuler(euler.set(x, y, z))
    // The normalized VRM0 bone frame is rotated 180 degrees around Y.
    if (flip) { bone.quaternion.x *= -1; bone.quaternion.z *= -1 }
  }
  function update(point: PlazaPoint, dt: number, motion: boolean, camera: Vector3) {
    const dx = last ? point.x - last.x : 0, dz = last ? point.z - last.z : 0
    const speed = dt > 0 ? Math.hypot(dx, dz) / dt : 0
    const walking = motion && speed > .025
    last = point
    root.position.set(point.x, .045, point.z)
    if (walking) {
      const yaw = Math.atan2(dx, dz)
      root.rotation.y += Math.atan2(Math.sin(yaw - root.rotation.y), Math.cos(yaw - root.rotation.y)) * Math.min(1, dt * 9)
    }
    blend = motion ? MathUtils.lerp(blend, walking ? Math.min(1, speed / .5) : 0, Math.min(1, dt * 8)) : 0
    if (motion) { time += dt; phase += dt * (3 + speed * 7) }
    const stride = Math.sin(phase) * blend, breathe = motion ? Math.sin(time * 2) * .025 : 0
    pose('hips', 0, stride * .08, 0)
    pose('spine', breathe + blend * .06, 0, breathe * .6)
    pose('chest', breathe, 0, 0)
    pose('head', -breathe, 0, 0)
    pose('leftUpperArm', stride * .25, 0, -1.15)
    pose('rightUpperArm', -stride * .25, 0, 1.15)
    pose('leftLowerArm', 0, -.12, 0)
    pose('rightLowerArm', 0, .12, 0)
    pose('leftUpperLeg', -stride * .40, 0, 0)
    pose('rightUpperLeg', stride * .40, 0, 0)
    pose('leftLowerLeg', Math.max(0, stride) * .32, 0, 0)
    pose('rightLowerLeg', Math.max(0, -stride) * .32, 0, 0)
    if (hips) hips.position.y = hipsY - (motion ? blend * .025 * (1 - Math.cos(phase * 2)) / scale : 0)
    root.updateMatrixWorld(true)
    if (vrm.lookAt && motion) vrm.lookAt.lookAt(camera)
    vrm.update(motion ? dt : 0)
    root.updateMatrixWorld(true)
  }
  return {
    root, update, reset() { last = undefined; blend = 0; root.rotation.y = 0 },
    labelPosition(out: Vector3) { head.getWorldPosition(out); out.y += headTop + .22 },
    dispose() { root.removeFromParent(); VRMUtils.deepDispose(vrm.scene) },
  }
}

export type AvatarRig = ReturnType<typeof createAvatarRig>

export function createVrmLoader(source = createVrmSource()) {
  let closed = false
  const manager = new LoadingManager()
  // Avatars are self-contained GLB files. Do not allow a peer to trigger
  // arbitrary network requests via external glTF buffers or textures.
  manager.setURLModifier(url => {
    if (url.startsWith('blob:') || url.startsWith('data:')) return url
    throw new Error('External avatar resources are unsupported')
  })
  const loader = new GLTFLoader(manager)
  loader.register(parser => {
    // The exact bytes have passed the viewer's rights check before parsing starts.
    const ext = parser.json.extensions?.VRMC_vrm ?? parser.json.extensions?.VRM
    if (ext && (!ext.meta || typeof ext.meta !== 'object')) ext.meta = {}
    const metaPlugin = new VRMMetaLoaderPlugin(parser, { acceptLicenseUrls: [ext?.meta?.licenseUrl] })
    return new VRMLoaderPlugin(parser, { metaPlugin })
  })
  return {
    async load(ref: string, policy: VrmPolicy) {
      if (closed) throw new Error('Avatar loader closed')
      const { bytes, sha256 } = await source.get(ref, policy)
      if (closed) {
        source.clear()
        throw new Error('Avatar loader closed')
      }
      const parsing = loader.parseAsync(bytes.buffer, '')
      let gltf: Awaited<typeof parsing>
      try { gltf = await withTimeout(parsing, AVATAR_FETCH_TIMEOUT_MS) }
      catch (error) {
        // A timed-out parse is not cancelled; dispose if it finishes later.
        void parsing.then(result => VRMUtils.deepDispose(result.scene), () => {})
        throw error
      }
      try {
        if (closed) throw new Error('Avatar loader closed')
        const vrm = gltf.userData.vrm as VRM | undefined
        if (!vrm?.humanoid || !vrm.scene) throw new Error('Invalid VRM')
        VRMUtils.removeUnnecessaryVertices(vrm.scene)
        VRMUtils.combineSkeletons(vrm.scene)
        vrm.scene.traverse(object => { object.frustumCulled = false })
        return { ...createAvatarRig(vrm), sha256 }
      } catch (error) {
        VRMUtils.deepDispose(gltf.scene)
        throw error
      }
    },
    dispose() { closed = true; source.clear() },
  }
}
