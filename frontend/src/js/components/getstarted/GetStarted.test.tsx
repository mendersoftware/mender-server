// Copyright 2026 Northern.tech AS
//
//    Licensed under the Apache License, Version 2.0 (the "License");
//    you may not use this file except in compliance with the License.
//    You may obtain a copy of the License at
//
//        http://www.apache.org/licenses/LICENSE-2.0
//
//    Unless required by applicable law or agreed to in writing, software
//    distributed under the License is distributed on an "AS IS" BASIS,
//    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//    See the License for the specific language governing permissions and
//    limitations under the License.
import { defaultState, render } from '@/testUtils';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import GetStarted from './GetStarted';
import GetStartedDialog from './GetStartedDialog';

const wasm = WebAssembly as unknown as Record<string, unknown>;

describe('GetStarted Component', () => {
  const originals = { Suspending: wasm.Suspending, promising: wasm.promising, environment: window.mender_environment };
  beforeAll(() => {
    // JSPI support, which unkernel needs
    wasm.Suspending = function Suspending() {};
    wasm.promising = () => {};
    window.mender_environment = {
      ...window.mender_environment,
      features: {},
      version: '',
      virtualDevices: { assetsUrl: 'https://assets.example/vdev', relayUrl: 'wss://relay.example/wisp/' }
    };
  });
  afterAll(() => {
    wasm.Suspending = originals.Suspending;
    wasm.promising = originals.promising;
    window.mender_environment = originals.environment;
  });

  it('shows the steps and starts a virtual device', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const preloadedState = {
      ...defaultState,
      organization: { ...defaultState.organization, organization: { ...defaultState.organization.organization, tenant_token: 'tenant-token' } }
    };
    render(<GetStarted />, { preloadedState });
    await act(async () => vi.runAllTicks());
    expect(screen.getByRole('heading', { name: 'Get started' })).toBeVisible();
    expect(screen.getByText('Your first device')).toBeVisible();
    expect(screen.getByText('0 / 7')).toBeVisible();

    await user.click(screen.getByRole('button', { name: /start virtual device/i }));
    // the device joins the logged in user's tenant (the page refreshes the token from the mocked API)
    const registry = JSON.parse(vi.mocked(window.localStorage.setItem).mock.calls.findLast(([key]) => key === 'vdev:devices')?.[1] ?? '[]');
    expect(registry.at(-1)).toMatchObject({
      mac: expect.stringMatching(/^02:/),
      tenantId: expect.stringMatching(/.+/),
      tenantToken: expect.stringMatching(/.+/)
    });
    expect(openSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^\/ui\/virtual-device\.html\?device=[0-9a-f]{8}$/),
      expect.stringMatching(/^mender-vdev-/),
      expect.any(String)
    );
    openSpy.mockRestore();
  });

  it('shows the progress and the next step in a floating panel on every page', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<GetStartedDialog />);
    await act(async () => vi.runAllTicks());
    const panel = screen.getByRole('region', { name: /get started/i });
    expect(panel).toBeVisible();
    expect(screen.getByText('0/4')).toBeVisible();
    expect(screen.getByText('Next: Start a virtual device')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'All steps & details' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'collapse' }));
    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
    expect(screen.getByText('Next: Start a virtual device')).toBeVisible();
    expect(window.localStorage.setItem).toHaveBeenCalledWith('vdev:get-started-collapsed', 'true');
    await user.click(screen.getByRole('button', { name: 'expand' }));
    expect(screen.getByRole('button', { name: 'Start' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'dismiss' }));
    expect(screen.queryByRole('region', { name: /get started/i })).not.toBeInTheDocument();
    expect(window.localStorage.setItem).toHaveBeenCalledWith('vdev:get-started-dismissed', 'true');
  });
});
