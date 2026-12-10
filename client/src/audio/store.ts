import { create } from 'zustand'
import type { Book } from '../types'

interface AudioStoreState {
  activeBook: Book | null
  minimized: boolean
  openBook: (book: Book) => void
  minimize: () => void
  expand: () => void
  close: () => void
}

export const useAudioStore = create<AudioStoreState>((set) => ({
  activeBook: null,
  minimized: false,
  openBook: (book) => set({ activeBook: book, minimized: false }),
  minimize: () => set({ minimized: true }),
  expand: () => set({ minimized: false }),
  close: () => set({ activeBook: null, minimized: false }),
}))
