import type { ReactNode } from 'react';
import { render, type RenderOptions, type RenderResult } from '@testing-library/react';
import { MemoryRouter, type MemoryRouterProps } from 'react-router-dom';
import { AppProviders } from '../app/providers/AppProviders';

export interface TestProviderOptions {
  /**
   * Wraps rendered UI with production `AppProviders` (`TenantProvider`,
   * `AuthProvider`, `ThemeProvider`). Disabled by default so unit and
   * component tests stay isolated unless full app providers are explicitly needed.
   */
  withAppProviders?: boolean;
  /**
   * Wraps rendered UI in a `MemoryRouter` for route-aware component tests.
   */
  withRouter?: boolean;
  /**
   * Initial history entries when `withRouter` is enabled (defaults to `['/']`).
   */
  initialEntries?: MemoryRouterProps['initialEntries'];
}

export type RenderWithProvidersOptions = RenderOptions & TestProviderOptions;

/**
 * Shared React Testing Library rendering utility providing optional React Router
 * and production `AppProviders` composition without introducing mock auth or fake
 * tenant fixtures.
 */
export function renderWithProviders(
  ui: ReactNode,
  {
    withAppProviders = false,
    withRouter = false,
    initialEntries = ['/'],
    wrapper: CustomWrapper,
    ...renderOptions
  }: RenderWithProvidersOptions = {}
): RenderResult {
  function TestWrapper({ children }: { children: ReactNode }) {
    let content = CustomWrapper ? <CustomWrapper>{children}</CustomWrapper> : <>{children}</>;

    if (withRouter) {
      content = <MemoryRouter initialEntries={initialEntries}>{content}</MemoryRouter>;
    }

    if (withAppProviders) {
      content = <AppProviders>{content}</AppProviders>;
    }

    return content;
  }

  return render(ui, { wrapper: TestWrapper, ...renderOptions });
}
