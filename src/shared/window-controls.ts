export interface WindowControlsAPI {
  startDragging?(): Promise<void>
  minimize(): Promise<void>
  toggleMaximize(): Promise<void>
  close(): Promise<void>
  isMaximized(): Promise<boolean>
  onMaximizedChange(callback: (maximized: boolean) => void): () => void
}

declare global { interface Window { shumoraWindow?: WindowControlsAPI } }
