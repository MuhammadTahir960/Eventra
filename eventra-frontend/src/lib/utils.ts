import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Our own sizes in index.css, which it would otherwise take for colours
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['caption', 'body', 'title'],
      radius: ['card-sm', 'card', 'card-lg'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
