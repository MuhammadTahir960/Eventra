import { EVENTRA_FEE_PERCENT, HELP_EMAIL } from '@/lib/constants'

// Facts and wording follow the brand book
const GROUPS = [
  {
    title: 'Refunds',
    questions: [
      {
        ask: 'Can I get a refund?',
        answer:
          'If an event is cancelled, you’re refunded in full automatically. If it’s postponed, you can ask for a full refund until 24 hours before the new start. Otherwise, paid tickets can’t be refunded. Free tickets can be returned until the event starts.',
      },
      {
        ask: 'How long does a refund take?',
        answer:
          'We send it to your card straight away. Your bank usually shows it within 5 to 10 business days.',
      },
    ],
  },
  {
    title: 'Your tickets',
    questions: [
      {
        ask: 'How do I get my tickets?',
        answer: 'They’re in your Eventra account and your email, one PDF each.',
      },
      {
        ask: 'Can I transfer or resell a ticket?',
        answer: 'No. Each ticket carries the buyer’s name.',
      },
    ],
  },
  {
    title: 'Trust and fees',
    questions: [
      {
        ask: 'Are events reviewed before they go on sale?',
        answer:
          'Yes. An Eventra admin reviews every organizer’s listing before it goes on sale. This reduces the risk of fraud but can’t rule it out.',
      },
      {
        ask: 'What does it cost to sell tickets, and when am I paid?',
        answer: `${EVENTRA_FEE_PERCENT}% of ticket revenue, card fees included. Payouts open a little over a day after your event ends, and an Eventra admin sends yours.`,
      },
    ],
  },
]

export function Questions() {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-12 gap-y-2">
        {/* The margin keeps it clear of the header if the page above shifts while loading */}
        <h2
          id="questions"
          className="scroll-mt-12 font-display text-[clamp(2.25rem,4vw,3rem)] leading-none"
        >
          Good to <span className="font-turn">know</span>
        </h2>
        <a href={`mailto:${HELP_EMAIL}`} className="link-block text-base">
          {HELP_EMAIL}
        </a>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        {GROUPS.map((group) => (
          <div key={group.title} className="panel rounded-card-lg p-6 md:p-8">
            <h3 className="font-display text-[28px] leading-none">
              {group.title}
            </h3>
            <dl className="mt-6 divide-y divide-border border-t border-border">
              {group.questions.map(({ ask, answer }) => (
                <div key={ask} className="py-4.5 last:pb-0">
                  <dt className="text-lg leading-snug font-semibold">{ask}</dt>
                  <dd className="mt-1.5 text-muted-foreground">{answer}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </>
  )
}
