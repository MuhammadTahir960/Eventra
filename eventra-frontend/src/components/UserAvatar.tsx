import type { SessionUser } from '@/features/auth/auth-store'
import { avatarUrl } from '@/lib/avatar'
import { initials } from '@/lib/initial'

export function UserAvatar({
  user,
  size = 32,
}: {
  user: Pick<SessionUser, 'first_name' | 'last_name' | 'avatar'>
  size?: number
}) {
  const src = avatarUrl(user.avatar)
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-full"
      />
    )
  }
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full bg-muted font-medium text-foreground"
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {initials(user)}
    </span>
  )
}
