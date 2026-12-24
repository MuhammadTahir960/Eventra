import type { FormEvent } from 'react'

// What was typed in a search form's "q" box, for its onSubmit
export function submittedQuery(event: FormEvent<HTMLFormElement>): string {
  event.preventDefault()
  const query = new FormData(event.currentTarget).get('q')
  return typeof query === 'string' ? query.trim() : ''
}
