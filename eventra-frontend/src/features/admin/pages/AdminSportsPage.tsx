import { useState, type FormEvent } from 'react'
import { QueueItem, Workbench } from '@/components/Workbench'
import { failedToLoad } from '@/lib/failed-to-load'
import { LoadError } from '@/components/LoadError'
import { LoadingBlock } from '@/components/LoadingBlock'
import { type ClubKind, useAddClub, useAddSport, useReplaceLogo } from '../api'
import { useSelection } from '@/lib/use-selection'
import { TextField } from '@/components/TextField'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useLeagues, useSports, useTeams } from '@/features/catalog/hooks'
import type { League, Sport, Team } from '@/features/catalog/types'
import { photoError } from '@/lib/photo'
import { errorMessage } from '@/lib/api-client'
import { PhotoInput } from '@/components/PhotoField'
import { plural } from '@/lib/format'
import { TeamBadge } from '@/features/events/components/TeamBadge'
import { usePageTitle } from '@/lib/use-page-title'

function AddSport() {
  const [name, setName] = useState('')
  const add = useAddSport()

  return (
    <>
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim())
            add.mutate(name.trim(), { onSuccess: () => setName('') })
        }}
      >
        <div className="flex-1">
          <TextField
            id="new-sport"
            label="Add a sport"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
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
          {errorMessage(add.error, 'The sport could not be added.')}
        </Notice>
      )}
    </>
  )
}

// Leagues and teams share one shape: a name, a sport and an optional logo
function ClubList({
  kind,
  items,
  sport,
}: {
  kind: ClubKind
  items: (League | Team)[]
  sport: Sport
}) {
  const label = kind === 'leagues' ? 'League' : 'Team'
  const [name, setName] = useState('')
  const [logo, setLogo] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)

  const add = useAddClub(kind)
  const replaceLogo = useReplaceLogo(kind)

  function pickLogo(file: File | undefined, onOk: (file: File) => void) {
    setError(null)
    if (!file) return
    const tooBig = photoError(file)
    if (tooBig) return setError(tooBig)
    onOk(file)
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setError(null)
    if (!name.trim())
      return setError(`Enter a name for the ${label.toLowerCase()}.`)
    add.mutate(
      { name: name.trim(), sport: sport.id, ...(logo ? { logo } : {}) },
      {
        onSuccess: () => {
          setName('')
          setLogo(null)
          // Empties the file picker, which React can't
          form.reset()
        },
        onError: (caught) =>
          setError(
            errorMessage(
              caught,
              `The ${label.toLowerCase()} could not be added.`,
            ),
          ),
      },
    )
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
            <TeamBadge team={item} className="size-9" />
            <span className="min-w-0 flex-1 font-medium break-words">
              {item.name}
            </span>
            <label className="cursor-pointer rounded-md px-2.5 py-1.5 text-caption font-semibold text-flame-text hover:bg-muted has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring">
              {item.logo ? 'Replace logo' : 'Add logo'}
              <PhotoInput
                className="sr-only"
                onChange={(e) =>
                  pickLogo(e.target.files?.[0], (file) =>
                    replaceLogo.mutate(
                      { id: item.id, logo: file },
                      {
                        onError: (caught) =>
                          setError(
                            errorMessage(
                              caught,
                              'The logo could not be uploaded.',
                            ),
                          ),
                      },
                    ),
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
        <PhotoInput
          aria-label={`${label} logo (optional)`}
          onChange={(e) => pickLogo(e.target.files?.[0], setLogo)}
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
  // Shown together: a missing list would read as "no teams"
  const lists = [sports, leagues, teams]
  const failed = lists.find((list) => failedToLoad(list))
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
      {failed ? (
        <LoadError query={failed} />
      ) : lists.some((list) => list.isPending) ? (
        <LoadingBlock label="Loading sports" className="h-64" />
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
