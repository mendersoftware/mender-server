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
import { defaultState } from '@/testUtils';
import GeneralApi from '@northern.tech/store/api/general-api';
import { getConfiguredStore } from '@northern.tech/store/store';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { VirtualDeviceRecord } from '../../virtual-device/config';
import { MemoryStorage } from '../../virtual-device/memoryStorage';
import type { ServerDevice, ServerState } from './progress';
import {
  countDone,
  deriveProgress,
  deriveServerState,
  getLocalFlags,
  markTerminalOpened,
  nudgeWaitingDevices,
  refreshGetStarted,
  uploadDemoSoftware
} from './progress';

const record = (id: string): VirtualDeviceRecord => ({
  id,
  mac: `02:00:00:00:00:${id}`,
  createdAt: '2026-11-25T10:00:00.000Z',
  tenantId: 'tenant',
  tenantToken: 'token'
});
const serverDevice = (overrides: Partial<ServerDevice> = {}): ServerDevice => ({
  id: 'server-id',
  status: 'pending',
  attributes: {},
  deployments: [],
  ...overrides
});
const emptyState: ServerState = { devices: {}, hasDemoSoftware: false, pendingDeploymentIds: [] };
const noFlags = { terminalOpened: [] };
const doneIds = progress => progress.milestones.filter(({ done }) => done).map(({ id }) => id);

describe('deriveServerState', () => {
  type Sources = Parameters<typeof deriveServerState>[1];
  // the store's devices and releases, with only the fields the derivation reads
  const sources = ({ devicesById = {}, releasesById = {} }: { devicesById?: object; releasesById?: object } = {}) =>
    ({ devicesById, pendingDeploymentIds: [], releasesById }) as unknown as Sources;

  it('finds the virtual devices in the store by their MAC', () => {
    const devicesById = {
      a: {
        id: 'a',
        status: 'accepted',
        identity_data: { mac: '02:00:00:00:00:01' },
        attributes: { os: 'Debian GNU/Linux 13 (trixie)' },
        deviceDeployments: [{ id: 'd1', release: 'vdev-hello-v2', status: 'success' }]
      },
      other: { id: 'other', status: 'accepted', identity_data: { mac: '52:54:00:00:00:01' }, attributes: {} }
    };
    expect(deriveServerState([record('01')], sources({ devicesById })).devices).toEqual({
      '02:00:00:00:00:01': {
        id: 'a',
        status: 'accepted',
        attributes: { os: 'Debian GNU/Linux 13 (trixie)' },
        deployments: [{ id: 'd1', release: 'vdev-hello-v2', status: 'success' }]
      }
    });
  });

  it('picks the newest default demo release the virtual device can install', () => {
    const releasesById = {
      'mender-demo-artifact-2.2.0b1': { name: 'mender-demo-artifact-2.2.0b1', device_types_compatible: ['raspberrypi4'], modified: '2026-01-01' },
      'mender-demo-artifact-3.8.0': { name: 'mender-demo-artifact-3.8.0', device_types_compatible: ['docker-client'], modified: '2025-02-19' },
      'mender-demo-artifact-3.8.1': { name: 'mender-demo-artifact-3.8.1', device_types_compatible: ['docker-client', 'qemux86-64'], modified: '2025-06-27' },
      'my-demo-app': { name: 'my-demo-app', device_types_compatible: ['docker-client'], modified: '2026-11-01' }
    };
    const state = deriveServerState([], sources({ releasesById }));
    expect(state.defaultDemoRelease).toEqual('mender-demo-artifact-3.8.1');
    // with the demo artifact in place, there is software to deploy right away
    expect(state.hasDemoSoftware).toBe(true);
    expect(deriveServerState([], sources())).toMatchObject({ defaultDemoRelease: undefined, hasDemoSoftware: false });
    expect(deriveServerState([], sources({ releasesById: { 'vdev-hello-v2': { name: 'vdev-hello-v2' } } })).hasDemoSoftware).toBe(true);
  });
});

describe('deriveProgress', () => {
  it('starts with nothing done', () => {
    const progress = deriveProgress([], emptyState, noFlags);
    expect(progress.device).toBeUndefined();
    expect(progress.milestones.map(({ id }) => id)).toEqual(['launched', 'connected', 'accepted', 'inventory', 'software', 'deployed', 'troubleshoot']);
    expect(countDone(progress)).toEqual(0);
  });

  it('follows a device through its milestones', () => {
    const device = record('01');
    expect(doneIds(deriveProgress([device], emptyState, noFlags))).toEqual(['launched']);

    const pending = { ...emptyState, devices: { [device.mac]: serverDevice() } };
    expect(doneIds(deriveProgress([device], pending, noFlags))).toEqual(['launched', 'connected']);

    const accepted = {
      devices: {
        [device.mac]: serverDevice({
          status: 'accepted',
          attributes: { os: 'Debian' },
          deployments: [{ id: 'd1', status: 'success' }]
        })
      },
      hasDemoSoftware: true,
      pendingDeploymentIds: []
    };
    expect(doneIds(deriveProgress([device], accepted, noFlags))).toEqual(['launched', 'connected', 'accepted', 'inventory', 'software', 'deployed']);
    expect(countDone(deriveProgress([device], accepted, { terminalOpened: ['server-id'] }))).toEqual(7);
  });

  it('does not count a failed deployment as deployed', () => {
    const device = record('01');
    const state = {
      ...emptyState,
      devices: { [device.mac]: serverDevice({ status: 'accepted', deployments: [{ id: 'd1', status: 'failure' }] }) }
    };
    expect(doneIds(deriveProgress([device], state, noFlags))).not.toContain('deployed');
  });

  it('follows the device that got furthest', () => {
    const stale = record('01');
    const active = record('02');
    const state = { ...emptyState, devices: { [active.mac]: serverDevice({ id: 'active', status: 'accepted' }) } };
    const progress = deriveProgress([stale, active], state, noFlags);
    expect(progress.device).toEqual(active);
    expect(progress.serverDevice?.id).toEqual('active');
  });
});

describe('local flags', () => {
  it('remembers opened terminals once', () => {
    const storage = new MemoryStorage();
    expect(getLocalFlags(storage)).toEqual({ terminalOpened: [] });
    markTerminalOpened('a', storage);
    markTerminalOpened('a', storage);
    expect(getLocalFlags(storage)).toEqual({ terminalOpened: ['a'] });
    storage.setItem('vdev:onboarding-flags', 'nope');
    expect(getLocalFlags(storage)).toEqual({ terminalOpened: [] });
  });
});

type PreloadedState = NonNullable<Parameters<typeof getConfiguredStore>[0]>['preloadedState'];
// a store with the app's mock state (its type is looser than the store's)
const createStore = () => getConfiguredStore({ preloadedState: defaultState as unknown as PreloadedState });

describe('uploadDemoSoftware', () => {
  // only restore what these tests spy on; the shared test setup keeps its own spies
  const spies: { mockRestore: () => void }[] = [];
  const spy = <T extends { mockRestore: () => void }>(created: T) => {
    spies.push(created);
    return created;
  };
  afterEach(() => spies.splice(0).forEach(created => created.mockRestore()));

  it('uploads missing demo software through the regular upload thunks', async () => {
    const store = createStore();
    const fetchSpy = spy(vi.spyOn(window, 'fetch')).mockImplementation(() => Promise.resolve(new Response('artifact')));
    // the release existence check: nothing there yet
    spy(vi.spyOn(GeneralApi, 'get')).mockImplementation(() => Promise.resolve({ data: [], headers: {} } as never));
    const uploadSpy = spy(vi.spyOn(GeneralApi, 'upload')).mockImplementation(() => Promise.resolve({ headers: {} } as never));
    await store.dispatch(uploadDemoSoftware({ assetsUrl: 'https://assets.example' })).unwrap();
    expect(fetchSpy).toHaveBeenCalledWith('https://assets.example/demo/vdev-hello-v2.mender');
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(uploadSpy.mock.calls[0][0]).toEqual('/api/management/v1/deployments/artifacts');
  });

  it('leaves existing demo software alone', async () => {
    const store = createStore();
    spy(vi.spyOn(window, 'fetch')).mockImplementation(() => Promise.resolve(new Response('artifact')));
    spy(vi.spyOn(GeneralApi, 'get')).mockImplementation(() => Promise.resolve({ data: [{ name: 'vdev-hello-v2' }], headers: {} } as never));
    const uploadSpy = spy(vi.spyOn(GeneralApi, 'upload'));
    await store.dispatch(uploadDemoSoftware({ assetsUrl: 'https://assets.example' })).unwrap();
    expect(uploadSpy).not.toHaveBeenCalled();
  });

  it('fails when a demo file is missing', async () => {
    const store = createStore();
    spy(vi.spyOn(GeneralApi, 'get')).mockImplementation(() => Promise.resolve({ data: [], headers: {} } as never));
    spy(vi.spyOn(window, 'fetch')).mockImplementation(() => Promise.resolve(new Response('', { status: 404 })));
    await expect(store.dispatch(uploadDemoSoftware({ assetsUrl: 'https://assets.example' })).unwrap()).rejects.toThrow(
      'Could not fetch the demo file vdev-hello-v2.mender (404)'
    );
  });
});

describe('refreshGetStarted', () => {
  it('requests nothing while this browser has no virtual devices', async () => {
    const store = createStore();
    const getSpy = vi.spyOn(GeneralApi, 'get');
    const postSpy = vi.spyOn(GeneralApi, 'post');
    expect(await store.dispatch(refreshGetStarted([])).unwrap()).toMatchObject({ devices: {} });
    expect(getSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
    getSpy.mockRestore();
    postSpy.mockRestore();
  });
});

describe('nudgeWaitingDevices', () => {
  it('triggers an update check on accepted virtual devices while deployments wait, at most every two minutes per device', async () => {
    const store = createStore();
    const postSpy = vi.spyOn(GeneralApi, 'post').mockImplementation(() => Promise.resolve({} as never));
    const state: ServerState = {
      devices: {
        a: serverDevice({ id: 'idle', status: 'accepted' }),
        b: serverDevice({
          id: 'handled',
          status: 'accepted',
          deployments: [{ id: 'nudge-1', status: 'success' }]
        }),
        c: serverDevice({ id: 'not-accepted' })
      },
      hasDemoSoftware: false,
      pendingDeploymentIds: ['nudge-1']
    };
    const nudge = async (update: ServerState, now: number) => {
      const done = store.dispatch(nudgeWaitingDevices({ now, state: update }));
      // the trigger thunk reloads the device a few seconds later
      await vi.advanceTimersByTimeAsync(4000);
      await done;
    };
    await nudge(state, 1000000);
    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(postSpy).toHaveBeenCalledWith('/api/management/v1/deviceconnect/devices/idle/check-update');
    await nudge(state, 1060000);
    expect(postSpy).toHaveBeenCalledTimes(1);
    await nudge(state, 1130000);
    expect(postSpy).toHaveBeenCalledTimes(2);
    await nudge({ ...state, pendingDeploymentIds: [] }, 1300000);
    expect(postSpy).toHaveBeenCalledTimes(2);
    postSpy.mockRestore();
  });
});
