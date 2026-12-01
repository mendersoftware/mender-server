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
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useSelector } from 'react-redux';

import { getDeviceCountsByStatus } from '@northern.tech/store/selectors';
import type { AppDispatch } from '@northern.tech/store/store';
import { useAppDispatch } from '@northern.tech/store/store';
import { TIMEOUTS } from '@northern.tech/utils/constants';
import { extractErrorMessage } from '@northern.tech/utils/helpers';

import type { VirtualDeviceRecord } from '../../virtual-device/config';
import { listVirtualDevices } from '../../virtual-device/config';
import type { LocalFlags, MilestoneId } from './progress';
import {
  DEMO_RELEASE,
  countDone,
  deriveProgress,
  deriveServerState,
  getLocalFlags,
  milestoneIds,
  nudgeWaitingDevices,
  refreshGetStarted,
  selectServerStateSources
} from './progress';

// What only this browser knows (the virtual devices started here, a few UI flags) lives here; what the
// server knows is loaded into the store through its thunks (refreshGetStarted) and read with selectors.
// One poller is shared by everything showing onboarding progress, running only while something polls.
interface Snapshot {
  error?: string;
  flags: LocalFlags;
  records: VirtualDeviceRecord[];
}

const POLL_INTERVAL = TIMEOUTS.refreshDefault;
const listeners = new Set<() => void>();
// only the devices of the tenant the user is logged into count; nothing is tracked until it is known
let tenantId: string | undefined;
let snapshot: Snapshot = { flags: getLocalFlags(), records: [] };
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | undefined;
let dispatch: AppDispatch | undefined;

const publish = (update: Partial<Snapshot>) => {
  const next = { ...snapshot, ...update };
  // the registry is re-read on every refresh: only tell the listeners about actual changes
  if (JSON.stringify(next) === JSON.stringify(snapshot)) {
    return;
  }
  snapshot = next;
  listeners.forEach(listener => listener());
};

export const refreshGetStartedProgress = (): Promise<void> => {
  if (tenantId === undefined || !dispatch) {
    return Promise.resolve();
  }
  if (inFlight) {
    return inFlight;
  }
  const storeDispatch = dispatch;
  const requestedFor = tenantId;
  const records = listVirtualDevices(tenantId);
  publish({ flags: getLocalFlags(), records });
  inFlight = storeDispatch(refreshGetStarted(records))
    .unwrap()
    .then(
      state => {
        if (requestedFor !== tenantId) {
          return; // the tenant changed meanwhile
        }
        publish({ error: undefined });
        // not awaited: the trigger waits for the device to react before it resolves
        storeDispatch(nudgeWaitingDevices({ state }));
      },
      error => {
        if (requestedFor === tenantId) {
          publish({ error: extractErrorMessage(error, 'Unknown error') });
        }
      }
    )
    .finally(() => {
      inFlight = undefined;
    });
  return inFlight;
};

// switching tenants (another login in this browser) starts over with that tenant's devices
export const setGetStartedTenant = (id: string | undefined) => {
  if (id === tenantId) {
    return;
  }
  tenantId = id;
  publish({ error: undefined, records: [] });
  refreshGetStartedProgress();
};

// listeners get every update; polling only runs while at least one poller (e.g. the page) is active
let pollers = 0;

const schedule = () => {
  clearTimeout(timer);
  if (!pollers) {
    return;
  }
  timer = setTimeout(() => refreshGetStartedProgress().finally(schedule), POLL_INTERVAL);
};

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const startPolling = () => {
  pollers += 1;
  if (pollers === 1) {
    refreshGetStartedProgress().finally(schedule);
  }
  return () => {
    pollers -= 1;
    if (!pollers) {
      clearTimeout(timer);
    }
  };
};

// poll: whether this component drives the polling (until all its milestones are done) or only follows the updates
export const useGetStartedProgress = (poll = true, milestones: MilestoneId[] = milestoneIds) => {
  const storeDispatch = useAppDispatch();
  const current = useSyncExternalStore(listen, () => snapshot);
  const sources = useSelector(selectServerStateSources);
  // the header polls the device counts anyway: a new pending or accepted device shows up there first
  const { accepted, pending } = useSelector(getDeviceCountsByStatus);

  const state = useMemo(() => deriveServerState(current.records, sources), [current.records, sources]);
  const progress = useMemo(() => deriveProgress(current.records, state, current.flags, milestones), [current.flags, current.records, milestones, state]);
  const isPolling = poll && countDone(progress) < progress.milestones.length;

  // the poller dispatches through the app's store (before it is started below)
  useEffect(() => {
    dispatch = storeDispatch;
  }, [storeDispatch]);

  useEffect(() => (isPolling ? startPolling() : undefined), [isPolling]);

  useEffect(() => {
    if (isPolling) {
      refreshGetStartedProgress();
    }
  }, [accepted, pending, isPolling]);

  // other tabs (e.g. a device window started elsewhere) may change the registry
  useEffect(() => {
    const onStorage = ({ key }: StorageEvent) => key?.startsWith('vdev:') && refreshGetStartedProgress();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // the release to deploy: the tenant's default demo artifact, or the onboarding's own one
  const demoRelease = state.defaultDemoRelease ?? DEMO_RELEASE;
  return { demoRelease, error: current.error, progress };
};
