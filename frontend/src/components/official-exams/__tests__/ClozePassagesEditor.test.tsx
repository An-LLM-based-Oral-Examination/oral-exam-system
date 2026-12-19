import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { it, expect } from 'vitest'
import { ClozePassagesEditor } from '../ClozePassagesEditor'
import { createEmptySubItems } from '@/lib/examPaperAuthoring'

function Author() {
  const [content, setContent] = useState('')
  const [items,setItems] = useState(createEmptySubItems(3))
  return <><ClozePassagesEditor disabled={false} passages={2} total={3} content={content} items={items}
    onChange={(v, rows) => {setContent(v);setItems(rows)}} />
    <output>{JSON.stringify(items.map(i=>i.expectedAnswer))}</output></>
}
it('keeps hints and answers aligned across two passages when words are selected out of order', () => {
  render(<Author />)
  const [a,b] = screen.getAllByRole('textbox') as HTMLTextAreaElement[]
  fireEvent.change(a, {target:{value:'Learn local customs.'}})
  fireEvent.change(b, {target:{value:'Show respect.'}})
  function blank(field:HTMLTextAreaElement, word:string, prefix:number) {
    const start = field.value.indexOf(word)
    field.focus()
    field.setSelectionRange(start,start+word.length)
    fireEvent.select(field)
    fireEvent.change(screen.getByRole('combobox'), {target:{value:String(prefix)}})
    fireEvent.click(screen.getByText('Tạo từ khuyết'))
  }
  blank(b,'respect',2)
  blank(a,'customs',3)
  blank(a,'local',0)
  expect(a.value).toBe('Learn [1:_____] [2:cus____].')
  expect(b.value).toBe('Show [3:re_____].')
  expect(screen.getByRole('status')).toHaveTextContent('["local","customs","respect"]')
  fireEvent.click(screen.getByRole('button',{name:'Bỏ chỗ khuyết 1'}))
  expect(a.value).toBe('Learn local [1:cus____].')
  expect(b.value).toBe('Show [2:re_____].')
})
