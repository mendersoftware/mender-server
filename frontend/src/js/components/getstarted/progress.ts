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
import { DEPLOYMENT_STATES, DEVICE_FILTERING_OPTIONS, DEVICE_STATES, SORTING_OPTIONS, deploymentSubstates } from '@northern.tech/store/constants';
import type { DeviceDeployment } from '@northern.tech/store/deploymentsSlice';
import type { Device } from '@northern.tech/store/devicesSlice';
import type { Release } from '@northern.tech/store/releasesSlice';
import { getDeploymentsByStatus as getDeploymentsByStatusSelector, getDevicesById, getReleasesById } from '@northern.tech/store/selectors';
import type { RootState } from '@northern.tech/store/store';
import { createAppAsyncThunk } from '@northern.tech/store/store';
import {
  checkReleasesExistence,
  getDeploymentsByStatus,
  getDeviceDeployments,
  getDevicesByStatus,
  getRelease,
  getReleases,
  triggerDeviceUpdate,
  uploadArtifact
} from '@northern.tech/store/thunks';
import { createSelector } from '@reduxjs/toolkit';

import type { VirtualDeviceRecord } from '../../virtual-device/config';
import { VIRTUAL_DEVICE_TYPE } from '../../virtual-device/config';

// The progress of the "Get started" steps is derived from what the store knows about the virtual
// devices started from this browser (identified by the MAC the UI generated for them), plus a few
// things only the UI can tell (e.g. that a remote terminal was opened from here). The data gets into
// the store through the regular thunks (refreshGetStarted), the progress is read with selectors.

// the onboarding's own single-file demo, for tenants without the default demo artifact
export const DEMO_RELEASE = 'vdev-hello-v2';
// the demo artifact tenants start with (mender-demo-artifact-<version>, a directory update with a small website)
export const DEFAULT_DEMO_RELEASE_PREFIX = 'mender-demo-artifact';

export interface ServerDevice {
  // inventory attributes
  attributes: Partial<Device['attributes']>;
  // the device's deployments, newest first
  deployments: Pick<DeviceDeployment, 'id' | 'status'>[];
  id: string;
  // a DEVICE_STATES value (the store's Device['status'] type can't hold any)
  status: string;
}

export interface ServerState {
  // the tenant's default demo release the virtual device can install, if there is one
  defaultDemoRelease?: string;
  // by MAC
  devices: Record<string, ServerDevice>;
  hasDemoSoftware: boolean;
  // deployments no device has picked up yet (devices only show up in a deployment once they asked for it)
  pendingDeploymentIds: string[];
}

export interface LocalFlags {
  // device ids a remote terminal was opened for from the Get started page
  terminalOpened: string[];
}

const isCompatibleDefaultDemo = ({ device_types_compatible = [], name }: Release) =>
  name.startsWith(DEFAULT_DEMO_RELEASE_PREFIX) && device_types_compatible.includes(VIRTUAL_DEVICE_TYPE);

// the newest default demo release (mender-demo-artifact-*) compatible with the virtual device
const findDefaultDemoRelease = (releasesById: Record<string, Release>) =>
  Object.values(releasesById)
    .filter(isCompatibleDefaultDemo)
    .sort((a, b) => (b.modified ?? '').localeCompare(a.modified ?? ''))[0]?.name;

interface ServerStateSources {
  devicesById: Record<string, Device>;
  pendingDeploymentIds: string[];
  releasesById: Record<string, Release>;
}

// what the store knows about the virtual devices (and the demo software), see refreshGetStarted
export const deriveServerState = (records: VirtualDeviceRecord[], { devicesById, pendingDeploymentIds, releasesById }: ServerStateSources): ServerState => {
  const macs = new Set(records.map(({ mac }) => mac));
  const devices = Object.values(devicesById).reduce<Record<string, ServerDevice>>((accu, { attributes, deviceDeployments, id, identity_data = {}, status }) => {
    const { mac } = identity_data;
    if (typeof mac === 'string' && macs.has(mac)) {
      // the store keeps the deployment history (getDeviceDeployments) as a list, despite its type
      const deployments = (deviceDeployments ?? []) as unknown as DeviceDeployment[];
      accu[mac] = { attributes: attributes ?? {}, deployments, id, status };
    }
    return accu;
  }, {});
  const defaultDemoRelease = findDefaultDemoRelease(releasesById);
  return {
    defaultDemoRelease,
    devices,
    hasDemoSoftware: !!releasesById[DEMO_RELEASE] || !!defaultDemoRelease,
    pendingDeploymentIds
  };
};

// memoized, so components can select it directly
export const selectServerStateSources = createSelector(
  [getDevicesById, (state: RootState) => getDeploymentsByStatusSelector(state)[DEPLOYMENT_STATES.pending].deploymentIds, getReleasesById],
  (devicesById, pendingDeploymentIds, releasesById): ServerStateSources => ({ devicesById, pendingDeploymentIds, releasesById })
);

const ignoreMissing = () => undefined; // e.g. the demo release doesn't exist (yet)

const hasDeployed = ({ deployments }: ServerDevice) => deployments.some(({ status }) => status === deploymentSubstates.success);

// Loads what the progress is derived from into the store, through the regular thunks: the virtual
// devices (found by their MAC), the demo software, and - until they deployed something - the accepted
// devices' deployment history and the waiting deployments. Nothing is requested without virtual devices.
export const refreshGetStarted = createAppAsyncThunk('getStarted/refresh', async (records: VirtualDeviceRecord[], { dispatch, getState }) => {
  const derive = () => deriveServerState(records, selectServerStateSources(getState()));
  if (!records.length) {
    return derive();
  }
  const tasks: Promise<unknown>[] = [
    dispatch(
      getDevicesByStatus({
        // no status: only loads the devices into the store, leaving the device lists alone
        filterSelection: [{ key: 'mac', scope: 'identity', operator: DEVICE_FILTERING_OPTIONS.$in.key, value: records.map(({ mac }) => mac).join(',') }],
        group: '',
        fetchAuth: false,
        perPage: 50,
        selectedAttributes: [{ attribute: 'os', scope: 'inventory' }]
      })
    ).unwrap()
  ];
  if (!derive().hasDemoSoftware) {
    tasks.push(dispatch(getRelease(DEMO_RELEASE)).unwrap().catch(ignoreMissing));
    // searchOnly: doesn't change the release list of the Software section
    const sort = { key: 'modified', direction: SORTING_OPTIONS.desc };
    tasks.push(dispatch(getReleases({ page: 1, perPage: 20, searchOnly: true, searchTerm: DEFAULT_DEMO_RELEASE_PREFIX, sort })).catch(ignoreMissing));
  }
  await Promise.all(tasks);
  const waiting = Object.values(derive().devices).filter(device => device.status === DEVICE_STATES.accepted && !hasDeployed(device));
  if (waiting.length) {
    await Promise.all([
      ...waiting.map(({ id }) => dispatch(getDeviceDeployments({ deviceId: id, perPage: 20 }))),
      dispatch(getDeploymentsByStatus({ status: DEPLOYMENT_STATES.pending, perPage: 20, shouldSelect: false }))
    ]);
  }
  return derive();
});

export type MilestoneId = 'launched' | 'connected' | 'accepted' | 'inventory' | 'software' | 'deployed' | 'troubleshoot';

export interface Milestone {
  done: boolean;
  id: MilestoneId;
}

export interface Progress {
  // the most advanced virtual device, the one the milestones refer to
  device?: VirtualDeviceRecord;
  milestones: Milestone[];
  serverDevice?: ServerDevice;
}

export const milestoneIds: MilestoneId[] = ['launched', 'connected', 'accepted', 'inventory', 'software', 'deployed', 'troubleshoot'];

const milestoneChecks: Record<
  MilestoneId,
  (context: { device?: ServerDevice; flags: LocalFlags; hasDemoSoftware: boolean; record?: VirtualDeviceRecord }) => boolean
> = {
  launched: ({ record }) => !!record,
  connected: ({ device }) => !!device,
  accepted: ({ device }) => device?.status === DEVICE_STATES.accepted,
  inventory: ({ device }) => !!device?.attributes.os,
  software: ({ hasDemoSoftware }) => hasDemoSoftware,
  deployed: ({ device }) => !!device && hasDeployed(device),
  troubleshoot: ({ device, flags }) => !!device && flags.terminalOpened.includes(device.id)
};

export const countDone = ({ milestones }: Progress) => milestones.filter(({ done }) => done).length;

export const deriveProgress = (records: VirtualDeviceRecord[], state: ServerState, flags: LocalFlags, ids: MilestoneId[] = milestoneIds): Progress => {
  const evaluate = (record?: VirtualDeviceRecord) => {
    const device = record ? state.devices[record.mac] : undefined;
    const context = { device, flags, hasDemoSoftware: state.hasDemoSoftware, record };
    const milestones = ids.map(id => ({ id, done: milestoneChecks[id](context) }));
    return { device: record, milestones, serverDevice: device };
  };
  const candidates = records.map(evaluate);
  if (!candidates.length) {
    return evaluate();
  }
  // follow the device that got furthest (ties: the most recently started one)
  return candidates.reduce((best, candidate) => (countDone(candidate) >= countDone(best) ? candidate : best));
};

const FLAGS_KEY = 'vdev:onboarding-flags';

export const getLocalFlags = (storage: Storage = localStorage): LocalFlags => {
  try {
    const { terminalOpened = [] } = JSON.parse(storage.getItem(FLAGS_KEY) ?? '{}');
    return { terminalOpened: Array.isArray(terminalOpened) ? terminalOpened : [] };
  } catch {
    return { terminalOpened: [] };
  }
};

export const markTerminalOpened = (deviceId: string, storage: Storage = localStorage) => {
  const flags = getLocalFlags(storage);
  if (!flags.terminalOpened.includes(deviceId)) {
    storage.setItem(FLAGS_KEY, JSON.stringify({ ...flags, terminalOpened: [...flags.terminalOpened, deviceId] }));
  }
};

// Uploads the onboarding's demo artifact from <assets>/demo through the regular upload thunk (with the
// usual progress and notifications, as if uploaded in the Software section), unless it exists already.
export const uploadDemoSoftware = createAppAsyncThunk('getStarted/uploadDemoSoftware', async ({ assetsUrl }: { assetsUrl: string }, { dispatch }) => {
  const existing = await dispatch(checkReleasesExistence([DEMO_RELEASE])).unwrap();
  if (existing[DEMO_RELEASE]) {
    return;
  }
  const file = `${DEMO_RELEASE}.mender`;
  const response = await fetch(`${assetsUrl}/demo/${file}`);
  if (!response.ok) {
    throw new Error(`Could not fetch the demo file ${file} (${response.status})`);
  }
  const meta = { description: 'Demo software for the virtual device onboarding' };
  await dispatch(uploadArtifact({ file: new File([await response.blob()], file), meta })).unwrap();
});

const NUDGE_INTERVAL = 120000;
const nudged = new Map<string, number>();

// Virtual devices poll frequently, but hosted Mender throttles that for devices that aren't test devices
// (e.g. after the free trial). While deployments are waiting, ask their Mender Clients to check for
// updates now - with the same trigger the device troubleshooting offers (through mender-connect).
// A waiting deployment can't tell which devices it targets until they asked for it, so every accepted
// virtual device that hasn't handled all of them yet is asked - at most every two minutes per device.
export const nudgeWaitingDevices = createAppAsyncThunk(
  'getStarted/nudgeWaitingDevices',
  async ({ now = Date.now(), state }: { now?: number; state: ServerState }, { dispatch }) => {
    const targets = Object.values(state.devices).filter(
      ({ deployments, id, status }) =>
        status === DEVICE_STATES.accepted &&
        now - (nudged.get(id) ?? 0) >= NUDGE_INTERVAL &&
        state.pendingDeploymentIds.some(deploymentId =>
          deployments.every(deployment => deployment.id !== deploymentId || deployment.status === deploymentSubstates.pending)
        )
    );
    await Promise.all(
      targets.map(({ id }) => {
        nudged.set(id, now);
        // the device may be offline (window closed) - its own polling picks the deployment up eventually
        return dispatch(triggerDeviceUpdate({ id, type: 'deploymentUpdate' })).catch(() => undefined);
      })
    );
  }
);
