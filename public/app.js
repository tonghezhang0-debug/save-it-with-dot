// Buttons say what they are doing until the next page arrives.
document.addEventListener('submit', e => {
  const b = e.submitter
  if (!b?.dataset.busy) return
  if (b.getAttribute('aria-disabled') === 'true') return e.preventDefault()
  b.dataset.label = b.textContent
  b.setAttribute('aria-disabled', 'true')
  const spinner = document.createElement('span')
  spinner.className = 'spinner'
  b.replaceChildren(spinner, b.dataset.busy)
})
addEventListener('pageshow', e => {
  if (e.persisted) for (const b of document.querySelectorAll('[data-label]')) {
    b.textContent = b.dataset.label
    b.removeAttribute('aria-disabled')
  }
})

for (const b of document.querySelectorAll('[data-copy]')) b.onclick = async () => {
  const source = document.getElementById(b.dataset.copy), label = b.textContent
  try {
    await navigator.clipboard.writeText(source.textContent)
    b.textContent = 'Copied'
  } catch {
    getSelection().selectAllChildren(source)
    b.textContent = 'Selected'
  }
  setTimeout(() => { b.textContent = label }, 2000)
}

for (const t of document.querySelectorAll('time[data-local]'))
  t.textContent = new Date(t.dateTime).toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'})

const waiting = document.querySelector('[data-poll]')
if (waiting) {
  const text = waiting.querySelector('[data-text]')
  let busy = false, done = false
  const expire = () => {
    done = true
    text.textContent = 'This line has expired.'
    waiting.querySelector('.spinner').hidden = true
    document.querySelector('[data-expired]').hidden = false
  }
  const check = async () => {
    if (done || busy || document.hidden) return
    busy = true
    try {
      const r = await fetch('/connection', {cache: 'no-store'})
      if (!r.ok) return
      const {paired, expired} = await r.json()
      if (paired) {
        done = true
        text.textContent = 'Got it. Opening your library.'
        location.replace(waiting.dataset.next)
      } else if (expired) expire()
    } catch {} finally { busy = false }
  }
  setInterval(check, 3000)
  document.addEventListener('visibilitychange', check)
  addEventListener('focus', check)
  addEventListener('pageshow', check)
}
