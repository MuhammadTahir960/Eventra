import { HELP_EMAIL } from '@/lib/constants'
import { cn } from '@/lib/utils'

// A way to reach us on pages without the site footer
export function HelpLine({
  question = 'Need help?',
  className,
}: {
  question?: string
  className?: string
}) {
  return (
    <p className={cn('text-sm text-muted-foreground', className)}>
      {question}{' '}
      <a
        href={`mailto:${HELP_EMAIL}`}
        className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
      >
        {HELP_EMAIL}
      </a>
    </p>
  )
}
