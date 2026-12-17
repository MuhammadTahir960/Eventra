import { act, waitFor } from '@testing-library/react'
import type { EventSeat } from '@/features/seating/types'

// Stands in for the browser's WebSocket (vi.stubGlobal('WebSocket', FakeSocket)):
// a test opens it and feeds it seat updates by hand
export class FakeSocket {
  static last: FakeSocket | undefined
  onopen = () => {}
  onmessage = (_event: { data: string }) => {}
  onclose = () => {}
  constructor() {
    FakeSocket.last = this
  }
  close() {}
  send(...seats: EventSeat[]) {
    act(() =>
      this.onmessage({ data: JSON.stringify({ type: 'seat_update', seats }) }),
    )
  }
}

// Waits for the code under test to open its socket, then lets it connect
export async function openSocket() {
  await waitFor(() => {
    if (!FakeSocket.last) throw new Error('No socket yet')
  })
  act(() => FakeSocket.last!.onopen())
}
