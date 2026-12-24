import {
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CustomBlending,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Path,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  RepeatWrapping,
  Scene,
  ShadowMaterial,
  Shape,
  SRGBColorSpace,
  TubeGeometry,
  Vector2,
  Vector3,
  VSMShadowMap,
  WebGLRenderer,
  type Texture,
} from 'three'
import {
  BOX_HEIGHT,
  CARD,
  HIDDEN,
  REACH,
  ROOM,
  SLOT,
  STEPS_PER_SECOND,
  STRAP,
} from './constants'
import { isCalm } from '@/lib/scroll-progress'
import { drawBack, drawStrap, drawWeave } from './draw'
import { createPassSim, type PassSim } from './sim'

const BEVEL = 0.018
const STRAP_ROWS = 80
// Across the strap, as parts of its width; closer together at the edges
const STRAP_COLUMNS = [-0.5, -0.46, -0.2, 0, 0.2, 0.46, 0.5]

function drawn(draw: (canvas: HTMLCanvasElement) => void) {
  const canvas = document.createElement('canvas')
  draw(canvas)
  return picture(canvas)
}

function picture(canvas: HTMLCanvasElement) {
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

function roundedBox<T extends Path>(
  path: T,
  width: number,
  height: number,
  corner: number,
  centre = 0,
) {
  const x = width / 2
  const top = centre + height / 2
  const bottom = centre - height / 2
  const quarter = Math.PI / 2
  path.moveTo(-x + corner, bottom)
  path.absarc(x - corner, bottom + corner, corner, -quarter, 0)
  path.absarc(x - corner, top - corner, corner, 0, quarter)
  path.absarc(-x + corner, top - corner, corner, quarter, 2 * quarter)
  path.absarc(-x + corner, bottom + corner, corner, 2 * quarter, 3 * quarter)
  path.closePath()
  return path
}

function extruded(shape: Shape, depth: number) {
  const geometry = new ExtrudeGeometry(shape, {
    depth: depth - 2 * BEVEL,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelSegments: 4,
    curveSegments: 24,
  })
  return geometry.translate(0, 0, BEVEL - depth / 2)
}

function buildCard(front: Texture, reflections: Texture) {
  const { width, height, thickness, corner } = CARD
  const shape = roundedBox(
    new Shape(),
    width - 2 * BEVEL,
    height - 2 * BEVEL,
    corner - BEVEL,
  )
  shape.holes.push(
    roundedBox(
      new Path(),
      SLOT.width + 2 * BEVEL,
      SLOT.height + 2 * BEVEL,
      SLOT.height / 2 + BEVEL,
      SLOT.y,
    ),
  )
  const body = new Mesh(
    extruded(shape, thickness),
    new MeshPhysicalMaterial({
      color: '#2a2826',
      roughness: 0.3,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      envMap: reflections,
    }),
  )
  body.castShadow = true

  // The pictures lie just above the body; their corners and slot are cut out
  const face = (map: Texture, side: 1 | -1) => {
    const mesh = new Mesh(
      new PlaneGeometry(width, height),
      new MeshPhysicalMaterial({
        map,
        transparent: true,
        roughness: 0.38,
        clearcoat: 1,
        clearcoatRoughness: 0.07,
        envMap: reflections,
      }),
    )
    mesh.position.z = side * (thickness / 2 + 0.003)
    if (side < 0) mesh.rotation.y = Math.PI
    return mesh
  }
  return new Group().add(body, face(front, 1), face(drawn(drawBack), -1))
}

// A ring through the slot, a swivel, and the clamp that holds the strap
function buildClip(reflections: Texture) {
  const metal = new MeshStandardMaterial({
    color: '#d5d3ce',
    metalness: 1,
    roughness: 0.28,
    envMap: reflections,
  })
  const part = (geometry: BufferGeometry, y: number, z = 0) => {
    const mesh = new Mesh(geometry, metal)
    mesh.position.set(0, SLOT.y + y, z)
    mesh.castShadow = true
    return mesh
  }
  const ring = new CatmullRomCurve3(
    [
      [0, 0.3, 0],
      [0.13, 0.22, 0.03],
      [0.15, 0.02, 0.1],
      [0.08, -0.2, 0.1],
      [0, -0.26, 0],
      [-0.08, -0.2, -0.1],
      [-0.15, 0.02, -0.1],
      [-0.13, 0.22, -0.03],
    ].map(([x, y, z]) => new Vector3(x, y, z)),
    true,
  )
  return new Group().add(
    part(new TubeGeometry(ring, 80, 0.036, 12, true), 0.2),
    part(new CylinderGeometry(0.05, 0.05, 0.1, 20), 0.46),
    part(new CylinderGeometry(0.075, 0.09, 0.11, 24), 0.53),
    part(extruded(roundedBox(new Shape(), 0.66, 0.26, 0.05), 0.126), 0.69),
    part(
      new CylinderGeometry(0.045, 0.045, 0.03, 20).rotateX(Math.PI / 2),
      0.69,
      0.07,
    ),
  )
}

function buildStrap(reflections: Texture) {
  const columns = STRAP_COLUMNS.length
  const uv: number[] = []
  const faces: number[] = []
  for (let row = 0; row <= STRAP_ROWS; row++)
    for (const column of STRAP_COLUMNS)
      uv.push(column + 0.5, 1 - row / STRAP_ROWS)
  for (let row = 0; row < STRAP_ROWS; row++)
    for (let column = 0; column < columns - 1; column++) {
      const a = row * columns + column
      const b = a + columns
      faces.push(a, b, a + 1, a + 1, b, b + 1)
    }
  const geometry = new BufferGeometry()
  const corners = new Float32BufferAttribute(uv.length * 1.5, 3)
  geometry.setAttribute('position', corners)
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setIndex(faces)

  const weave = document.createElement('canvas')
  drawWeave(weave)
  const threads = new CanvasTexture(weave)
  threads.wrapS = threads.wrapT = RepeatWrapping
  threads.repeat.set(5, (5 * STRAP.length) / STRAP.width)
  const mesh = new Mesh(
    geometry,
    new MeshPhysicalMaterial({
      map: drawn(drawStrap),
      bumpMap: threads,
      bumpScale: 0.6,
      roughness: 0.72,
      sheen: 0.5,
      sheenRoughness: 0.5,
      sheenColor: '#ffb796',
      side: DoubleSide,
      envMap: reflections,
      envMapIntensity: 0.7,
    }),
  )
  mesh.castShadow = true
  // Its corners move every frame, so its first outline says nothing
  mesh.frustumCulled = false

  function follow({ strap, rotation, yaw }: PassSim) {
    const up = new Vector3(0, 1, 0).applyQuaternion(rotation)
    const end = strap[STRAP.nodes]
    // The last stretch runs straight into the clamp
    const curve = new CatmullRomCurve3(
      [
        ...strap.slice(0, -1),
        end.clone().addScaledVector(up, 0.12),
        end.clone().addScaledVector(up, -0.05),
      ],
      false,
      'centripetal',
    )
    const at = new Vector3()
    const along = new Vector3()
    const across = new Vector3()
    const out = new Vector3()
    for (let row = 0; row <= STRAP_ROWS; row++) {
      const part = row / STRAP_ROWS
      // The card's turn fades out towards the top of the strap
      const turn = yaw * part ** 1.4
      curve.getPointAt(part, at)
      curve.getTangentAt(part, along)
      across.set(Math.sin(turn), 0, Math.cos(turn)).cross(along).normalize()
      if (across.x * Math.cos(turn) < 0) across.negate()
      out.crossVectors(across, along)
      STRAP_COLUMNS.forEach((column, i) => {
        const curl = -0.02 * (1 - 4 * column * column)
        const corner = at
          .clone()
          .addScaledVector(across, column * STRAP.width)
          .addScaledVector(out, curl)
        corners.setXYZ(row * columns + i, corner.x, corner.y, corner.z)
      })
    }
    corners.needsUpdate = true
    geometry.computeVertexNormals()
  }
  return { mesh, follow }
}

// The light panels that the gloss and the metal reflect
function buildReflections(renderer: WebGLRenderer) {
  const room = new Scene()
  room.background = new Color('#3d3a35')
  const panels = [
    { size: [2.2, 8], at: [-7, 3, 5], light: 3 },
    { size: [1, 8], at: [7.5, 1, 4], light: 2.4 },
    { size: [3, 1.6], at: [-1, 5, 11], light: 2 },
    { size: [9, 2.5], at: [0, 8, 2], light: 5 },
    { size: [5, 1.5], at: [1, -7, 5], light: 0.6 },
    { size: [1.2, 5], at: [2.2, 5, 10], light: 5 },
    { size: [4, 9], at: [0, 0, -9], light: 0.25 },
  ]
  for (const { size, at, light } of panels) {
    const panel = new Mesh(
      new PlaneGeometry(size[0], size[1]),
      new MeshBasicMaterial({
        color: new Color(light, light, light * 0.97),
        side: DoubleSide,
      }),
    )
    panel.position.set(at[0], at[1], at[2])
    panel.lookAt(0, 0, 0)
    room.add(panel)
  }
  const generator = new PMREMGenerator(renderer)
  const { texture } = generator.fromScene(room, 0.02)
  generator.dispose()
  return texture
}

function addLight(scene: Scene) {
  const lamp = new DirectionalLight('#fff8f0', 1.9)
  lamp.position.set(-3.2, 5.5, 9)
  lamp.target.position.set(0, -4, 0)
  lamp.castShadow = true
  lamp.shadow.mapSize.set(1024, 1024)
  lamp.shadow.radius = 14
  lamp.shadow.blurSamples = 20
  lamp.shadow.bias = -0.0004
  const { camera } = lamp.shadow
  Object.assign(camera, { left: -7, right: 7, top: 7, bottom: -9, far: 30 })
  const fill = new DirectionalLight('#ffffff', 0.4)
  fill.position.set(5, -1, 6)

  // The page behind the card, where only the shadow shows. It is drawn first,
  // so the card can swing through it without being shaded
  const page = new Mesh(
    new PlaneGeometry(40, 40),
    new ShadowMaterial({
      color: '#2b1c10',
      opacity: 0.18,
      transparent: false,
      blending: CustomBlending,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
      depthTest: false,
      depthWrite: false,
    }),
  )
  page.position.z = -0.75
  page.renderOrder = -1
  page.receiveShadow = true
  const all = new AmbientLight('#ffffff', 0.7)
  scene.add(lamp, lamp.target, fill, all, page)
}

export interface PassScene {
  // The card's picture was drawn again
  refresh: () => void
  resize: () => void
  stop: () => void
}

// Throws where there is no 3D, or only a slow software version of it
export function mountPassScene(
  box: HTMLElement,
  frontCanvas: HTMLCanvasElement,
  onLost: () => void,
): PassScene {
  const renderer = new WebGLRenderer({
    alpha: true,
    antialias: true,
    failIfMajorPerformanceCaveat: true,
  })
  renderer.toneMapping = NeutralToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = VSMShadowMap
  const view = renderer.domElement
  view.ariaHidden = 'true'
  // Wider than the box for the swing, so it must not catch the form's clicks
  view.className =
    'pointer-events-none absolute top-0 z-10 max-w-none mask-x-from-92%'
  view.style.left = `${-ROOM.side * 100}%`

  const scene = new Scene()
  const camera = new PerspectiveCamera(24, 1, 1, 100)
  const reflections = buildReflections(renderer)
  const front = picture(frontCanvas)
  const card = buildCard(front, reflections)
  const pass = new Group().add(card, buildClip(reflections))
  const strap = buildStrap(reflections)
  scene.add(pass, strap.mesh)
  addLight(scene)

  const sim = createPassSim()
  let frame = 0
  let last = 0
  let owed = 0

  function draw() {
    pass.position.copy(sim.position)
    pass.quaternion.copy(sim.rotation)
    strap.follow(sim)
    renderer.render(scene, camera)
  }

  function tick(now: number) {
    // After a hiccup the pass carries on from where it was
    owed += last ? Math.min((now - last) / 1000, 0.05) : 0
    last = now
    for (; owed >= 1 / STEPS_PER_SECOND; owed -= 1 / STEPS_PER_SECOND)
      sim.step(1 / STEPS_PER_SECOND)
    draw()
    frame = sim.still ? 0 : requestAnimationFrame(tick)
  }

  function wake() {
    if (frame) return
    last = 0
    frame = requestAnimationFrame(tick)
  }

  function resize() {
    const width = box.clientWidth
    if (!width) return
    const unit = width / CARD.width
    const wide = width * (1 + 2 * ROOM.side)
    const high = unit * BOX_HEIGHT + width * ROOM.below
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(wide, high)
    // Far enough back that the resting card matches the box, pixel for pixel
    const tall = high / unit
    camera.aspect = wide / high
    camera.position.set(
      0,
      -HIDDEN - tall / 2,
      tall / 2 / Math.tan((camera.fov * Math.PI) / 360),
    )
    camera.updateProjectionMatrix()
    draw()
  }

  // Taking hold of the card and throwing it
  const ray = new Raycaster()
  let distance = 0
  let start = 0
  function aim(event: PointerEvent) {
    const { left, top, width, height } = view.getBoundingClientRect()
    ray.setFromCamera(
      new Vector2(
        ((event.clientX - left) / width) * 2 - 1,
        1 - ((event.clientY - top) / height) * 2,
      ),
      camera,
    )
    return ray
  }
  const cardAt = (event: PointerEvent) =>
    aim(event).intersectObject(card, true).at(0)

  function onDown(event: PointerEvent) {
    const hit = sim.caught && event.button === 0 ? cardAt(event) : undefined
    if (!hit) return
    box.setPointerCapture(event.pointerId)
    distance = hit.distance
    start = hit.point.x
    sim.grab = {
      local: hit.point
        .clone()
        .sub(sim.position)
        .applyQuaternion(sim.rotation.clone().invert()),
      target: hit.point.clone(),
    }
    box.style.cursor = 'grabbing'
    wake()
  }
  function onMove(event: PointerEvent) {
    if (!sim.grab) {
      box.style.cursor = cardAt(event) ? 'grab' : ''
      return
    }
    const { target } = sim.grab
    aim(event).ray.at(distance, target)
    target.x = MathUtils.clamp(target.x, start - REACH, start + REACH)
  }
  function onUp() {
    sim.grab = null
    box.style.cursor = ''
  }

  const listeners = new AbortController()
  const { signal } = listeners
  box.addEventListener('pointerdown', onDown, { signal })
  box.addEventListener('pointermove', onMove, { signal })
  box.addEventListener('pointerup', onUp, { signal })
  box.addEventListener('pointercancel', onUp, { signal })
  view.addEventListener('webglcontextlost', onLost, { signal })

  if (isCalm())
    for (let i = 0; i < 15 * STEPS_PER_SECOND && !sim.still; i++)
      sim.step(1 / STEPS_PER_SECOND)
  resize()
  box.append(view)
  if (!sim.still) wake()

  return {
    refresh() {
      front.needsUpdate = true
      if (!frame) draw()
    },
    resize,
    stop() {
      listeners.abort()
      cancelAnimationFrame(frame)
      renderer.dispose()
      // Frees everything the graphics card holds for this scene
      renderer.forceContextLoss()
      view.remove()
      box.style.cursor = ''
    },
  }
}
