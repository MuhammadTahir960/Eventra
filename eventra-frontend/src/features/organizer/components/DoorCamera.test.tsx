import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import jsQR from 'jsqr'
import { DoorCamera } from './DoorCamera'

vi.mock('jsqr', () => ({ default: vi.fn() }))
const CODE = { data: 'K7QM-4XPD-9TRB' } as ReturnType<typeof jsQR>

const stop = vi.fn()

beforeEach(() => {
  vi.mocked(jsQR).mockReturnValue(CODE)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop }] })),
      enumerateDevices: vi.fn(async () => [{ kind: 'videoinput' }]),
    },
  })
  // A frame is ready, and a canvas that can hand back pixels (jsdom has neither)
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(320)
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(
    240,
  )
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  } as unknown as CanvasRenderingContext2D)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.mocked(jsQR).mockClear()
})

describe('DoorCamera', () => {
  it('sends a code held up to the lens once, and frees the camera when stopped', async () => {
    const onCode = vi.fn(() => true)
    render(<DoorCamera onCode={onCode} />)

    fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }))

    await waitFor(() => expect(onCode).toHaveBeenCalledWith('K7QM-4XPD-9TRB'))
    // Many frames read the same ticket; it's sent once
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(onCode).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Stop camera' }))
    expect(stop).toHaveBeenCalled()
  })

  it('sends a ticket again only after it has left the view', async () => {
    vi.useFakeTimers()
    const onCode = vi.fn(() => true)
    render(<DoorCamera onCode={onCode} autoStart />)
    // The scanner loads in real time, so the clock moves only after its first read
    await vi.waitFor(() => expect(onCode).toHaveBeenCalledTimes(1))
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(onCode).toHaveBeenCalledTimes(1)

    vi.mocked(jsQR).mockReturnValue(null)
    await act(() => vi.advanceTimersByTimeAsync(4000))
    vi.mocked(jsQR).mockReturnValue(CODE)
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(onCode).toHaveBeenCalledTimes(2)
  })

  it('offers a code again while the page is too busy to take it', async () => {
    vi.useFakeTimers()
    const onCode = vi.fn(() => true).mockReturnValueOnce(false)
    render(<DoorCamera onCode={onCode} autoStart />)
    // The scanner loads in real time, so the clock moves only after its first read
    await vi.waitFor(() => expect(onCode).toHaveBeenCalledTimes(1))
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(onCode).toHaveBeenCalledTimes(2)
  })

  it('says how to carry on when the camera is refused', async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValue(
      new DOMException('denied', 'NotAllowedError'),
    )
    render(<DoorCamera onCode={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }))

    expect(
      await screen.findByText(/Camera access is blocked/),
    ).toBeInTheDocument()
  })

  it("uses the browser's own QR reader where it has one", async () => {
    vi.stubGlobal(
      'BarcodeDetector',
      Object.assign(
        class {
          detect = async () => [{ rawValue: 'NATIVE-CODE-1' }]
        },
        { getSupportedFormats: async () => ['qr_code'] },
      ),
    )
    const onCode = vi.fn()
    render(<DoorCamera onCode={onCode} autoStart />)

    await waitFor(() => expect(onCode).toHaveBeenCalledWith('NATIVE-CODE-1'))
    expect(jsQR).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('says there is no camera, without opening the viewfinder', async () => {
    vi.mocked(navigator.mediaDevices.enumerateDevices).mockResolvedValue([])
    render(<DoorCamera onCode={vi.fn()} autoStart />)

    expect(await screen.findByText(/No camera found/)).toBeInTheDocument()
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('Camera view')).not.toBeInTheDocument()
  })
})
