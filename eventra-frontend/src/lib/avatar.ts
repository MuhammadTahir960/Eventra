// The backend sends a static asset key ("avatar-male" etc.) derived from
// gender, or null. Only known keys map to a file; anything else gets initials.
const AVATAR_FILES: Record<string, string> = {
  'avatar-male': '/avatars/avatar-male.svg',
  'avatar-female': '/avatars/avatar-female.svg',
  'avatar-other': '/avatars/avatar-other.svg',
}

export function avatarUrl(avatar: string | null): string | undefined {
  return avatar ? AVATAR_FILES[avatar] : undefined
}
