// Lengths are in units of a quarter of the card's width (100 px on a wide
// screen), so the card is always 4 by 5.6. y points up.
export const CARD = { width: 4, height: 5.6, thickness: 0.05, corner: 0.3 }
export const SLOT = { width: 0.84, height: 0.16, y: CARD.height / 2 - 0.2 }
// Where the metal meets the strap, above the card's centre
export const HANG = CARD.height / 2 + 0.42
export const STRAP = { width: 0.56, length: 2, nodes: 9 }
// The strap hangs from a point this far above the page's content
export const HIDDEN = 0.8
// The box the pass fills on the page: the visible strap, then the card
export const BOX_HEIGHT = STRAP.length + HANG + CARD.height / 2 - HIDDEN
// Room for the swing around that box, as parts of its width
export const ROOM = { side: 0.75, below: 0.35 }
// How far to the side a hand can pull the card before it leaves that room
export const REACH = 1.2

export const MOTION = {
  gravity: 62,
  // How far the whole pass falls, and over what distance it is stopped
  drop: 8.5,
  brake: 1.1,
  air: 1.25,
  // The flat strap turns the card back to face front
  twist: 15,
  twistDrag: 0.9,
  // Webbing hardly stretches, and soaks up the jolt instead of bouncing
  stretch: 0.000006,
  soak: 160,
  // A strap node weighs a 25th of the card
  nodeLightness: 25,
}
export const STEPS_PER_SECOND = 120

// The card's picture is drawn on a 400 by 560 sheet, three times as sharp
export const SHEET = { width: 400, height: 560, scale: 3, pad: 32 }
