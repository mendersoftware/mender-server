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

// Shared between the UI (launcher, onboarding progress) and the virtual device window.
// A virtual device is a Debian (arm64) system running in a browser window on unkernel
// (Linux compiled to WebAssembly) with the stock Mender Client; its disk lives in this
// browser's IndexedDB, so the registry of devices is per browser as well.

// a virtual device belongs to the tenant it was started for, like a device provisioned with a tenant token
export interface VirtualDeviceTenant {
  // the organization id ('' without multitenancy)
  id: string;
  token: string;
}

export interface VirtualDeviceRecord {
  createdAt: string;
  id: string;
  mac: string;
  tenantId: string;
  tenantToken: string;
}

export interface VirtualDeviceEnvironment {
  // base URL of the kernel, distro image, golden disks and demo artifacts
  assetsUrl: string;
  // Wisp endpoint relaying the guest's TCP connections (ws:// or wss://)
  relayUrl: string;
  // the server the devices connect to; defaults to the UI's origin (override for proxied dev setups)
  serverUrl: string;
}

// the device type of Mender's virtual (demo) device: the demo artifact every tenant starts with is
// compatible with it, and so is the onboarding's own demo artifact
export const VIRTUAL_DEVICE_TYPE = 'docker-client';
// the golden disk every virtual device starts from (relative to the assets)
export const VIRTUAL_DEVICE_DISK = 'disks/golden.img';

export const VIRTUAL_DEVICE_PAGE = '/ui/virtual-device.html';
const REGISTRY_KEY = 'vdev:devices';

const trimSlash = (url: string) => url.replace(/\/+$/, '');

// env.js sets unconfigured values to "" (or leaves the shell variable name when templating failed),
// so only accept absolute URLs
const configuredEnvironment = () =>
  (window as { mender_environment?: { virtualDevices?: Partial<VirtualDeviceEnvironment> } }).mender_environment?.virtualDevices;

export const getVirtualDeviceEnvironment = (env = configuredEnvironment()): VirtualDeviceEnvironment | undefined => {
  const { assetsUrl = '', relayUrl = '', serverUrl = '' } = env ?? {};
  if (!/^https?:\/\//.test(assetsUrl) || !/^wss?:\/\//.test(relayUrl)) {
    return undefined;
  }
  return { assetsUrl: trimSlash(assetsUrl), relayUrl, serverUrl: /^https:\/\//.test(serverUrl) ? trimSlash(serverUrl) : window.location.origin };
};

const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0'));

// a locally administered unicast MAC: the stock mender-device-identity script reports eth0's MAC,
// so this becomes the device's identity on the server
export const generateMac = () => ['02', ...randomHex(5)].join(':');

const readRegistry = (storage: Storage): VirtualDeviceRecord[] => {
  try {
    const devices = JSON.parse(storage.getItem(REGISTRY_KEY) ?? '[]');
    return Array.isArray(devices) ? devices : [];
  } catch {
    return [];
  }
};

// the devices of a tenant ('' without multitenancy) - the browser may be used with several accounts
export const listVirtualDevices = (tenantId: string, storage: Storage = localStorage): VirtualDeviceRecord[] =>
  readRegistry(storage).filter(device => device.tenantId === tenantId);

export const getVirtualDevice = (id: string, storage: Storage = localStorage) => readRegistry(storage).find(device => device.id === id);

// the tenant (and its token) is handed to the device window through storage (same origin), never through its URL
export const createVirtualDevice = (tenant: VirtualDeviceTenant, storage: Storage = localStorage): VirtualDeviceRecord => {
  const device: VirtualDeviceRecord = {
    id: randomHex(4).join(''),
    mac: generateMac(),
    createdAt: new Date().toISOString(),
    tenantId: tenant.id,
    tenantToken: tenant.token
  };
  storage.setItem(REGISTRY_KEY, JSON.stringify([...readRegistry(storage), device]));
  return device;
};

export const getVirtualDeviceDiskName = ({ id }: Pick<VirtualDeviceRecord, 'id'>) => `vdev-disk-${id}`;
export const getVirtualDeviceHostname = ({ id }: Pick<VirtualDeviceRecord, 'id'>) => `vdev-${id}`;
export const getVirtualDeviceWindowUrl = ({ id }: Pick<VirtualDeviceRecord, 'id'>) => `${VIRTUAL_DEVICE_PAGE}?device=${encodeURIComponent(id)}`;
export const getVirtualDeviceWindowName = ({ id }: Pick<VirtualDeviceRecord, 'id'>) => `mender-vdev-${id}`;

export const SERVER_CERTIFICATE_PATH = '/etc/mender/server.crt';

// hasServerCertificate: the server uses a certificate the guest doesn't trust by default (e.g. an
// on-premise server with a private CA); it is provided next to the assets as server.crt
export const buildMenderConf = ({
  hasServerCertificate = false,
  serverUrl,
  tenantToken
}: {
  hasServerCertificate?: boolean;
  serverUrl: string;
  tenantToken: string;
}) => ({
  Servers: [{ ServerURL: serverUrl }],
  TenantToken: tenantToken,
  ...(hasServerCertificate ? { ServerCertificate: SERVER_CERTIFICATE_PATH } : {}),
  DeviceTypeFile: '/var/lib/mender/device_type',
  // the demo intervals (as `mender-setup --demo` sets them), so an onboarding user sees things happen right
  // away. Hosted Mender rate-limits polling this frequent, except for test devices - which devices of
  // free trial tenants are by default (up to 10). Devices that aren't still get deployments quickly: the
  // onboarding asks them to check for updates (via mender-connect) while a deployment is waiting.
  UpdatePollIntervalSeconds: 5,
  InventoryPollIntervalSeconds: 5,
  RetryPollIntervalSeconds: 30
});

// Runs in the guest as root. The guest boots kw-init, not systemd, so this starts D-Bus and the
// daemons the way their systemd units would.
export const buildStartScript = (hostname: string) => `#!/bin/bash
set -u
mkdir -p /var/lib/mender /var/log/mender
install -m 0600 /mnt/vdev/mender.conf /etc/mender/mender.conf
if [ -s /mnt/vdev/server.crt ]; then
  # for mender.conf's ServerCertificate, and the system trust store for other tools talking to the
  # server (e.g. curl in a remote terminal)
  install -m 0644 /mnt/vdev/server.crt ${SERVER_CERTIFICATE_PATH}
  install -m 0644 /mnt/vdev/server.crt /usr/local/share/ca-certificates/mender-server.crt
  update-ca-certificates >/dev/null 2>&1
fi
echo "device_type=${VIRTUAL_DEVICE_TYPE}" > /var/lib/mender/device_type
hostname ${hostname}; echo ${hostname} > /etc/hostname
service dbus status >/dev/null 2>&1 || service dbus start >/dev/null 2>&1
start() { pgrep -f "^$1 daemon" >/dev/null || setsid "$1" daemon >>"/var/log/mender/$1.log" 2>&1 </dev/null & }
start mender-auth; sleep 1; start mender-update; start mender-connect
echo "started (device_type=${VIRTUAL_DEVICE_TYPE})"
`;
