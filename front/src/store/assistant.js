import { defineStore } from 'pinia'

export const assistantState = () => ({ open: false, page: null, seekRequest: null, runId: '', focus: '', turns: [], history: [], notice: '', commandReplies: [], historyMessages: [], historyCursor: '', historySession: '' })

export const useAssistantStore = defineStore('assistant', {
  state: assistantState,
  actions: {
    show() { this.open = true },
    reset() { this.$reset() },
  },
})
