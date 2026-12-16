// For tools that read .ts without the Vue compiler, such as the type-aware linter.
declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent
  export default component
}
