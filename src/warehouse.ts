import type { Scene } from './three/scene'
import type { Phase } from './three/sim'

const SAMPLE_MS = 250
const SAMPLES = 80
const RETRIES_AT = [1500, 3200, 5200]

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Connects the 3D warehouse to the control desk under it. */
export async function initWarehouse() {
  const wall = document.querySelector<HTMLElement>('[data-wall]')
  const desk = document.querySelector<HTMLElement>('[data-desk]')
  if (!wall || !desk) return

  const find = <T extends Element>(selector: string) => desk.querySelector(selector) as T
  const status = find<HTMLElement>('[data-status]')
  const waiting = find<HTMLElement>('[data-waiting]')
  const line = find<SVGPathElement>('[data-line]')
  const outages = find<SVGGElement>('[data-outages]')
  const cutButton = find<HTMLButtonElement>('[data-action="cut"]')
  const knockButton = find<HTMLButtonElement>('[data-action="knock"]')
  const pauseButton = find<HTMLButtonElement>('[data-action="pause"]')

  let SceneClass: typeof Scene
  let scene: Scene | undefined
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches
  let onScreen = true
  let outageClock = -1
  let retry = 0
  const history: { waiting: number; down: boolean }[] = []

  const say = (text: string) => {
    if (status.textContent !== text) status.textContent = text
  }

  const onPhase = (phase: Phase, detail: { misplaced: number; seconds: number; waiting: number }) => {
    const before = desk.dataset.phase
    desk.dataset.phase = phase
    cutButton.disabled = phase === 'down'
    if (phase === 'sorting') say(`Putting ${plural(detail.misplaced, 'bin')} back in place.`)
    if (phase === 'down') say('Network down. Cranes hold their bins while orders queue up.')
    if (phase === 'recovering') say(`Reconnected. Clearing ${plural(detail.waiting, 'order')}.`)
    if (phase === 'running') {
      if (before === 'recovering') say(`Recovered in ${detail.seconds.toFixed(1)} seconds. No orders lost.`)
      else say('Running. Every bin is in place.')
    }
  }

  const build = () => {
    const old = wall.querySelector('canvas')!
    const canvas = old.cloneNode() as HTMLCanvasElement
    scene?.dispose()
    old.replaceWith(canvas)
    outageClock = -1
    scene = new SceneClass(canvas, isNarrow(), { phase: onPhase })
    if (paused) {
      scene.sim.shuffle(0)
      scene.still()
    } else {
      scene.sim.shuffle(0.45)
    }
    canvas.addEventListener('click', () => setPaused(false))
  }

  const isNarrow = () => wall.clientWidth < 700

  const run = () => {
    if (!paused && onScreen && !document.hidden) scene?.play()
    else scene?.pause()
  }

  const setPaused = (value: boolean) => {
    paused = value
    pauseButton.textContent = paused ? 'Play' : 'Pause'
    run()
  }

  const drawChart = () => {
    const peak = Math.max(10, ...history.map(sample => sample.waiting))
    const x = (i: number) => ((i + SAMPLES - history.length) / (SAMPLES - 1)) * 240
    line.setAttribute(
      'd',
      history.map(({ waiting: count }, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${(46 - (count / peak) * 42).toFixed(1)}`).join(''),
    )
    let bands = ''
    for (let i = 0; i < history.length; i++) {
      if (!history[i].down) continue
      let end = i
      while (end + 1 < history.length && history[end + 1].down) end++
      bands += `<rect x="${x(i).toFixed(1)}" y="0" width="${Math.max(x(end) - x(i), 1).toFixed(1)}" height="48"/>`
      i = end
    }
    outages.innerHTML = bands
  }

  const sample = () => {
    if (!scene || paused || !onScreen || document.hidden) return
    const count = scene.sim.waiting
    waiting.textContent = String(count)
    history.push({ waiting: count, down: scene.sim.phase === 'down' })
    if (history.length > SAMPLES) history.shift()
    drawChart()

    if (outageClock < 0) return
    outageClock += SAMPLE_MS
    if (retry < RETRIES_AT.length && outageClock >= RETRIES_AT[retry]) {
      retry++
      if (retry < RETRIES_AT.length) say(`Network down. Retry ${retry} failed, trying again.`)
      else {
        outageClock = -1
        scene.sim.reconnect()
      }
    }
  }

  /** Bring the wall back into view if the person can't see what they just did. */
  const showWall = () => {
    if (wall.getBoundingClientRect().bottom < wall.offsetHeight * 0.55) window.scrollTo({ top: 0 })
  }

  cutButton.addEventListener('click', () => {
    setPaused(false)
    showWall()
    outageClock = 0
    retry = 0
    scene?.sim.cutNetwork()
  })
  knockButton.addEventListener('click', () => {
    setPaused(false)
    showWall()
    if (scene) scene.sim.knock(scene.sim.cols / 2, scene.sim.rows / 2, scene.sim.cols, 0.4)
  })
  pauseButton.addEventListener('click', () => setPaused(!paused))

  try {
    ;({ Scene: SceneClass } = await import('./three/scene'))
    build()
  } catch (error) {
    // No WebGL: show a still picture of the finished rack and leave the desk out.
    console.warn('Showing a still image because 3D is not available.', error)
    wall.innerHTML = '<img class="wall-still" src="/assets/wall.webp" width="1600" height="520" alt="" />'
    return
  }

  desk.hidden = false
  setPaused(paused)
  requestAnimationFrame(() => wall.classList.add('is-ready'))
  setInterval(sample, SAMPLE_MS)

  // Watch the whole hero, not just the wall: on phones the desk can fill the screen.
  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting
    run()
  }).observe(wall.parentElement!)
  document.addEventListener('visibilitychange', run)
  addEventListener('scroll', () => scene?.setScroll(Math.min(scrollY / wall.offsetHeight, 1)), { passive: true })

  let narrow = isNarrow()
  addEventListener('resize', () => {
    if (isNarrow() === narrow) return
    narrow = isNarrow()
    build()
    run()
  })
}
