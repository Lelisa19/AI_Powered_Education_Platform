import React, { createContext, useContext, useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from './test-utils';

function InteractiveNoteWidget() {
  const [draft, setDraft] = useState('');
  const [savedNotes, setSavedNotes] = useState<string[]>([]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    setSavedNotes((prev) => [...prev, trimmed]);
    setDraft('');
  };

  return (
    <section aria-label="Test note widget">
      <form onSubmit={handleSubmit}>
        <label htmlFor="smoke-note-input">Note label</label>
        <input
          id="smoke-note-input"
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Enter a short note"
        />
        <button type="submit" disabled={draft.trim().length === 0}>
          Add Note
        </button>
      </form>
      <p data-testid="note-count">Saved: {savedNotes.length}</p>
      <ul>
        {savedNotes.map((note, index) => (
          <li key={`${note}-${index}`}>{note}</li>
        ))}
      </ul>
    </section>
  );
}

const SampleLabelContext = createContext('default-label');

function CustomContextConsumer() {
  const label = useContext(SampleLabelContext);
  return <span data-testid="context-label">{label}</span>;
}

function SampleContextWrapper({ children }: { children: React.ReactNode }) {
  return (
    <SampleLabelContext.Provider value="custom-wrapper-label">
      {children}
    </SampleLabelContext.Provider>
  );
}

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="current-route">{`${location.pathname}${location.search}`}</span>;
}

describe('Frontend testing infrastructure smoke suite', () => {
  it('renders a React component and verifies DOM matchers in jsdom', () => {
    render(<InteractiveNoteWidget />);

    expect(screen.getByRole('region', { name: 'Test note widget' })).toBeInTheDocument();
    const input = screen.getByLabelText('Note label');
    const submitButton = screen.getByRole('button', { name: 'Add Note' });

    expect(input).toHaveAttribute('placeholder', 'Enter a short note');
    expect(input).toHaveValue('');
    expect(submitButton).toBeDisabled();
    expect(screen.getByTestId('note-count')).toHaveTextContent('Saved: 0');
  });

  it('simulates realistic typing and submission interactions with userEvent', async () => {
    const user = userEvent.setup();
    render(<InteractiveNoteWidget />);

    const input = screen.getByLabelText('Note label');
    const submitButton = screen.getByRole('button', { name: 'Add Note' });

    await user.type(input, 'Vitest DOM check');
    expect(input).toHaveValue('Vitest DOM check');
    expect(submitButton).toBeEnabled();

    await user.click(submitButton);

    expect(input).toHaveValue('');
    expect(submitButton).toBeDisabled();
    expect(screen.getByTestId('note-count')).toHaveTextContent('Saved: 1');
    expect(screen.getByText('Vitest DOM check')).toBeInTheDocument();
  });

  it('supports shared renderWithProviders with a custom React wrapper', () => {
    renderWithProviders(<CustomContextConsumer />, {
      wrapper: SampleContextWrapper,
    });

    expect(screen.getByTestId('context-label')).toHaveTextContent('custom-wrapper-label');
  });

  it('supports shared renderWithProviders with MemoryRouter initialEntries', () => {
    renderWithProviders(<LocationProbe />, {
      withRouter: true,
      initialEntries: ['/smoke-route?filter=ready'],
    });

    expect(screen.getByTestId('current-route')).toHaveTextContent('/smoke-route?filter=ready');
  });
});
