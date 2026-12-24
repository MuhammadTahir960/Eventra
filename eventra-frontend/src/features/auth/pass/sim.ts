import { Quaternion, Vector3 } from 'three'
import { CARD, HANG, MOTION, STRAP } from './constants'

// The pass's motion: a strap of light points with one solid card on its end.
// Every small step moves them freely, then pulls them back to what the strap
// allows (position based dynamics); the speeds follow from where they ended up.

const { nodes, length } = STRAP
const { width: w, height: h, thickness: t } = CARD
const SEGMENT = length / nodes
// The card's resistance to turning, inverted, for a mass of 1
const INVERSE_INERTIA = new Vector3(
  12 / (h * h + t * t),
  12 / (w * w + t * t),
  12 / (w * w + h * h),
)
const HANG_POINT = new Vector3(0, HANG, 0)
const SUBSTEPS_PER_SECOND = 1200

export interface Grab {
  // Held point, from the card's centre, and where the pointer wants it
  local: Vector3
  target: Vector3
}

export interface PassSim {
  strap: Vector3[]
  position: Vector3
  rotation: Quaternion
  // How far the card is turned from facing front
  yaw: number
  caught: boolean
  still: boolean
  grab: Grab | null
  step: (seconds: number) => void
}

export function createPassSim(): PassSim {
  const light = MOTION.nodeLightness
  const anchor = new Vector3(0, MOTION.drop, 0)
  const braking = (MOTION.gravity * (MOTION.drop - MOTION.brake)) / MOTION.brake
  let anchorSpeed = 0
  let calmFor = 0

  // Starts a little crooked and turned to one side, so the catch sets it swinging
  const rotation = new Quaternion()
    .setFromAxisAngle(new Vector3(0, 0, 1), -0.045)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.55))
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.03))
  const hang = new Vector3(0.3, MOTION.drop - 1.9, 0.05)
  const position = hang.clone().sub(point(HANG_POINT))
  const speed = new Vector3()
  const spin = new Vector3(0, -0.8, 0)
  const before = { position: new Vector3(), rotation: new Quaternion() }

  const strap = Array.from({ length: nodes + 1 }, (_, i) => {
    const part = i / nodes
    const node = anchor.clone().lerp(hang, part)
    node.x += Math.sin(part * Math.PI * 2) * 0.1
    node.z += Math.sin(part * Math.PI) * 0.06
    return node
  })
  const strapBefore = strap.map((node) => node.clone())
  const strapSpeed = strap.map(() => new Vector3())

  const sim: PassSim = {
    strap,
    position,
    rotation,
    yaw: 0,
    caught: false,
    still: false,
    grab: null,
    step,
  }

  // A point on the card, from its centre, in the world's directions
  function point(local: Vector3) {
    return local.clone().applyQuaternion(rotation)
  }

  function turnedBy(push: Vector3) {
    return push
      .applyQuaternion(rotation.clone().invert())
      .multiply(INVERSE_INERTIA)
      .applyQuaternion(rotation)
  }

  function rotateBy(turn: Vector3) {
    const angle = turn.length()
    if (angle < 1e-12) return
    rotation
      .premultiply(
        new Quaternion().setFromAxisAngle(turn.divideScalar(angle), angle),
      )
      .normalize()
  }

  // Moves a point of the card towards `target`, shifting and turning the card
  function pullCard(local: Vector3, target: Vector3, slack: number, give = 0) {
    const arm = point(local)
    const pull = target.clone().sub(position).sub(arm)
    const distance = pull.length()
    if (distance <= slack || distance < 1e-9) return null
    const direction = pull.divideScalar(distance)
    const lever = arm.cross(direction)
    const turn = turnedBy(lever.clone())
    const amount = (distance - slack) / (1 + lever.dot(turn) + give)
    position.addScaledVector(direction, amount)
    rotateBy(turn.multiplyScalar(amount))
    return { direction, amount }
  }

  function moveFreely(dt: number) {
    if (!sim.caught) {
      anchorSpeed += (anchor.y > MOTION.brake ? -MOTION.gravity : braking) * dt
      anchor.y = Math.max(anchor.y + Math.min(anchorSpeed, -0.4) * dt, 0)
      sim.caught = anchor.y === 0
      strap[0].copy(anchor)
    }
    for (let i = 1; i <= nodes; i++) {
      strapSpeed[i].y -= MOTION.gravity * dt
      strapSpeed[i].multiplyScalar(1 - 2.5 * dt)
      strapBefore[i].copy(strap[i])
      strap[i].addScaledVector(strapSpeed[i], dt)
    }
    // A hand on the card steadies it
    speed.y -= MOTION.gravity * dt
    speed.multiplyScalar(1 - (sim.grab ? 3 : MOTION.air * 0.55) * dt)
    spin.multiplyScalar(1 - (sim.grab ? 5 : MOTION.air) * dt)
    const front = new Vector3(0, 0, 1).applyQuaternion(rotation)
    sim.yaw = Math.atan2(front.x, front.z)
    spin.y -= (sim.yaw * MOTION.twist + spin.y * MOTION.twistDrag) * dt

    before.position.copy(position)
    before.rotation.copy(rotation)
    position.addScaledVector(speed, dt)
    rotateBy(spin.clone().multiplyScalar(dt))
  }

  function pullStrap(a: number, b: number, limit: number, longest: boolean) {
    const gap = strap[b].clone().sub(strap[a])
    const distance = gap.length() || 1e-6
    if (longest ? distance <= limit : distance >= limit) return
    const weightA = a ? light : 0
    const share =
      ((distance - limit) / distance / (weightA + light)) * (longest ? 1 : 0.12)
    strap[a].addScaledVector(gap, share * weightA)
    strap[b].addScaledVector(gap, -share * light)
  }

  function holdTogether(dt: number) {
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < nodes; i++) pullStrap(i, i + 1, SEGMENT, true)
      // Webbing doesn't fold sharply
      for (let i = 0; i < nodes - 1; i++)
        pullStrap(i, i + 2, SEGMENT * 1.75, false)
      const joined = pullCard(HANG_POINT, strap[nodes], 0, light)
      if (joined)
        strap[nodes].addScaledVector(joined.direction, -joined.amount * light)
      const give = 1 / (dt * dt * 3)
      pullCard(HANG_POINT, anchor, length, MOTION.stretch * give)
      if (sim.grab) pullCard(sim.grab.local, sim.grab.target, 0, 0.0015 * give)
    }
  }

  function readSpeeds(dt: number) {
    for (let i = 1; i <= nodes; i++)
      strapSpeed[i].copy(strap[i]).sub(strapBefore[i]).divideScalar(dt)
    speed.copy(position).sub(before.position).divideScalar(dt)
    const turn = rotation.clone().multiply(before.rotation.invert())
    spin.set(turn.x, turn.y, turn.z).multiplyScalar((turn.w < 0 ? -2 : 2) / dt)

    const arm = point(HANG_POINT)
    const up = anchor.clone().sub(position).sub(arm)
    const distance = up.length()
    if (distance <= length * 0.999) return
    up.divideScalar(distance)
    const rate =
      spin.clone().cross(arm).add(speed).dot(up) -
      (sim.caught ? 0 : anchorSpeed * up.y)
    const lever = arm.cross(up)
    const turned = turnedBy(lever.clone())
    const soaked =
      (-rate * (1 - Math.exp(-MOTION.soak * dt))) / (1 + lever.dot(turned))
    speed.addScaledVector(up, soaked)
    spin.addScaledVector(turned, soaked)
  }

  function step(seconds: number) {
    const count = Math.max(1, Math.ceil(seconds * SUBSTEPS_PER_SECOND))
    for (let i = 0; i < count; i++) {
      moveFreely(seconds / count)
      holdTogether(seconds / count)
      readSpeeds(seconds / count)
    }
    const calm =
      sim.caught &&
      !sim.grab &&
      speed.lengthSq() + spin.lengthSq() * 4 < 0.004 &&
      Math.abs(sim.yaw) < 0.02
    calmFor = calm ? calmFor + seconds : 0
    sim.still = calmFor > 0.4
  }

  return sim
}
