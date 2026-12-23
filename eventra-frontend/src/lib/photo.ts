// Matches the backend's shared image validators (apps/common/validators.py)
export const PHOTO_TYPES = 'image/jpeg,image/png,image/webp'
export const MAX_PHOTO_MB = 5

export function photoError(file: File | null | undefined): string | undefined {
  return file && file.size > MAX_PHOTO_MB * 1024 * 1024
    ? `Use an image under ${MAX_PHOTO_MB} MB.`
    : undefined
}
