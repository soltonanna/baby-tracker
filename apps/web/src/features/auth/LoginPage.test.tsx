import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from './AuthContext.js';
import { LoginPage } from './LoginPage.js';

const STARTING = /server is starting/i;

function submitWith(login: AuthContextValue['login']): void {
  const auth: AuthContextValue = {
    status: 'anonymous',
    user: null,
    register: vi.fn(),
    login,
    logout: vi.fn(),
  };
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ani@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'long-password-1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it('explains a slow sign-in only after a few seconds', () => {
  submitWith(() => new Promise(() => {}));

  act(() => vi.advanceTimersByTime(2_000));
  expect(screen.queryByText(STARTING)).toBeNull();

  act(() => vi.advanceTimersByTime(2_000));
  expect(screen.getByText(STARTING)).toBeTruthy();
});

it('says the server is not answering when it never starts', async () => {
  submitWith(() => Promise.reject(new TypeError('Failed to fetch')));
  await act(async () => {});

  expect(screen.getByRole('alert').textContent).toMatch(/server is not answering/i);
  expect(screen.queryByText(STARTING)).toBeNull();
  expect(screen.getByRole('button', { name: 'Sign in' })).toHaveProperty('disabled', false);
});
