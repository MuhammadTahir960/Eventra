import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  CAMERA_BLOCKED,
  CAMERA_BUSY,
  CAMERA_FRAME_WIDTH,
  CAMERA_NOT_FOUND,
  CAMERA_REPEAT_MS,
  CAMERA_SCAN_MS,
  VIEWFINDER_CORNERS,
} from '../constants'

// Asked first so a machine with no camera never flashes the viewfinder
async function cameraPresent() {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.some((device) => device.kind === 'videoinput')
}

type Decode = (frame: HTMLVideoElement) => Promise<string | undefined>

// Not in TypeScript's DOM types yet
type BarcodeDetectorClass = {
  new (options: { formats: string[] }): {
    detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>
  }
  getSupportedFormats(): Promise<string[]>
}

// The browser's own QR reader where it has one (Chrome on Android); otherwise
// jsQR, loaded only now so typing codes by hand never downloads it
async function qrDecoder(): Promise<Decode> {
  const Detector = (window as { BarcodeDetector?: BarcodeDetectorClass })
    .BarcodeDetector
  if (Detector && (await Detector.getSupportedFormats()).includes('qr_code')) {
    const detector = new Detector({ formats: ['qr_code'] })
    return async (frame) => (await detector.detect(frame))[0]?.rawValue
  }
  const { default: jsQR } = await import('jsqr')
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })
  return async (frame) => {
    if (!context) return undefined
    const scale = Math.min(1, CAMERA_FRAME_WIDTH / frame.videoWidth)
    const width = Math.round(frame.videoWidth * scale)
    const height = Math.round(frame.videoHeight * scale)
    // Resizing a canvas reallocates it, so only when the video's size changes
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    context.drawImage(frame, 0, 0, width, height)
    const pixels = context.getImageData(0, 0, width, height)
    return jsQR(pixels.data, width, height, { inversionAttempts: 'dontInvert' })
      ?.data
  }
}

function failure(caught: unknown) {
  const name = caught instanceof DOMException ? caught.name : ''
  if (name === 'NotAllowedError') return CAMERA_BLOCKED
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return CAMERA_NOT_FOUND
  return CAMERA_BUSY
}

// Reads ticket QR codes with the device's back camera and hands each code on.
// The server still decides; this only saves typing the 12 characters.
export function DoorCamera({
  onCode,
  autoStart = false,
}: {
  // False when the page is too busy to take the code: it's offered again
  onCode: (code: string) => boolean
  autoStart?: boolean
}) {
  const video = useRef<HTMLVideoElement>(null)
  const handler = useRef(onCode)
  const supported = Boolean(navigator.mediaDevices?.getUserMedia)
  const [on, setOn] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    handler.current = onCode
  })

  function found(present: boolean) {
    if (present) setOn(true)
    else setError(CAMERA_NOT_FOUND)
  }

  function start() {
    setError('')
    cameraPresent().then(found, () => setError(CAMERA_BUSY))
  }

  useEffect(() => {
    if (!autoStart || !supported) return
    let current = true
    cameraPresent().then(
      (present) => current && found(present),
      () => current && setError(CAMERA_BUSY),
    )
    return () => {
      current = false
    }
    // Only on arrival; the button starts it after that
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!on) return
    let stream: MediaStream | undefined
    let timer = 0
    let stopped = false
    let last = { code: '', at: 0 }

    // A few reads a second find a held-up code just as fast as every frame,
    // without keeping a phone's processor busy for the whole shift
    async function read(element: HTMLVideoElement, decode: Decode) {
      if (element.readyState >= element.HAVE_ENOUGH_DATA) {
        const code = await decode(element).catch(() => undefined)
        const now = Date.now()
        if (!stopped && code) {
          const inView = code === last.code && now - last.at <= CAMERA_REPEAT_MS
          if (inView || handler.current(code)) last = { code, at: now }
        }
      }
      if (!stopped)
        timer = window.setTimeout(
          () => void read(element, decode),
          CAMERA_SCAN_MS,
        )
    }

    Promise.all([
      navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      }),
      qrDecoder(),
    ])
      .then(([opened, decode]) => {
        if (stopped || !video.current) {
          opened.getTracks().forEach((track) => track.stop())
          return
        }
        stream = opened
        video.current.srcObject = opened
        void video.current.play()
        void read(video.current, decode)
      })
      .catch((caught: unknown) => {
        setError(failure(caught))
        setOn(false)
      })

    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [on])

  if (!supported) return null

  return (
    <div className="flex flex-col items-center gap-3">
      {on && (
        <>
          <div className="relative aspect-square w-full max-w-sm overflow-hidden rounded-3xl bg-ink-raised">
            <video
              ref={video}
              muted
              playsInline
              aria-label="Camera view"
              className="size-full object-cover"
            />
            {VIEWFINDER_CORNERS.map((corner) => (
              <span
                key={corner}
                aria-hidden
                className={`absolute size-11 border-flame ${corner}`}
              />
            ))}
          </div>
          <p className="text-center text-sm text-muted-foreground">
            Hold the ticket’s QR code inside the frame.
          </p>
        </>
      )}
      <Button
        type="button"
        variant="outline"
        className="rounded-full"
        onClick={() => (on ? setOn(false) : start())}
      >
        {on ? 'Stop camera' : 'Scan with camera'}
      </Button>
      {error && (
        <p role="alert" className="text-center text-sm">
          {error}
        </p>
      )}
    </div>
  )
}
