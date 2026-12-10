import { createContext, useContext } from 'react'

export const BudgetProAssistantContext = createContext(null)

export function useBudgetProAssistant() {
  return useContext(BudgetProAssistantContext)
}
