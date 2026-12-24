import { Link } from 'react-router-dom'
import { categoryLink } from '@/features/catalog/category-link'
import { useCategories } from '@/features/catalog/hooks'
import { scrollProgress } from '@/lib/scroll-progress'
import art from '@/assets/home/art.webp'
import concert from '@/assets/home/concert.webp'
import food from '@/assets/home/food.webp'
import sport from '@/assets/home/sport.webp'
import theatre from '@/assets/home/theatre.webp'

// `icon` finds the category: admins can rename one, but not its icon's meaning
const PANELS = [
  { icon: 'theatre', name: 'Theatre & Drama', photo: theatre },
  { icon: 'football', name: 'Sports', photo: sport },
  { icon: 'music', name: 'Concerts & Live Music', photo: concert },
  { icon: 'food', name: 'Food & Drink', photo: food },
  { icon: 'palette', name: 'Art & Exhibitions', photo: art },
]

const grow = scrollProgress({ scrolled: 380 })

// Five kinds of event side by side: a photo widens under the pointer or on
// focus, and the frame grows to the window's full width as the page scrolls
export function CategoryMosaic() {
  const categories = useCategories()
  return (
    <nav
      ref={grow}
      aria-label="Popular categories"
      className="flex h-60 w-[calc(100%+var(--p,0)*(100vw-100%))] gap-1.5 self-center overflow-hidden rounded-[calc(36px*(1-var(--p,0)))] md:h-[400px]"
    >
      {PANELS.map((panel, index) => {
        const category = categories.data?.list.find(
          (item) => item.icon === panel.icon,
        )
        return (
          <Link
            key={panel.icon}
            to={category ? categoryLink(category) : '/events'}
            className="relative min-w-0 flex-1 overflow-hidden transition-[flex-grow] duration-500 ease-out hover:grow-[2.2] focus-visible:grow-[2.2] focus-visible:-outline-offset-8 focus-visible:outline-sand motion-reduce:transition-none max-md:nth-[n+4]:hidden"
          >
            <img
              src={panel.photo}
              alt=""
              // Phones hide the last two, and a hidden lazy photo isn't downloaded
              loading={index > 2 ? 'lazy' : undefined}
              className="absolute top-0 left-1/2 h-full w-[max(100%,360px)] max-w-none -translate-x-1/2 object-cover md:w-[max(100%,620px)]"
            />
            <span className="absolute top-1.5 left-1.5 max-w-[calc(100%-12px)] rounded-xl border border-white/55 bg-sand/80 px-2.5 py-1.5 text-xs leading-tight font-semibold text-ink backdrop-blur-md md:top-3 md:left-3 md:max-w-[calc(100%-24px)] md:rounded-2xl md:px-3.5 md:py-2 md:text-sm">
              {category?.name ?? panel.name}
            </span>
          </Link>
        )
      })}
    </nav>
  )
}
