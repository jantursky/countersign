import { ref, watchEffect } from 'vue'

type Theme = 'light' | 'dark'

export function useTheme() {
  // index.html sets the initial value before the first paint.
  const theme = ref<Theme>(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')

  watchEffect(() => {
    document.documentElement.dataset.theme = theme.value
  })

  function toggle() {
    theme.value = theme.value === 'dark' ? 'light' : 'dark'
    localStorage.setItem('theme', theme.value)
  }

  return { theme, toggle }
}
