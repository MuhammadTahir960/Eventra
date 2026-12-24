import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { avatarUrl } from '@/lib/avatar'
import { initials } from '@/lib/initial'
import { cn } from '@/lib/utils'
import { ROLE_LABEL, type SessionUser } from '../auth-store'
import { drawFront, loadPassFonts } from '../pass/draw'
import type { PassScene } from '../pass/scene'

async function loadPicture(src: string | undefined) {
  if (!src) return null
  const image = new Image()
  image.src = src
  await image.decode()
  return image
}

// The account as an event pass that drops in on its strap, in 3D, and can be
// thrown around. It shows the form's values, so a new name or picture is seen
// before it is saved. Without 3D the same card is shown flat.
export function ProfilePass({
  name,
  user,
}: {
  name: string
  user: SessionUser
}) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<PassScene>(undefined)
  const [flat, setFlat] = useState(false)
  const shownName = name || 'Your name'
  const role = ROLE_LABEL[user.role]
  const since = `Member since ${new Date(user.created_at).getFullYear()}`
  const picture = avatarUrl(user.avatar)
  const letters = initials(user)

  // A new object once the fonts are in too, so the card is drawn again
  const [loaded, setLoaded] = useState<{ image: HTMLImageElement | null }>({
    image: null,
  })

  useEffect(() => {
    let gone = false
    // Missing fonts or a missing picture leave a plainer card, not none
    void Promise.allSettled([loadPicture(picture), loadPassFonts()]).then(
      ([result]) => {
        if (!gone)
          setLoaded({
            image: result.status === 'fulfilled' ? result.value : null,
          })
      },
    )
    return () => {
      gone = true
    }
  }, [picture])

  const draw = useCallback(() => {
    if (!box.current || !canvas.current) return
    drawFront(
      canvas.current,
      { name: shownName, role, email: user.email, since, initials: letters },
      loaded.image,
      box.current.clientWidth || 400,
    )
    scene.current?.refresh()
  }, [shownName, role, user.email, since, letters, loaded])
  useEffect(draw, [draw])

  // Apart from the drawing: typing a name must not resize the 3D view
  const onResize = useEffectEvent(() => {
    draw()
    scene.current?.resize()
  })
  useEffect(() => {
    if (!box.current) return
    const observer = new ResizeObserver(() => onResize())
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const element = box.current
    const front = canvas.current
    if (!element || !front) return
    let gone = false
    const showFlat = () => {
      if (!gone) setFlat(true)
    }
    // three.js is large, so only this page loads it
    Promise.all([import('../pass/scene'), loadPassFonts()])
      .then(([{ mountPassScene }]) => {
        if (!gone) scene.current = mountPassScene(element, front, showFlat)
      })
      .catch(showFlat)
    return () => {
      gone = true
      scene.current?.stop()
      scene.current = undefined
    }
  }, [])

  return (
    <div
      ref={box}
      className="@container relative mx-auto aspect-[400/722] w-60 touch-pan-y self-start select-none md:w-full"
    >
      <div className="sr-only">
        <p>{shownName}</p>
        <p>{role}</p>
        <p>{user.email}</p>
        <p>{since}</p>
      </div>
      <div aria-hidden className={cn(!flat && 'invisible')}>
        <div className="mx-auto h-[33cqw] w-[14cqw] bg-flame" />
        <div className="relative z-10 mx-auto h-[8.5cqw] w-[6.5cqw] rounded-[2.2cqw] border-[1.2cqw] border-[#8d887d]" />
        <canvas
          ref={canvas}
          className="absolute bottom-0 aspect-[400/560] w-full rounded-[7.5cqw] shadow-[0_34px_60px_-22px_rgb(17_17_17/0.55)]"
        />
      </div>
    </div>
  )
}
