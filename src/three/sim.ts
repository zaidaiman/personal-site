/**
 * A small warehouse: a rack of slots, bins that live in them, and cranes that
 * carry bins between slots. Dark bins belong in the slots that spell the name;
 * pale bins are ordinary stock that keeps moving in the background.
 *
 * This file is plain logic with no rendering, so scene.ts only has to draw it.
 */

export const CELL_W = 1
export const CELL_H = 1.1
/** How far in front of the rack a crane carries a bin. */
const CARRY_Z = 1.55
const NAME_Z = 0.42

const GLYPHS: Record<string, string[]> = {
  Z: ['11111', '00001', '00001', '00010', '00100', '01000', '10000', '10000', '11111'],
  A: ['01110', '10001', '10001', '10001', '11111', '10001', '10001', '10001', '10001'],
  I: ['111', '010', '010', '010', '010', '010', '010', '010', '111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '10001', '10001', '11110'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001', '10001', '10001'],
  N: ['10001', '11001', '11001', '10101', '10101', '10011', '10011', '10001', '10001'],
}
const GLYPH_H = 9
const LETTER_GAP = 2
const WORD_GAP = 3

export interface Layout {
  lines: string[]
  /** Columns of rack beyond the name on each side, so it can run off screen. */
  bleed: number
}

type ToteState = 'stored' | 'claimed' | 'carried' | 'flying'

export interface Tote {
  name: boolean
  slot: number
  state: ToteState
  x: number
  y: number
  z: number
  spin: number
  flight?: { x: number; y: number; t: number; wait: number; duration: number }
}

interface Order {
  tote: number
  target: number
  restore: boolean
}

type CraneStep = 'idle' | 'toPick' | 'pick' | 'toPlace' | 'place' | 'home'

export interface Crane {
  x: number
  y: number
  reach: number
  /** The gap between letters this crane belongs to. */
  gap: number
  /** Where it parks. The scene nudges this so the crane lines up with its gap. */
  home: number
  step: CraneStep
  order?: Order
  fromX: number
  fromY: number
  toX: number
  toY: number
  t: number
  duration: number
}

export type Phase = 'sorting' | 'running' | 'down' | 'recovering'

export interface SimEvents {
  phase: (phase: Phase, detail: { misplaced: number; seconds: number; waiting: number }) => void
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

export class Warehouse {
  readonly cols: number
  readonly rows: number
  readonly nameStart: number
  readonly nameCols: number
  readonly totes: Tote[] = []
  readonly cranes: Crane[] = []
  phase: Phase = 'sorting'

  private readonly isName: Uint8Array
  private readonly slots: Int32Array
  private readonly reserved: Uint8Array
  private orders: Order[] = []
  private arrival = 0
  private phaseTime = 0

  constructor(
    layout: Layout,
    private readonly events: SimEvents,
    private readonly random: () => number = Math.random,
  ) {
    const widths = layout.lines.map(line => lineWidth(line))
    this.nameCols = Math.max(...widths)
    this.nameStart = layout.bleed
    this.cols = this.nameCols + layout.bleed * 2
    this.rows = layout.lines.length * GLYPH_H + (layout.lines.length - 1) * 2 + 4

    const size = this.cols * this.rows
    this.isName = new Uint8Array(size)
    this.reserved = new Uint8Array(size)
    this.slots = new Int32Array(size).fill(-1)

    const gaps: number[] = []
    layout.lines.forEach((line, lineIndex) => {
      let col = layout.bleed + Math.floor((this.nameCols - widths[lineIndex]) / 2)
      const top = this.rows - 3 - lineIndex * (GLYPH_H + 2)
      for (const [i, letter] of [...line].entries()) {
        if (letter === ' ') {
          col += WORD_GAP
          continue
        }
        const glyph = GLYPHS[letter]
        glyph.forEach((row, r) => {
          for (let c = 0; c < row.length; c++) {
            if (row[c] === '1') this.isName[(top - r) * this.cols + col + c] = 1
          }
        })
        col += glyph[0].length + LETTER_GAP
        if (lineIndex === 0 || i % 2) gaps.push(col - LETTER_GAP / 2 - 0.5)
      }
    })

    for (let slot = 0; slot < size; slot++) {
      if (this.isName[slot]) this.addTote(slot, true)
      else if (this.random() < 0.62) this.addTote(slot, false)
    }

    // Idle cranes park in the gaps between letters, where they hide nothing.
    const homes = [layout.bleed - LETTER_GAP / 2 - 0.5, ...gaps]
    homes.forEach((home, i) => {
      const y = (i * 5 + 3) % this.rows
      this.cranes.push({
        x: home, y, reach: 0, gap: home, home, step: 'idle',
        fromX: home, fromY: y, toX: home, toY: y, t: 0, duration: 1,
      })
    })
  }

  get waiting() {
    return this.orders.length
  }

  get misplaced() {
    let count = 0
    for (const tote of this.totes) if (tote.name && !this.isName[tote.slot]) count++
    return count
  }

  /** Move a share of the name bins straight to other slots, with no animation. */
  shuffle(share: number) {
    this.totes.forEach((tote, index) => {
      if (!tote.name || this.random() > share) return
      const target = this.randomEmptySlot()
      if (target < 0) return
      const old = tote.slot
      this.slots[old] = -1
      this.settle(index, target)
      this.reserved[old] = 1
      this.orders.push({ tote: index, target: old, restore: true })
    })
    this.setPhase(this.orders.length ? 'sorting' : 'running')
  }

  /** Throw bins near a point out to random empty slots. */
  knock(x: number, y: number, radius: number, share = 1) {
    this.totes.forEach((tote, index) => {
      if (tote.state !== 'stored') return
      const distance = Math.hypot(tote.x - x, tote.y - y)
      if (distance > radius || this.random() > share) return
      // A bin that is already lost and waiting for a crane stays where it is.
      if (tote.name && !this.isName[tote.slot]) return
      const target = this.randomEmptySlot()
      if (target < 0) return
      const old = tote.slot
      this.slots[old] = -1
      this.slots[target] = index
      tote.slot = target
      tote.state = 'flying'
      tote.flight = {
        x: tote.x, y: tote.y, t: 0,
        wait: Math.min(distance * 0.035, 0.6),
        duration: 0.55 + this.random() * 0.35,
      }
      if (tote.name) {
        this.reserved[old] = 1
        this.orders.push({ tote: index, target: old, restore: true })
      }
    })
    if (this.phase === 'running' && this.misplaced) this.setPhase('sorting')
  }

  cutNetwork() {
    if (this.phase !== 'down') this.setPhase('down')
  }

  reconnect() {
    if (this.phase === 'down') this.setPhase('recovering')
  }

  update(dt: number) {
    this.phaseTime += dt
    this.updateFlights(dt)

    // Orders keep arriving whether or not the cranes can hear about them.
    this.arrival -= dt
    if (this.arrival <= 0 && this.phase !== 'sorting') {
      this.arrival = 0.18 + this.random() * 0.42
      this.addStockOrder()
    }

    if (this.phase === 'down') return
    const speed = this.phase === 'recovering' ? 1.35 : 1
    for (const crane of this.cranes) this.updateCrane(crane, dt * speed)

    if ((this.phase === 'sorting' || this.phase === 'recovering') && !this.orders.length && !this.misplaced) {
      this.setPhase('running')
    }
  }

  private setPhase(phase: Phase) {
    const seconds = this.phaseTime
    this.phase = phase
    this.phaseTime = 0
    this.events.phase(phase, { misplaced: this.misplaced, seconds, waiting: this.waiting })
  }

  private addTote(slot: number, name: boolean) {
    this.totes.push({ name, slot, state: 'stored', x: 0, y: 0, z: 0, spin: 0 })
    this.settle(this.totes.length - 1, slot)
  }

  private settle(index: number, slot: number) {
    const tote = this.totes[index]
    this.slots[slot] = index
    tote.slot = slot
    tote.state = 'stored'
    tote.x = slot % this.cols
    tote.y = Math.floor(slot / this.cols)
    tote.z = this.restZ(tote)
    tote.spin = 0
  }

  private restZ(tote: Tote) {
    return tote.name ? NAME_Z : 0
  }

  private randomEmptySlot() {
    for (let tries = 0; tries < 60; tries++) {
      // Stay near the visible part of the rack rather than out in the bleed.
      const col = this.nameStart - 2 + Math.floor(this.random() * (this.nameCols + 4))
      const slot = Math.floor(this.random() * this.rows) * this.cols + col
      if (this.slots[slot] === -1 && !this.isName[slot] && !this.reserved[slot]) return slot
    }
    return -1
  }

  private addStockOrder() {
    for (let tries = 0; tries < 20; tries++) {
      const index = Math.floor(this.random() * this.totes.length)
      const tote = this.totes[index]
      if (tote.name || tote.state !== 'stored') continue
      if (tote.x < this.nameStart - 3 || tote.x > this.nameStart + this.nameCols + 2) continue
      const target = this.randomEmptySlot()
      if (target < 0) return
      this.reserved[target] = 1
      tote.state = 'claimed'
      this.orders.push({ tote: index, target, restore: false })
      return
    }
  }

  private updateFlights(dt: number) {
    for (const tote of this.totes) {
      const flight = tote.flight
      if (!flight) continue
      if (flight.wait > 0) {
        flight.wait -= dt
        continue
      }
      flight.t = Math.min(flight.t + dt / flight.duration, 1)
      const k = ease(flight.t)
      const endX = tote.slot % this.cols
      const endY = Math.floor(tote.slot / this.cols)
      tote.x = flight.x + (endX - flight.x) * k
      tote.y = flight.y + (endY - flight.y) * k
      tote.z = this.restZ(tote) + Math.sin(flight.t * Math.PI) * 4.5
      tote.spin = Math.sin(flight.t * Math.PI) * (endX > flight.x ? -1.1 : 1.1)
      if (flight.t === 1) {
        tote.flight = undefined
        this.settle(this.totes.indexOf(tote), tote.slot)
      }
    }
  }

  private takeOrder(crane: Crane) {
    let best = -1
    let bestScore = Infinity
    this.orders.forEach((order, i) => {
      const tote = this.totes[order.tote]
      if (tote.state === 'flying') return
      // Prefer near bins and nearby destinations, so cranes spread along the rack.
      const reach = Math.abs(tote.x - crane.x) + Math.abs(tote.y - crane.y)
      const haul = Math.abs((order.target % this.cols) - crane.gap) * 0.7
      const score = reach + haul + (order.restore ? 0 : 1000)
      if (score < bestScore) {
        best = i
        bestScore = score
      }
    })
    return best < 0 ? undefined : this.orders.splice(best, 1)[0]
  }

  private send(crane: Crane, step: CraneStep, x: number, y: number) {
    crane.step = step
    crane.fromX = crane.x
    crane.fromY = crane.y
    crane.toX = x
    crane.toY = y
    crane.t = 0
    crane.duration = 0.16 + Math.max(Math.abs(x - crane.x) / 42, Math.abs(y - crane.y) / 20)
  }

  private updateCrane(crane: Crane, dt: number) {
    if (crane.step === 'idle' || crane.step === 'home') {
      const order = this.takeOrder(crane)
      if (order) {
        const tote = this.totes[order.tote]
        tote.state = 'claimed'
        crane.order = order
        this.send(crane, 'toPick', tote.x, tote.y)
      } else if (crane.step === 'idle') {
        if (Math.abs(crane.x - crane.home) > 0.01) {
          this.send(crane, 'home', crane.home, crane.y)
          crane.duration *= 2.5
        }
        return
      }
    }

    crane.t = Math.min(crane.t + dt / crane.duration, 1)
    const order = crane.order
    const tote = order && this.totes[order.tote]

    if (crane.step === 'toPick' || crane.step === 'toPlace' || crane.step === 'home') {
      const k = ease(crane.t)
      crane.x = crane.fromX + (crane.toX - crane.fromX) * k
      crane.y = crane.fromY + (crane.toY - crane.fromY) * k
      if (crane.step === 'toPlace' && tote) {
        tote.x = crane.x
        tote.y = crane.y
      }
    } else if (tote) {
      // Forks go out for the first half of a pick or place, and back for the second.
      crane.reach = Math.sin(crane.t * Math.PI)
      const rest = this.restZ(tote)
      if (crane.step === 'pick' && crane.t > 0.5) tote.z = CARRY_Z - (CARRY_Z - rest) * crane.reach
      if (crane.step === 'place' && crane.t < 0.5) tote.z = CARRY_Z - (CARRY_Z - rest) * crane.reach
      if (crane.step === 'place' && crane.t >= 0.5) tote.z = rest
    }

    if (crane.t < 1) return

    switch (crane.step) {
      case 'toPick':
        crane.step = 'pick'
        crane.t = 0
        crane.duration = 0.22
        break
      case 'pick':
        if (!order || !tote) break
        crane.reach = 0
        this.slots[tote.slot] = -1
        tote.state = 'carried'
        tote.z = CARRY_Z
        this.send(crane, 'toPlace', order.target % this.cols, Math.floor(order.target / this.cols))
        break
      case 'toPlace':
        crane.step = 'place'
        crane.t = 0
        crane.duration = 0.22
        break
      case 'place':
        if (order) {
          this.reserved[order.target] = 0
          this.settle(order.tote, order.target)
        }
        crane.reach = 0
        crane.order = undefined
        crane.step = 'idle'
        break
      default:
        crane.step = 'idle'
    }
  }
}

function lineWidth(line: string) {
  let width = 0
  for (const letter of line) width += letter === ' ' ? WORD_GAP : GLYPHS[letter][0].length + LETTER_GAP
  return width - LETTER_GAP
}
