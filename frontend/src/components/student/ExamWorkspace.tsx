import { useLayoutEffect, useRef, type ReactElement } from 'react'
import { Mic } from 'lucide-react'
import './ExamWorkspace.css'

export function ExamWorkspace({ turn, children, writing = false }: { turn: string; writing?: boolean; children: [ReactElement, ReactElement] }) {
  const root = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const body = root.current
    if (!body) return
    body.scrollTop = 0
    for (const panel of body.children) panel.scrollTop = 0
  }, [turn])

  const [prompt, answer] = children
  return (
    <div className="exam-workspace" ref={root}>
      <div>{prompt}</div>
      <div>
        <h2 className={"flex items-center gap-1.5 text-base leading-6 font-bold " + (writing ? "md:min-h-6" : "md:min-h-10")}>
          <Mic size={18} aria-hidden="true" /> Phần trả lời
        </h2>
        {answer}
      </div>
    </div>
  )
}
