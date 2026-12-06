import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { QueueItem, Workbench } from '@/components/Workbench'
import { useSelection } from '@/lib/use-selection'
import { FormField } from '@/components/FormField'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useLeagues, useSports, useTeams } from '@/features/catalog/hooks'
import type { League, Sport, Team } from '@/features/catalog/types'
import { MAX_PHOTO_MB, PHOTO_TYPES } from '../constants'
import { apiFetch, errorMessage, firstFieldErrors } from '@/lib/api-client'
import { ImageWithFallback } from '@/components/ImageWithFallback'
import { plural } from '@/lib/format'
import { initial } from '@/lib/initial'
import { usePageTitle } from '@/lib/use-page-title'

// The first field's message, else the general one
const messageOf = (caught: unknown, fallback: string) =>
  Object.values(firstFieldErrors(caught))[0] ?? errorMessage(caught, fallback)

function AddSport() {
  const client = useQueryClient()
  const [name, setName] = useState('')
  const add = useMutation({
    mutationFn: () =>
      apiFetch<Sport>('/sports/', {
        method: 'POST',
        body: { name: name.trim() },
      }),
    onSuccess: () => {
      setName('')
      void client.invalidateQueries({ queryKey: ['catalog', 'sports'] })
    },
  })

  return (
    <>
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim()) add.mutate()
        }}
      >
        <div className="flex-1">
          <FormField id="new-sport" label="Add a sport">
            {(control) => (
              <Input
                {...control}
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </FormField>
        </div>
        <Button
          type="submit"
          variant="outline"
          disabled={add.isPending || !name.trim()}
        >
          Add
        </Button>
      </form>
      {add.isError && (
        <Notice tone="error">
          {messageOf(add.error, 'The sport could not be added.')}
        </Notice>
      )}
    </>
  )
}

function ClubLetter({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-sm font-medium"
    >
      {initial(name)}
    </span>
  )
}

// Leagues and teams share one shape: a name, a sport and an optional logo
function ClubList({
  kind,
  items,
  sport,
}: {
  kind: 'leagues' | 'teams'
  items: (League | Team)[]
  sport: Sport
}) {
  const client = useQueryClient()
  const label = kind === 'leagues' ? 'League' : 'Team'
  const [name, setName] = useState('')
  const [logo, setLogo] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = () =>
    void client.invalidateQueries({ queryKey: ['catalog', kind] })

  const add = useMutation({
    mutationFn: () => {
      const body = new FormData()
      body.append('name', name.trim())
      body.append('sport', sport.id)
      if (logo) body.append('logo', logo)
      return apiFetch(`/${kind}/`, { method: 'POST', body })
    },
    onSuccess: () => {
      setName('')
      setLogo(null)
      refresh()
    },
    onError: (caught) =>
      setError(
        messageOf(caught, `The ${label.toLowerCase()} could not be added.`),
      ),
  })

  const replaceLogo = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => {
      const body = new FormData()
      body.append('logo', file)
      return apiFetch(`/${kind}/${id}/`, { method: 'PATCH', body })
    },
    onSuccess: refresh,
    onError: (caught) =>
      setError(messageOf(caught, 'The logo could not be uploaded.')),
  })

  function pickLogo(file: File | undefined, onOk: (file: File) => void) {
    setError(null)
    if (!file) return
    if (file.size > MAX_PHOTO_MB * 1024 * 1024)
      return setError(`Use an image under ${MAX_PHOTO_MB} MB.`)
    onOk(file)
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (!name.trim())
      return setError(`Enter a name for the ${label.toLowerCase()}.`)
    add.mutate()
  }

  return (
    <section
      aria-labelledby={`${kind}-heading`}
      className="flex min-w-0 flex-col gap-3"
    >
      <h3 id={`${kind}-heading`} className="font-display text-xl">
        {kind === 'leagues' ? 'Leagues' : 'Teams'}
      </h3>
      {error && <Notice tone="error">{error}</Notice>}
      {items.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No {kind} for {sport.name} yet.
        </p>
      )}
      <ul className="flex flex-col">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex items-center gap-3 border-b border-border py-2.5 last:border-b-0"
          >
            {item.logo ? (
              <ImageWithFallback
                src={item.logo}
                alt=""
                fallback={<ClubLetter name={item.name} />}
                className="size-9 shrink-0 object-contain"
              />
            ) : (
              <ClubLetter name={item.name} />
            )}
            <span className="min-w-0 flex-1 font-medium break-words">
              {item.name}
            </span>
            <label className="cursor-pointer rounded-md px-2.5 py-1.5 text-[13px] font-semibold text-flame-text hover:bg-muted has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring">
              {item.logo ? 'Replace logo' : 'Add logo'}
              <input
                type="file"
                accept={PHOTO_TYPES}
                className="sr-only"
                onChange={(e) =>
                  pickLogo(e.target.files?.[0], (file) =>
                    replaceLogo.mutate({ id: item.id, file }),
                  )
                }
              />
            </label>
          </li>
        ))}
      </ul>
      <form
        onSubmit={handleSubmit}
        noValidate
        className="flex flex-col gap-3 border-t border-border pt-4"
      >
        <span className="text-sm font-medium">Add a {label.toLowerCase()}</span>
        <label htmlFor={`${kind}-name`} className="sr-only">
          {label} name
        </label>
        <Input
          id={`${kind}-name`}
          placeholder="Name"
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          type="file"
          accept={PHOTO_TYPES}
          aria-label={`${label} logo (optional)`}
          onChange={(e) => pickLogo(e.target.files?.[0], setLogo)}
          className="text-sm file:mr-3 file:h-9 file:rounded-md file:border file:border-hairline-strong file:bg-card file:px-3 file:text-sm file:font-medium hover:file:bg-muted"
        />
        <Button
          type="submit"
          variant="outline"
          className="w-fit"
          disabled={add.isPending}
        >
          {add.isPending ? 'Adding…' : `Add ${label.toLowerCase()}`}
        </Button>
      </form>
    </section>
  )
}

export function AdminSportsPage() {
  usePageTitle('Sports, leagues and teams')
  const sports = useSports()
  const leagues = useLeagues()
  const teams = useTeams()
  const sportList = sports.data ?? []
  const allLeagues = [...(leagues.data?.values() ?? [])]
  const allTeams = [...(teams.data?.values() ?? [])]
  const { selected, chosen, open, select, close } = useSelection(
    sportList,
    (s) => s.id,
  )
  const of = <T extends League | Team>(items: T[], id: string) =>
    items.filter((item) => item.sport === id)
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="Sports"
        description="Sports, leagues and teams used for match listings. Team logos appear on match cards."
      />
      {sports.isError ? (
        <Notice tone="error">{sports.error.message}</Notice>
      ) : (
        <Workbench
          panelKey={selected}
          label="Sport"
          open={open}
          onBack={close}
          backLabel="Sports"
          listClassName="lg:w-80 lg:shrink-0"
          panelClassName="lg:flex-1"
          panel={
            chosen && (
              <>
                <h2 className="font-display text-3xl">{chosen.name}</h2>
                <div className="grid gap-8 xl:grid-cols-2">
                  <ClubList
                    key={`leagues-${chosen.id}`}
                    kind="leagues"
                    items={of(allLeagues, chosen.id)}
                    sport={chosen}
                  />
                  <ClubList
                    key={`teams-${chosen.id}`}
                    kind="teams"
                    items={of(allTeams, chosen.id)}
                    sport={chosen}
                  />
                </div>
                <p className="text-sm text-muted-foreground">
                  Teams belong to the sport, so any two can meet in any of its
                  leagues.
                </p>
              </>
            )
          }
          list={
            <>
              <ol className="flex flex-col gap-1.5">
                {sportList.map((sport) => (
                  <QueueItem
                    key={sport.id}
                    selected={sport.id === selected}
                    onSelect={() => select(sport.id)}
                    title={sport.name}
                    lines={[
                      `${plural(of(allLeagues, sport.id).length, 'league')} · ${plural(of(allTeams, sport.id).length, 'team')}`,
                    ]}
                  />
                ))}
              </ol>
              <AddSport />
            </>
          }
        />
      )}
    </div>
  )
}
