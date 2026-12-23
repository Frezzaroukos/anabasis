import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Field as FormField, Input } from './input';

function Field({ start = '', type = 'number' }: { start?: string; type?: string }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <Input type={type} aria-label="Weight" value={value} onChange={(e) => setValue(e.target.value)} />
      <output>{value}</output>
    </>
  );
}

const type = (value: string) => {
  fireEvent.change(screen.getByLabelText('Weight'), { target: { value } });
  return document.querySelector('output')!.textContent;
};

describe('Input — numbers', () => {
  it('reads a decimal comma as a decimal point, whatever the browser language', () => {
    render(<Field />);
    expect(type('82,5')).toBe('82.5');
    expect((screen.getByLabelText('Weight') as HTMLInputElement).value).toBe('82.5');
  });

  it('keeps only what can be part of a number', () => {
    render(<Field start="80" />);
    expect(type('80 kg')).toBe('80');
    expect(type('-80')).toBe('80');
    expect(type('')).toBe('');
  });

  it('asks for the number pad', () => {
    render(<Field />);
    expect(screen.getByLabelText('Weight').getAttribute('inputmode')).toBe('decimal');
  });

  it('leaves text alone', () => {
    render(<Field type="text" />);
    expect(type('Push, legs')).toBe('Push, legs');
  });
});

describe('Field — hint and error', () => {
  const show = (error?: string) =>
    render(
      <FormField label="Duration" hint="Leave empty for the timer" error={error}>
        <Input />
      </FormField>,
    );

  it('describes the field without becoming part of its name', () => {
    show();
    const field = screen.getByRole('textbox', { name: 'Duration' });
    const note = document.getElementById(field.getAttribute('aria-describedby')!);
    expect(note?.textContent).toBe('Leave empty for the timer');
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });

  it('replaces the hint with the error and marks the field', () => {
    show('Too long');
    const field = screen.getByRole('textbox', { name: 'Duration' });
    expect(screen.getByRole('alert').id).toBe(field.getAttribute('aria-describedby'));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByText('Leave empty for the timer')).toBeNull();
  });
});
