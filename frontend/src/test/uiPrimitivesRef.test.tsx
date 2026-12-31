import * as React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/Button'
import { Input, Label, SelectField, Textarea } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'

describe('UI primitives ref forwarding', () => {
  it('forwards object and callback refs to Button native <button>', () => {
    const objectRef = React.createRef<HTMLButtonElement>()
    const { unmount } = render(
      <Button ref={objectRef} variant="primary">
        Save
      </Button>,
    )

    const button = screen.getByRole('button', { name: 'Save' })
    expect(objectRef.current).toBe(button)
    expect(objectRef.current).toBeInstanceOf(HTMLButtonElement)
    unmount()

    const callbackRef = vi.fn()
    render(
      <Button ref={callbackRef} loading>
        Loading
      </Button>,
    )

    const loadingButton = screen.getByRole('button', { name: 'Loading' })
    expect(callbackRef).toHaveBeenCalledWith(loadingButton)
    expect(loadingButton).toBeDisabled()
  })

  it('forwards object and callback refs through Button asChild via Radix Slot', () => {
    const objectRef = React.createRef<HTMLButtonElement>()
    const { unmount } = render(
      <Button asChild ref={objectRef}>
        <a href="/instances">Instances</a>
      </Button>,
    )

    const link = screen.getByRole('link', { name: 'Instances' })
    expect(objectRef.current).toBe(link)
    expect(objectRef.current).toBeInstanceOf(HTMLAnchorElement)
    unmount()

    const callbackRef = vi.fn()
    render(
      <Button asChild ref={callbackRef}>
        <a href="/settings">Settings</a>
      </Button>,
    )

    const settingsLink = screen.getByRole('link', { name: 'Settings' })
    expect(callbackRef).toHaveBeenCalledWith(settingsLink)
  })

  it('forwards object and callback refs to Label', () => {
    const objectRef = React.createRef<HTMLLabelElement>()
    const { unmount } = render(
      <Label ref={objectRef} htmlFor="field-a">
        Field A
      </Label>,
    )

    const label = screen.getByText('Field A')
    expect(objectRef.current).toBe(label)
    expect(objectRef.current).toBeInstanceOf(HTMLLabelElement)
    unmount()

    const callbackRef = vi.fn()
    render(<Label ref={callbackRef}>Field B</Label>)
    expect(callbackRef).toHaveBeenCalledWith(screen.getByText('Field B'))
  })

  it('forwards object and callback refs to Input', () => {
    const objectRef = React.createRef<HTMLInputElement>()
    const { unmount } = render(<Input ref={objectRef} aria-label="text-input" />)

    const input = screen.getByLabelText('text-input')
    expect(objectRef.current).toBe(input)
    expect(objectRef.current).toBeInstanceOf(HTMLInputElement)
    unmount()

    const callbackRef = vi.fn()
    render(<Input ref={callbackRef} aria-label="text-input-cb" />)
    expect(callbackRef).toHaveBeenCalledWith(screen.getByLabelText('text-input-cb'))
  })

  it('forwards object and callback refs to Textarea', () => {
    const objectRef = React.createRef<HTMLTextAreaElement>()
    const { unmount } = render(<Textarea ref={objectRef} aria-label="notes-area" />)

    const textarea = screen.getByLabelText('notes-area')
    expect(objectRef.current).toBe(textarea)
    expect(objectRef.current).toBeInstanceOf(HTMLTextAreaElement)
    unmount()

    const callbackRef = vi.fn()
    render(<Textarea ref={callbackRef} aria-label="notes-area-cb" />)
    expect(callbackRef).toHaveBeenCalledWith(screen.getByLabelText('notes-area-cb'))
  })

  it('forwards object and callback refs to SelectField', () => {
    const objectRef = React.createRef<HTMLSelectElement>()
    const { unmount } = render(
      <SelectField ref={objectRef} aria-label="gpu-select" defaultValue="T4">
        <option value="T4">T4</option>
        <option value="L4">L4</option>
      </SelectField>,
    )

    const select = screen.getByLabelText('gpu-select')
    expect(objectRef.current).toBe(select)
    expect(objectRef.current).toBeInstanceOf(HTMLSelectElement)
    unmount()

    const callbackRef = vi.fn()
    render(
      <SelectField ref={callbackRef} aria-label="gpu-select-cb" defaultValue="T4">
        <option value="T4">T4</option>
      </SelectField>,
    )
    expect(callbackRef).toHaveBeenCalledWith(screen.getByLabelText('gpu-select-cb'))
  })

  it('forwards object and callback refs to NumberInput', () => {
    const objectRef = React.createRef<HTMLInputElement>()
    const { unmount } = render(
      <NumberInput
        ref={objectRef}
        aria-label="num-input"
        value={42}
        onValueChange={vi.fn()}
      />,
    )

    const input = screen.getByLabelText('num-input')
    expect(objectRef.current).toBe(input)
    expect(objectRef.current).toBeInstanceOf(HTMLInputElement)
    unmount()

    const callbackRef = vi.fn()
    render(
      <NumberInput
        ref={callbackRef}
        aria-label="num-input-cb"
        value={10}
        onValueChange={vi.fn()}
      />,
    )
    expect(callbackRef).toHaveBeenCalledWith(screen.getByLabelText('num-input-cb'))
  })
})
