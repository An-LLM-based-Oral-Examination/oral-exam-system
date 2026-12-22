import { createElement, createContext, useContext, useState, type ReactNode } from 'react'
import type { QuestionFilters } from '@/types/rubric.types'

interface BankView {
  filters: QuestionFilters
  page: number
  keyword: string
  approvedByMe: boolean
}

function useNavigationState() {
  const [audit, setAudit] = useState<number>()
  const [appeals, setAppeals] = useState<number>()
  const [authoring, setAuthoring] = useState<number>()
  const [preparation, setPreparation] = useState<number>()
  const [revision, setRevision] = useState(0)
  const [bankView, setBankView] = useState<BankView>()
  const [reviewSearch, setReviewSearch] = useState('')
  return { audit, setAudit, appeals, setAppeals, authoring, setAuthoring, preparation, setPreparation, revision, setRevision, bankView, setBankView, reviewSearch, setReviewSearch }
}

const Navigation = createContext<ReturnType<typeof useNavigationState> | null>(null)

export function WorkspaceNavigation({ children }: { children: ReactNode }) {
  const state = useNavigationState()
  return createElement(Navigation.Provider, { value: state }, children)
}

export const useWorkspaceNavigation = () => useContext(Navigation)
