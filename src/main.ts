import { initWarehouse } from './warehouse'

/** Scroll each long screenshot inside its frame as the frame crosses the screen. */
function initScreens() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const visible = new Set<HTMLElement>()
  let queued = false

  const update = () => {
    queued = false
    for (const screen of visible) {
      const reel = screen.firstElementChild as HTMLElement
      const rect = screen.getBoundingClientRect()
      const spare = reel.offsetHeight - screen.clientHeight
      // Hold the top of the page still until the frame is fully in view.
      const start = window.innerHeight - rect.height
      const progress = Math.min(Math.max((start - rect.top) / (start + rect.height * 0.6), 0), 1)
      const travel = Math.min(spare, rect.height * 1.6)
      screen.style.setProperty('--pan', `${(-travel * progress).toFixed(1)}px`)
    }
  }
  const queue = () => {
    if (!queued) requestAnimationFrame(update)
    queued = true
  }

  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) visible.add(target as HTMLElement)
      else visible.delete(target as HTMLElement)
    }
    queue()
  })
  document.querySelectorAll<HTMLElement>('[data-pan]').forEach(screen => observer.observe(screen))
  addEventListener('scroll', queue, { passive: true })
  addEventListener('resize', queue)
}

/** Open a role when it is linked to, and mark the one being read in the tower. */
function initRoles() {
  const roles = [...document.querySelectorAll<HTMLDetailsElement>('.role')]
  const links = new Map(
    [...document.querySelectorAll<HTMLAnchorElement>('.tower-roles a')].map(link => [link.hash.slice(1), link]),
  )

  const openFromHash = () => {
    const role = roles.find(item => item.id === location.hash.slice(1))
    if (role) role.open = true
  }
  links.forEach((link, id) =>
    link.addEventListener('click', () => {
      const role = roles.find(item => item.id === id)
      if (role) role.open = true
    }),
  )
  addEventListener('hashchange', openFromHash)
  openFromHash()

  let current: string | undefined
  const mark = () => {
    const line = 180
    const reading = roles.filter(role => role.getBoundingClientRect().top < line).pop() ?? roles[0]
    if (reading.id === current) return
    current = reading.id
    links.forEach((link, id) => {
      if (id === current) link.setAttribute('aria-current', 'true')
      else link.removeAttribute('aria-current')
    })
  }
  addEventListener('scroll', mark, { passive: true })
  mark()
}

async function showGithubStars() {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('a[data-github-repo]')]
  await Promise.allSettled(
    links.map(async link => {
      const response = await fetch(`https://api.github.com/repos/${link.dataset.githubRepo}`, {
        headers: { Accept: 'application/vnd.github+json' },
      })
      if (!response.ok) return
      const { stargazers_count: count } = await response.json()
      if (typeof count !== 'number' || count === 0) return
      const stars = document.createElement('span')
      stars.className = 'stars'
      stars.textContent = `${count.toLocaleString()} ${count === 1 ? 'star' : 'stars'}`
      link.after(stars)
    }),
  )
}

initWarehouse()
initScreens()
initRoles()
showGithubStars()
