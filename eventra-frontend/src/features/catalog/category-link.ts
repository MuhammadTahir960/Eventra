import type { Category } from './types'

// The page that lists a category's events. Matches, the admins' category, have
// a page of their own
export const categoryLink = (category: Category) =>
  category.admin_only ? '/sports' : `/events?category=${category.id}`
