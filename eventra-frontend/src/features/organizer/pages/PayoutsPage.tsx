import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { FormField } from '@/components/FormField'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { apiFetch, errorMessage, firstFieldErrors } from '@/lib/api-client'
import { formatDateTime, formatMoney } from '@/lib/format'
import {
  PAYOUT_STATUS,
  describePaidTo,
  useAwaitingPayouts,
  usePayOut,
  useRefundPart,
  usePayouts,
  type AwaitingPayout,
  type Payout,
} from '../api'
import { usePageTitle } from '@/lib/use-page-title'
import { CancelEventButton } from './OrganizerEventsPage'
import { toast } from 'sonner'
import { LoadingBlock } from '@/components/LoadingBlock'
import { Pagination } from '@/components/Pagination'
import { ViewTabs } from '@/components/ViewTabs'
import { Facts, KeyFigure, QueueItem, Workbench } from '@/components/Workbench'
import { useSelection } from '@/lib/use-selection'
import { pageParam } from '@/lib/ids'
import { listParams, type Page } from '@/lib/pagination'
import { cn } from '@/lib/utils'

function RetryButton({ payout }: { payout: Payout }) {
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const settle = useMutation({
    mutationFn: () =>
      apiFetch<Payout>(`/admin/payouts/${payout.id}/settle/`, {
        method: 'POST',
      }),
    onSuccess: () => {
      setOpen(false)
      toast.success('Payout is being retried', {
        description: 'Its status updates once it completes.',
      })
      void client.invalidateQueries({ queryKey: ['admin', 'payouts'] })
    },
  })

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) settle.reset()
      }}
      trigger={<Button variant="primary">Retry payout</Button>}
      title="Retry this payout?"
      description={`Tries again to pay ${formatMoney(payout.net_amount, payout.currency)} for "${payout.event_title}" to ${describePaidTo(payout.paid_to)}.`}
      confirmLabel="Retry payout"
      pending={settle.isPending}
      onConfirm={() => settle.mutate()}
    >
      {settle.isError && (
        <Notice tone="error">
          {errorMessage(settle.error, 'The payout could not be retried.')}
        </Notice>
      )}
    </ConfirmDialog>
  )
}

function PayOutButton({ row }: { row: AwaitingPayout }) {
  const [open, setOpen] = useState(false)
  const payOut = usePayOut()

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) payOut.reset()
      }}
      trigger={
        <Button variant="primary">
          Pay out {formatMoney(row.net_amount, row.currency)}
        </Button>
      }
      title="Pay out this event?"
      description={`Pays ${formatMoney(row.net_amount, row.currency)} for "${row.event_title}" to ${describePaidTo(row.paid_to)}. After this the event can no longer be voided.`}
      confirmLabel="Pay out"
      pending={payOut.isPending}
      onConfirm={() =>
        payOut.mutate(row.event_id, {
          onSuccess: () => {
            setOpen(false)
            toast.success('Payout is on its way', {
              description: 'Its status updates once it settles.',
            })
          },
        })
      }
    >
      {payOut.isError && (
        <Notice tone="error">
          {errorMessage(payOut.error, 'The payout could not be made.')}
        </Notice>
      )}
    </ConfirmDialog>
  )
}

// An event cut short: every buyer gets the same share back, once, before payout
function RefundPartButton({ row }: { row: AwaitingPayout }) {
  const [open, setOpen] = useState(false)
  const [percent, setPercent] = useState('')
  const [touched, setTouched] = useState(false)
  const refund = useRefundPart()
  const value = Number(percent)
  const valid = Number.isInteger(value) && value >= 1 && value <= 99
  const serverError = firstFieldErrors(refund.error).percent

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setPercent('')
        setTouched(false)
        if (!next) refund.reset()
      }}
      trigger={<Button variant="outline">Refund part of every ticket…</Button>}
      title="Refund part of every ticket?"
      description={`Each buyer of "${row.event_title}" gets this share of what they paid back on their card. The payout shrinks to match. This can be done once.`}
      confirmLabel="Refund buyers"
      destructive
      pending={refund.isPending}
      onConfirm={() => {
        setTouched(true)
        if (!valid) return
        refund.mutate(
          { eventId: row.event_id, percent: value },
          {
            onSuccess: (result) => {
              setOpen(false)
              const buyers =
                result.refunds === 1
                  ? '1 buyer is'
                  : `${result.refunds} buyers are`
              toast.success(
                `Refunding ${formatMoney(result.amount, row.currency)}`,
                {
                  description: `${buyers} being refunded and emailed.`,
                },
              )
            },
          },
        )
      }}
    >
      <FormField
        id={`refund-part-${row.event_id}`}
        label="Percent to refund"
        error={
          touched && !valid ? 'Enter a whole number from 1 to 99.' : serverError
        }
      >
        {(control) => (
          <Input
            {...control}
            type="number"
            inputMode="numeric"
            min={1}
            max={99}
            step={1}
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
          />
        )}
      </FormField>
      {refund.isError && !serverError && (
        <Notice tone="error" className="mt-3">
          {errorMessage(refund.error, 'The refund could not be started.')}
        </Notice>
      )}
    </ConfirmDialog>
  )
}

type Tab = 'ready' | 'upcoming' | 'paid'
type Item =
  | { key: string; tab: 'ready' | 'upcoming'; row: AwaitingPayout }
  | { key: string; tab: 'paid'; payout: Payout }

const TAB_LABEL: Record<Tab, string> = {
  ready: 'Ready',
  upcoming: 'Upcoming',
  paid: 'Paid out',
}

// One tab's rows: payouts made, or events awaiting a payout. Each API object
// keeps one wrapper, so a row is the same object from render to render (the
// selection compares items by identity).
const wrapped = new WeakMap<Payout | AwaitingPayout, Item>()

function toItems(
  tab: Tab,
  data: Page<Payout> | Page<AwaitingPayout> | undefined,
): Item[] {
  if (!data) return []
  if (tab === 'paid')
    return (data as Page<Payout>).results.map((payout) =>
      keep(payout, () => ({ key: `payout-${payout.id}`, tab, payout })),
    )
  return (data as Page<AwaitingPayout>).results.map((row) =>
    keep(row, () => ({ key: `event-${row.event_id}`, tab, row })),
  )
}

function keep(source: Payout | AwaitingPayout, make: () => Item): Item {
  let item = wrapped.get(source)
  if (!item) {
    item = make()
    wrapped.set(source, item)
  }
  return item
}

// A payout's money, ready or sent: the share, how it was worked out, and where it goes
function PayoutAmounts({
  scope,
  money,
  when,
}: {
  scope: 'organizer' | 'admin'
  money: Pick<
    Payout,
    'net_amount' | 'gross_revenue' | 'platform_fee' | 'currency' | 'paid_to'
  >
  when: [string, string]
}) {
  return (
    <>
      <KeyFigure
        label={scope === 'admin' ? 'Payout' : 'Your share'}
        value={formatMoney(money.net_amount, money.currency)}
      />
      <MoneyLines
        lines={[
          ['Gross sales', formatMoney(money.gross_revenue, money.currency)],
          [
            'Eventra’s 10%',
            `−${formatMoney(money.platform_fee, money.currency)}`,
          ],
        ]}
      />
      <Facts items={[['Paid to', describePaidTo(money.paid_to)], when]} />
    </>
  )
}

function MoneyLines({ lines }: { lines: [string, string][] }) {
  return (
    <dl className="flex flex-col">
      {lines.map(([term, value], index) => (
        <div
          key={term}
          className={cn(
            'flex justify-between gap-4 py-2',
            index > 0 && 'border-t border-border',
          )}
        >
          <dt>{term}</dt>
          <dd className="tabular">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function AwaitingPanel({
  row,
  scope,
}: {
  row: AwaitingPayout
  scope: 'organizer' | 'admin'
}) {
  const ready = row.eligible && Boolean(row.paid_to)
  return (
    <>
      <StatusBadge
        tone={!row.paid_to ? 'danger' : ready ? 'warning' : 'neutral'}
        className="self-start"
      >
        {!row.paid_to
          ? 'Needs payout details'
          : ready
            ? 'Ready to pay out'
            : 'Waiting for the 24 hours'}
      </StatusBadge>
      <h2 className="font-display text-[28px] leading-tight">
        {row.event_title}
      </h2>
      <p className="tabular text-muted-foreground">
        Completed {formatDateTime(row.completed_at)}
        {row.venue_name && ` · ${row.venue_name}`}
      </p>
      <PayoutAmounts
        scope={scope}
        money={row}
        when={['Available from', formatDateTime(row.payout_available_at)]}
      />
      {scope === 'admin' ? (
        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
          {/* Pay the organizer or refund the buyers: one decision, one place */}
          {ready && <PayOutButton row={row} />}
          <RefundPartButton row={row} />
          <CancelEventButton
            event={{
              id: row.event_id,
              title: row.event_title,
              status: 'completed',
            }}
          />
        </div>
      ) : (
        <p className="border-t border-border pt-4 text-sm text-muted-foreground">
          {!row.paid_to
            ? 'Add your payout details so an Eventra admin can send it.'
            : 'An Eventra admin sends it once the 24 hours after the event are up. You’ll get an email when it’s on its way.'}
        </p>
      )}
    </>
  )
}

function PayoutPanel({
  payout,
  scope,
}: {
  payout: Payout
  scope: 'organizer' | 'admin'
}) {
  const status = PAYOUT_STATUS[payout.status]
  return (
    <>
      <StatusBadge tone={status.tone} className="self-start">
        {status.label}
      </StatusBadge>
      <h2 className="font-display text-[28px] leading-tight">
        {payout.event_title}
      </h2>
      <PayoutAmounts
        scope={scope}
        money={payout}
        when={
          payout.settled_at
            ? ['Settled', formatDateTime(payout.settled_at)]
            : ['Created', formatDateTime(payout.created_at)]
        }
      />
      {/* Payouts start settling when created; only a stuck or failed one needs a hand */}
      {scope === 'admin' &&
        (payout.status === 'pending' || payout.status === 'failed') && (
          <div className="border-t border-border pt-4">
            <RetryButton payout={payout} />
          </div>
        )}
    </>
  )
}

function itemLine(item: Item, scope: 'organizer' | 'admin'): ReactNode[] {
  if (item.tab === 'paid') {
    const { payout } = item
    return [
      `${formatMoney(payout.net_amount, payout.currency)} · ${describePaidTo(payout.paid_to)}`,
      payout.settled_at
        ? `Settled ${formatDateTime(payout.settled_at)}`
        : `Created ${formatDateTime(payout.created_at)}`,
    ]
  }
  const { row } = item
  return [
    `${formatMoney(row.net_amount, row.currency)}${scope === 'admin' ? ` · ${row.organizer_name}` : ''}`,
    `Completed ${formatDateTime(row.completed_at)}`,
  ]
}

// One page for both roles: organizers see their own payouts, admins see
// everyone's, pay out events that are ready and retry failed payouts
export function PayoutsPage({ scope }: { scope: 'organizer' | 'admin' }) {
  usePageTitle('Payouts')
  const [params, setParams] = useSearchParams()
  // Each tab is its own list from the server, so its count is the real total.
  // The page in the URL belongs to the tab asked for; the others load their
  // first page only, for their counts.
  const asked = params.get('tab')
  const askedTab =
    asked === 'ready' || asked === 'upcoming' || asked === 'paid' ? asked : null
  const page = pageParam(params.get('page'))
  const pageOf = (name: Tab) => (name === askedTab ? page : 1)
  const lists = {
    ready: useAwaitingPayouts(scope, true, pageOf('ready')),
    upcoming: useAwaitingPayouts(scope, false, pageOf('upcoming')),
    paid: usePayouts(scope, pageOf('paid')),
  }
  const count = (tab: Tab) => lists[tab].data?.count ?? 0
  const tab: Tab =
    askedTab ??
    (['ready', 'upcoming', 'paid'] as Tab[]).find((t) => count(t) > 0) ??
    'ready'
  const current = lists[tab]
  const shown = toItems(tab, current.data)
  const { selected, chosen, open, select, close } = useSelection(
    shown,
    (i) => i.key,
  )
  // The card on show stays through a new page or tab
  function show(nextTab: Tab, nextPage: number) {
    setParams(listParams({ tab: nextTab, page: nextPage, selected }))
  }
  const all = Object.values(lists)
  const loading = all.some((list) => list.isPending)
  const failed = all.find((list) => list.error)?.error
  const total = count('ready') + count('upcoming') + count('paid')

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        size="md"
        title="Payouts"
        description={
          scope === 'organizer'
            ? 'Your share is 90% of what stays after refunds, sent by an admin from 24 hours after each event ends.'
            : 'Events become ready to pay out 24 hours after they end. Until they are paid out, they can be voided instead.'
        }
      />

      {failed ? (
        <Notice tone="error">{failed.message}</Notice>
      ) : loading ? (
        <LoadingBlock label="Loading payouts" className="h-64" />
      ) : total === 0 ? (
        <EmptyState
          title="No payouts yet"
          body="A payout appears here once an event with ticket sales has finished."
        />
      ) : (
        <Workbench
          panelKey={selected}
          label="Payout"
          open={open}
          onBack={close}
          backLabel="Payouts"
          listClassName="lg:w-[420px] lg:shrink-0"
          panelClassName="lg:flex-1 lg:max-w-[520px]"
          panel={
            chosen &&
            (chosen.tab === 'paid' ? (
              <PayoutPanel payout={chosen.payout} scope={scope} />
            ) : (
              <AwaitingPanel row={chosen.row} scope={scope} />
            ))
          }
          list={
            <>
              <ViewTabs
                label="Payouts"
                tabs={(['ready', 'upcoming', 'paid'] as Tab[]).map((name) => ({
                  value: name,
                  label: TAB_LABEL[name],
                  count: count(name),
                }))}
                current={tab}
                onChange={(name) => show(name, 1)}
              />
              {shown.length === 0 ? (
                <p className="text-muted-foreground">Nothing here right now.</p>
              ) : (
                <ol className="flex flex-col gap-1.5">
                  {shown.map((item) => (
                    <QueueItem
                      key={item.key}
                      selected={item.key === selected}
                      onSelect={() => select(item.key)}
                      title={
                        item.tab === 'paid'
                          ? item.payout.event_title
                          : item.row.event_title
                      }
                      badge={
                        item.tab === 'paid' &&
                        item.payout.status !== 'settled' ? (
                          <StatusBadge
                            tone={PAYOUT_STATUS[item.payout.status].tone}
                          >
                            {PAYOUT_STATUS[item.payout.status].label}
                          </StatusBadge>
                        ) : undefined
                      }
                      lines={itemLine(item, scope)}
                    />
                  ))}
                </ol>
              )}
              {current.data && (
                <Pagination
                  page={pageOf(tab)}
                  count={current.data.count}
                  hasPrevious={Boolean(current.data.previous)}
                  hasNext={Boolean(current.data.next)}
                  onPage={(next) => show(tab, next)}
                />
              )}
            </>
          }
        />
      )}
    </div>
  )
}
