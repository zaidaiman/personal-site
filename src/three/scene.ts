import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { CELL_H, CELL_W, Warehouse, type SimEvents } from './sim'

/** The warehouse takes its colours from the CSS variables in main.css. */
function readColors() {
  const styles = getComputedStyle(document.documentElement)
  const read = (name: string) => new THREE.Color(styles.getPropertyValue(name).trim())
  return {
    nameTote: read('--accent'),
    stock: read('--stock'),
    rack: read('--rack'),
    backPanel: read('--rack-back'),
    crane: read('--alert'),
    craneDown: read('--crane-off'),
    page: read('--page'),
  }
}

const TOTE_DEPTH = 1.5
const MAST_Z = 3.05
const HOVER_RADIUS = 3.6

/** Draws a Warehouse and turns pointer input into world positions. */
export class Scene {
  readonly sim: Warehouse
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(24, 1, 1, 400)
  private readonly totes: THREE.InstancedMesh
  private readonly cranes: { mast: THREE.Group; carriage: THREE.Group; forks: THREE.Object3D }[] = []
  private readonly colors = readColors()
  private readonly craneMaterial = new THREE.MeshStandardMaterial({ color: this.colors.crane, roughness: 0.45 })
  private readonly craneColor = this.colors.crane.clone()
  private readonly lift: Float32Array
  private readonly pointer = new THREE.Vector2(0, 0)
  private readonly hover = { x: -999, y: -999, active: false }
  private readonly raycaster = new THREE.Raycaster()
  private readonly frontPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -1)
  private readonly target = new THREE.Vector3()
  private readonly resize: ResizeObserver
  private distance = 60
  private yaw = -0.62
  private pitch = 0.3
  private scroll = 0
  private frame = 0
  private last = 0
  private playing = false
  private frames = 0
  private slowness = 0
  private reduced = false

  constructor(
    private readonly canvas: HTMLCanvasElement,
    readonly narrow: boolean,
    events: SimEvents,
    random?: () => number,
  ) {
    this.sim = new Warehouse(
      { lines: narrow ? ['ZAID', 'AIMAN'] : ['ZAID AIMAN'], bleed: narrow ? 10 : 22 },
      events,
      random,
    )
    this.lift = new Float32Array(this.sim.totes.length)

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap

    this.addLights()
    this.addRack()
    this.totes = this.addTotes()
    this.addCranes()

    this.resize = new ResizeObserver(() => this.fit())
    this.resize.observe(canvas)
    this.fit()
    this.listen()
  }

  play() {
    if (this.playing) return
    this.playing = true
    this.last = performance.now()
    const tick = (now: number) => {
      this.frame = requestAnimationFrame(tick)
      const dt = Math.min((now - this.last) / 1000, 0.25)
      this.last = now
      // Small fixed steps keep the warehouse at normal speed when frames are slow.
      for (let left = dt; left > 0; left -= 0.02) this.sim.update(Math.min(left, 0.02))
      this.draw(dt)
      this.watchSpeed(dt)
    }
    this.frame = requestAnimationFrame(tick)
  }

  pause() {
    this.playing = false
    cancelAnimationFrame(this.frame)
  }

  /** Skip the opening camera move and draw one still frame. */
  still() {
    this.yaw = this.restYaw()
    this.pitch = this.restPitch()
    this.draw(0)
  }

  setScroll(progress: number) {
    this.scroll = progress
  }

  dispose() {
    this.pause()
    this.resize.disconnect()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }

  /** On slow devices, draw fewer pixels and refresh shadows less often. */
  private watchSpeed(dt: number) {
    this.frames++
    this.slowness += (dt - this.slowness) * 0.1
    if (!this.reduced && this.frames > 40 && this.slowness > 0.034) {
      this.reduced = true
      this.renderer.setPixelRatio(1)
      this.renderer.shadowMap.autoUpdate = false
      this.fit()
    }
    if (this.reduced && this.frames % 3 === 0) this.renderer.shadowMap.needsUpdate = true
  }

  private addLights() {
    this.scene.add(new THREE.HemisphereLight(0xffffff, this.colors.page, 2.3))
    const sun = new THREE.DirectionalLight(0xfffaf2, 1.7)
    const width = this.sim.cols * CELL_W
    const height = this.sim.rows * CELL_H
    const cx = width / 2
    sun.position.set(cx - 26, height + 26, 44)
    sun.target.position.set(cx, height / 2, 0)
    sun.castShadow = true
    sun.shadow.mapSize.set(this.narrow ? 2048 : 4096, 2048)
    sun.shadow.camera.left = -width / 2 - 6
    sun.shadow.camera.right = width / 2 + 6
    sun.shadow.camera.top = height
    sun.shadow.camera.bottom = -height
    sun.shadow.camera.near = 10
    sun.shadow.camera.far = 110
    sun.shadow.bias = -0.0008
    sun.shadow.normalBias = 0.03
    sun.shadow.radius = 3
    this.scene.add(sun, sun.target)
  }

  private addRack() {
    const { cols, rows } = this.sim
    const width = cols * CELL_W
    const height = rows * CELL_H
    const steel = new THREE.MeshStandardMaterial({ color: this.colors.rack, roughness: 0.7 })
    const midX = width / 2 - CELL_W / 2

    const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(width, 0.12, TOTE_DEPTH), steel, rows + 1)
    const matrix = new THREE.Matrix4()
    for (let r = 0; r <= rows; r++) {
      beams.setMatrixAt(r, matrix.makeTranslation(midX, r * CELL_H - CELL_H / 2, -0.05))
    }

    const every = 6
    const count = Math.floor(cols / every) + 1
    const uprights = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, height + 0.8, 0.16), steel, count)
    for (let i = 0; i < count; i++) {
      uprights.setMatrixAt(i, matrix.makeTranslation(i * every - CELL_W / 2, height / 2 - CELL_H / 2 - 0.1, TOTE_DEPTH / 2 - 0.02))
    }

    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshStandardMaterial({ color: this.colors.backPanel, roughness: 0.95 }),
    )
    panel.position.set(midX, height / 2 - CELL_H / 2, -TOTE_DEPTH / 2)

    // The floor is only a shadow, so the rack stands on the page itself.
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(width + 80, 60),
      new THREE.ShadowMaterial({ color: 0x050a14, opacity: 0.26 }),
    )
    floor.rotation.x = -Math.PI / 2
    floor.position.set(midX, -CELL_H / 2 - 0.45, 24)

    const railGeometry = new THREE.BoxGeometry(width, 0.14, 0.22)
    const rail = new THREE.Mesh(railGeometry, steel)
    rail.position.set(midX, -CELL_H / 2 - 0.36, MAST_Z)

    for (const mesh of [beams, uprights, rail]) {
      mesh.castShadow = true
      mesh.receiveShadow = true
    }
    panel.receiveShadow = true
    floor.receiveShadow = true
    this.scene.add(beams, uprights, panel, floor, rail)
  }

  private addTotes() {
    const tint = (geometry: THREE.BufferGeometry, shade: number) => {
      const plain = geometry.index ? geometry.toNonIndexed() : geometry
      const count = plain.attributes.position.count
      plain.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(shade), 3))
      plain.deleteAttribute('uv')
      return plain
    }
    const body = tint(new RoundedBoxGeometry(0.82, 0.78, TOTE_DEPTH, 1, 0.06), 1)
    const rim = tint(new RoundedBoxGeometry(0.9, 0.15, TOTE_DEPTH + 0.08, 1, 0.05).translate(0, 0.33, 0), 1.12)
    const grip = tint(new THREE.BoxGeometry(0.34, 0.1, 0.03).translate(0, 0.1, TOTE_DEPTH / 2), 0.45)
    const geometry = mergeGeometries([body, rim, grip])

    const mesh = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }),
      this.sim.totes.length,
    )
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    const color = new THREE.Color()
    this.sim.totes.forEach((tote, i) => {
      if (tote.name) color.copy(this.colors.nameTote)
      else color.copy(this.colors.stock).offsetHSL(0, 0, (((i * 7) % 4) - 1.5) * 0.018)
      mesh.setColorAt(i, color)
    })
    this.scene.add(mesh)
    return mesh
  }

  private addCranes() {
    const height = this.sim.rows * CELL_H + 0.6
    const part = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 1, 0.04), this.craneMaterial)
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      return mesh
    }
    for (let i = 0; i < this.sim.cranes.length; i++) {
      const mast = new THREE.Group()
      mast.add(part(0.13, height, 0.13, 0, height / 2 - CELL_H, MAST_Z), part(0.9, 0.26, 0.5, 0, -CELL_H + 0.2, MAST_Z))
      const carriage = new THREE.Group()
      carriage.add(part(1.06, 0.1, 0.36, 0, -0.5, 2.75), part(0.1, 0.62, 0.3, -0.52, -0.22, 2.78), part(0.1, 0.62, 0.3, 0.52, -0.22, 2.78))
      const forks = new THREE.Group()
      forks.add(part(0.12, 0.07, 1.5, -0.22, -0.45, 1.9), part(0.12, 0.07, 1.5, 0.22, -0.45, 1.9))
      carriage.add(forks)
      this.scene.add(mast, carriage)
      this.cranes.push({ mast, carriage, forks })
    }
  }

  private listen() {
    const locate = (event: PointerEvent | MouseEvent) => {
      const rect = this.canvas.getBoundingClientRect()
      this.pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      )
      this.raycaster.setFromCamera(this.pointer, this.camera)
      const hit = this.raycaster.ray.intersectPlane(this.frontPlane, new THREE.Vector3())
      if (hit) {
        this.hover.x = hit.x / CELL_W
        this.hover.y = hit.y / CELL_H
      }
    }
    this.canvas.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch') return
      locate(event)
      this.hover.active = true
    })
    this.canvas.addEventListener('pointerleave', () => {
      this.hover.active = false
      this.pointer.set(0, 0)
    })
    this.canvas.addEventListener('click', event => {
      locate(event)
      this.sim.knock(this.hover.x, this.hover.y, this.narrow ? 3.4 : 4.2)
    })
  }

  private restYaw() {
    return this.narrow ? -0.1 : -0.17
  }

  private restPitch() {
    return this.narrow ? 0.1 : 0.13
  }

  private placeCamera(yaw: number, pitch: number, distance: number) {
    this.camera.position.set(
      this.target.x + Math.sin(yaw) * Math.cos(pitch) * distance,
      this.target.y + Math.sin(pitch) * distance,
      this.target.z + Math.cos(yaw) * Math.cos(pitch) * distance,
    )
    this.camera.lookAt(this.target)
    this.camera.updateMatrixWorld()
  }

  /** Find the camera distance and aim that fit the name to the canvas. */
  private fit() {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (!width || !height) return
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()

    const { nameStart, nameCols, rows } = this.sim
    const left = (nameStart - 1.4) * CELL_W
    const right = (nameStart + nameCols + 0.4) * CELL_W
    const bottom = -CELL_H - 0.8
    const top = rows * CELL_H - 0.2
    const corners = [left, right].flatMap(x => [bottom, top].map(y => new THREE.Vector3(x, y, 1)))
    this.target.set((left + right) / 2, (bottom + top) / 2, 0)
    this.distance = 80

    const point = new THREE.Vector3()
    for (let i = 0; i < 24; i++) {
      this.placeCamera(this.restYaw(), this.restPitch(), this.distance)
      const seen = corners.map(corner => point.copy(corner).project(this.camera).clone())
      const xs = seen.map(p => p.x)
      const ys = seen.map(p => p.y)
      const spanX = (Math.max(...xs) - Math.min(...xs)) / 2
      const spanY = (Math.max(...ys) - Math.min(...ys)) / 2
      const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.distance
      this.target.x += ((Math.max(...xs) + Math.min(...xs)) / 2) * halfHeight * this.camera.aspect
      this.target.y += ((Math.max(...ys) + Math.min(...ys)) / 2) * halfHeight
      this.distance *= Math.max(spanX / 0.97, spanY / 0.97)
    }
    // Masts stand in front of the rack, so shift each one onto the line of sight
    // through its gap. Otherwise perspective would park them over the letters.
    const { x, z } = this.camera.position
    for (const crane of this.sim.cranes) {
      const gap = crane.gap * CELL_W
      crane.home = (gap + (x - gap) * ((MAST_Z - 1.2) / (z - 1.2))) / CELL_W
      if (crane.step === 'idle' && !this.playing) crane.x = crane.home
    }
    if (!this.playing) this.draw(0)
  }

  private draw(dt: number) {
    const follow = 1 - Math.exp(-dt * 2.6)
    const yaw = this.restYaw() + this.pointer.x * 0.07 - this.scroll * 0.35
    const pitch = this.restPitch() - this.pointer.y * 0.035 + this.scroll * 0.3
    this.yaw += (yaw - this.yaw) * follow
    this.pitch += (pitch - this.pitch) * follow
    this.placeCamera(this.yaw, this.pitch, this.distance)

    const matrix = new THREE.Matrix4()
    const position = new THREE.Vector3()
    const scale = new THREE.Vector3(1, 1, 1)
    const rotation = new THREE.Quaternion()
    const euler = new THREE.Euler()
    const settle = 1 - Math.exp(-dt * 14)
    this.sim.totes.forEach((tote, i) => {
      let lift = 0
      if (this.hover.active && tote.state === 'stored') {
        const distance = Math.hypot(tote.x - this.hover.x, tote.y - this.hover.y)
        if (distance < HOVER_RADIUS) lift = Math.pow(1 - distance / HOVER_RADIUS, 1.5) * 0.8
      }
      this.lift[i] += (lift - this.lift[i]) * settle
      position.set(tote.x * CELL_W, tote.y * CELL_H, tote.z + this.lift[i])
      rotation.setFromEuler(euler.set(tote.spin, tote.spin * 0.6, 0))
      this.totes.setMatrixAt(i, matrix.compose(position, rotation, scale))
    })
    this.totes.instanceMatrix.needsUpdate = true

    this.sim.cranes.forEach((crane, i) => {
      const view = this.cranes[i]
      view.mast.position.x = crane.x * CELL_W
      view.carriage.position.set(crane.x * CELL_W, crane.y * CELL_H, 0)
      view.forks.position.z = -crane.reach * 1.1
    })
    this.craneColor.lerp(this.sim.phase === 'down' ? this.colors.craneDown : this.colors.crane, dt ? 1 - Math.exp(-dt * 8) : 1)
    this.craneMaterial.color.copy(this.craneColor)

    this.renderer.render(this.scene, this.camera)
  }
}
