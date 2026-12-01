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
import { beforeEach, describe, expect, it } from 'vitest';

import {
  buildMenderConf,
  buildStartScript,
  createVirtualDevice,
  generateMac,
  getVirtualDevice,
  getVirtualDeviceEnvironment,
  getVirtualDeviceWindowUrl,
  listVirtualDevices
} from './config';
import { MemoryStorage } from './memoryStorage';

describe('virtual device config', () => {
  let storage: MemoryStorage;
  beforeEach(() => {
    storage = new MemoryStorage();
  });

  it('only accepts a complete environment with absolute urls', () => {
    expect(getVirtualDeviceEnvironment(undefined)).toBeUndefined();
    expect(getVirtualDeviceEnvironment({ assetsUrl: '', relayUrl: '' })).toBeUndefined();
    expect(getVirtualDeviceEnvironment({ assetsUrl: '$VIRTUAL_DEVICE_ASSETS_URL', relayUrl: 'wss://relay.example/' })).toBeUndefined();
    expect(getVirtualDeviceEnvironment({ assetsUrl: 'https://assets.example/vdev/', relayUrl: 'http://relay.example/' })).toBeUndefined();
    expect(getVirtualDeviceEnvironment({ assetsUrl: 'https://assets.example/vdev/', relayUrl: 'wss://relay.example/wisp/' })).toEqual({
      assetsUrl: 'https://assets.example/vdev',
      relayUrl: 'wss://relay.example/wisp/',
      serverUrl: window.location.origin
    });
    expect(
      getVirtualDeviceEnvironment({ assetsUrl: 'https://assets.example', relayUrl: 'wss://relay.example', serverUrl: 'https://staging.hosted.mender.io/' })
    ).toMatchObject({ serverUrl: 'https://staging.hosted.mender.io' });
    expect(getVirtualDeviceEnvironment({ assetsUrl: 'https://assets.example', relayUrl: 'wss://relay.example', serverUrl: '$X' })).toMatchObject({
      serverUrl: window.location.origin
    });
  });

  it('generates locally administered unicast macs', () => {
    const mac = generateMac();
    expect(mac).toMatch(/^02(:[0-9a-f]{2}){5}$/);
    expect(generateMac()).not.toEqual(mac);
  });

  it('keeps a registry of devices', () => {
    expect(listVirtualDevices('tenant-a', storage)).toEqual([]);
    const first = createVirtualDevice({ id: 'tenant-a', token: 'token-a' }, storage);
    const second = createVirtualDevice({ id: 'tenant-a', token: 'token-a' }, storage);
    expect(listVirtualDevices('tenant-a', storage)).toEqual([first, second]);
    expect(getVirtualDevice(second.id, storage)).toEqual(second);
    expect(second.mac).not.toEqual(first.mac);
    expect(getVirtualDeviceWindowUrl(second)).toEqual(`/ui/virtual-device.html?device=${second.id}`);
  });

  it('survives a corrupted registry', () => {
    storage.setItem('vdev:devices', '{nope');
    expect(listVirtualDevices('', storage)).toEqual([]);
    storage.setItem('vdev:devices', '{"a":1}');
    expect(listVirtualDevices('', storage)).toEqual([]);
  });

  it('keeps every device with the tenant it was started for', () => {
    const own = createVirtualDevice({ id: 'tenant-a', token: 'token-a' }, storage);
    const other = createVirtualDevice({ id: 'tenant-b', token: 'token-b' }, storage);
    expect(own).toMatchObject({ tenantId: 'tenant-a', tenantToken: 'token-a' });
    expect(listVirtualDevices('tenant-a', storage)).toEqual([own]);
    expect(listVirtualDevices('tenant-b', storage)).toEqual([other]);
    // the device window finds a device whichever tenant it belongs to
    expect(getVirtualDevice(other.id, storage)).toEqual(other);
  });

  it('builds the client configuration', () => {
    expect(buildMenderConf({ serverUrl: 'https://hosted.mender.io', tenantToken: 'token' })).toEqual({
      Servers: [{ ServerURL: 'https://hosted.mender.io' }],
      TenantToken: 'token',
      DeviceTypeFile: '/var/lib/mender/device_type',
      UpdatePollIntervalSeconds: 5,
      InventoryPollIntervalSeconds: 5,
      RetryPollIntervalSeconds: 30
    });
  });

  it('trusts a provided server certificate', () => {
    expect(buildMenderConf({ hasServerCertificate: true, serverUrl: 'https://docker.mender.io', tenantToken: '' })).toMatchObject({
      ServerCertificate: '/etc/mender/server.crt'
    });
    const script = buildStartScript('vdev-1');
    expect(script).toContain('install -m 0644 /mnt/vdev/server.crt /etc/mender/server.crt');
    expect(script).toContain('install -m 0644 /mnt/vdev/server.crt /usr/local/share/ca-certificates/mender-server.crt');
    expect(script).toContain('update-ca-certificates');
  });

  it('builds a start script that configures the device and starts the daemons', () => {
    const script = buildStartScript('vdev-1234');
    expect(script).toContain('install -m 0600 /mnt/vdev/mender.conf /etc/mender/mender.conf');
    expect(script).toContain('echo "device_type=docker-client" > /var/lib/mender/device_type');
    expect(script).toContain('hostname vdev-1234');
    expect(script).toContain('start mender-auth; sleep 1; start mender-update; start mender-connect');
  });
});
