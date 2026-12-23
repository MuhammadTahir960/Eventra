import { LOGO_CHECK, LOGO_LETTERS } from '@/components/logo-paths'
import { SHEET, SLOT, STRAP } from './constants'

export interface PassDetails {
  name: string
  role: string
  email: string
  since: string
  initials: string
}

const DISPLAY = "'Bricolage Grotesque Variable'"
const TURN = "'Instrument Serif'"
const TEXT = "'Inter Variable'"

export function loadPassFonts() {
  return Promise.all(
    [`700 58px ${DISPLAY}`, `italic 32px ${TURN}`, `14px ${TEXT}`].map((font) =>
      document.fonts?.load(font),
    ),
  )
}

export function token(name: string) {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(`--${name}`)
    .trim()
}

function drawLogo(g: CanvasRenderingContext2D, width: number, check: string) {
  const scale = width / 3166
  g.save()
  g.scale(scale, scale)
  g.translate(-43, 660)
  g.fill(new Path2D(LOGO_LETTERS))
  g.strokeStyle = check
  g.lineWidth = 128
  g.lineCap = g.lineJoin = 'round'
  g.stroke(new Path2D(LOGO_CHECK))
  g.restore()
}

// Text cut to a width, with "…" where it stops
function fit(g: CanvasRenderingContext2D, text: string, width: number) {
  if (g.measureText(text).width <= width) return text
  let end = text.length
  while (end > 1 && g.measureText(`${text.slice(0, end)}…`).width > width) end--
  return `${text.slice(0, end)}…`
}

// Fills lines word by word; `split` also breaks words too long for a line
function wrap(
  g: CanvasRenderingContext2D,
  text: string,
  width: number,
  split: boolean,
) {
  const fits = (part: string) => g.measureText(part).width <= width
  const lines: string[] = []
  for (let word of text.split(/\s+/)) {
    const longer = `${lines.at(-1)} ${word}`
    if (lines.length && fits(longer)) {
      lines[lines.length - 1] = longer
      continue
    }
    while (split && !fits(word)) {
      let end = word.length - 1
      while (end > 1 && !fits(word.slice(0, end))) end--
      end = word.lastIndexOf('-', end - 1) + 1 || end
      lines.push(word.slice(0, end))
      word = word.slice(end)
    }
    lines.push(word)
  }
  return lines
}

// Clears the sheet and cuts out the card: round corners and the slot
function startSheet(canvas: HTMLCanvasElement) {
  const { width, height, scale } = SHEET
  canvas.width = width * scale
  canvas.height = height * scale
  const g = canvas.getContext('2d')
  if (!g) return null
  g.scale(scale, scale)
  g.beginPath()
  g.roundRect(1.5, 1.5, width - 3, height - 3, 29)
  const slot = [SLOT.width * 100 + 3, SLOT.height * 100 + 3]
  g.roundRect((width - slot[0]) / 2, 20 - slot[1] / 2, slot[0], slot[1], 9.5)
  g.clip('evenodd')
  g.fillStyle = token('ink')
  g.fillRect(0, 0, width, height)
  return g
}

// `shown` is the card's width on the page: small cards get larger small print
export function drawFront(
  canvas: HTMLCanvasElement,
  details: PassDetails,
  picture: HTMLImageElement | null,
  shown: number,
) {
  const g = startSheet(canvas)
  if (!g) return
  const { width, height, pad } = SHEET
  const [ink, sand, flame] = ['ink', 'sand', 'flame'].map(token)
  const room = width - pad * 2

  g.fillStyle = flame
  g.fillRect(0, 0, width, 270)
  g.fillStyle = ink
  g.beginPath()
  g.arc(200, 178, 106, 0, Math.PI * 2)
  g.fill()
  g.save()
  g.beginPath()
  g.arc(200, 178, 98, 0, Math.PI * 2)
  g.clip()
  g.fillStyle = token('sand-raised')
  g.fillRect(102, 80, 196, 196)
  if (picture) g.drawImage(picture, 102, 80, 196, 196)
  else {
    g.fillStyle = ink
    g.font = `500 74px ${TEXT}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(details.initials, 200, 182)
  }
  g.restore()

  // From the bottom up: small print, a line, the role, then the name
  const small = Math.max(14, (12 * width) / shown)
  const stacked = small > 15
  let y = height - 34
  g.font = `${small}px ${TEXT}`
  g.fillStyle = token('ink-muted')
  if (stacked) {
    g.fillText(details.since, pad, y)
    y -= small * 1.45
  } else {
    g.textAlign = 'right'
    g.fillText(details.since, width - pad, y)
    g.textAlign = 'left'
  }
  const beside = stacked ? 0 : g.measureText(details.since).width + 16
  g.fillStyle = sand
  g.fillText(fit(g, details.email, room - beside), pad, y)
  y -= small + 16
  g.fillStyle = token('ink-line')
  g.fillRect(pad, y, room, 1)
  y -= 22
  g.fillStyle = sand
  g.font = `italic 32px ${TURN}`
  g.fillText(details.role, pad, y)
  y -= 40

  let size = 60
  let lines: string[]
  do {
    size -= 2
    g.font = `700 ${size}px ${DISPLAY}`
    g.letterSpacing = `${-0.03 * size}px`
    lines = wrap(g, details.name, room, size <= 36)
  } while (
    size > 20 &&
    (lines.length * size * 0.95 > y - 290 ||
      lines.some((line) => g.measureText(line).width > room))
  )
  lines.reverse().forEach((line, i) => {
    g.fillText(line, pad, y - i * size * 0.95)
  })
  g.letterSpacing = '0px'
}

export function drawBack(canvas: HTMLCanvasElement) {
  const g = startSheet(canvas)
  if (!g) return
  g.fillStyle = token('sand')
  g.translate(90, 257)
  drawLogo(g, 220, token('flame'))
}

// The strap, laid flat with its lower end at the bottom of the canvas
export function drawStrap(canvas: HTMLCanvasElement) {
  const width = (canvas.width = 224)
  const height = (canvas.height = Math.round(
    (STRAP.length / STRAP.width) * width,
  ))
  const g = canvas.getContext('2d')
  if (!g) return
  g.fillStyle = token('flame')
  g.fillRect(0, 0, width, height)
  // Sewn edges and the rows of the weave
  g.fillStyle = 'rgb(17 17 17 / 0.16)'
  g.fillRect(0, 0, 9, height)
  g.fillRect(width - 9, 0, 9, height)
  g.fillStyle = 'rgb(17 17 17 / 0.055)'
  for (let y = 0; y < height; y += 5) g.fillRect(0, y, width, 2)
  g.fillStyle = token('ink')
  for (let y = height - 450; y > -340; y -= 520) {
    g.save()
    g.translate(145, y)
    g.rotate(Math.PI / 2)
    drawLogo(g, 340, token('sand'))
    g.restore()
  }
}

// A small tile of woven threads: light is high, dark is low
export function drawWeave(canvas: HTMLCanvasElement) {
  canvas.width = canvas.height = 32
  const g = canvas.getContext('2d')
  if (!g) return
  for (let y = 0; y < 32; y += 4) {
    const thread = g.createLinearGradient(0, y, 0, y + 4)
    thread.addColorStop(0, '#444')
    thread.addColorStop(0.5, '#fff')
    thread.addColorStop(1, '#444')
    g.fillStyle = thread
    for (let x = 0; x < 32; x += 8) g.fillRect(x + (y % 8), y, 7, 4)
  }
}
