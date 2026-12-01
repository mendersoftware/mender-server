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
// The virtual device window (/ui/virtual-device.html?device=<id>): boots Debian on unkernel in this
// tab and runs the stock Mender Client and mender-connect against the server this UI belongs to. The device's disk is a copy-on-write overlay of a golden
// image, persisted in IndexedDB, so reloading the window keeps the device (and its key).
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { checkSupport, createKernel, openHttpDisk } from 'unkernel/web';

import {
  VIRTUAL_DEVICE_DISK,
  buildMenderConf,
  buildStartScript,
  getVirtualDevice,
  getVirtualDeviceDiskName,
  getVirtualDeviceEnvironment,
  getVirtualDeviceHostname
} from './config';
import type { DeviceState } from './logs';
import { parseLogLine } from './logs';
import './virtual-device.css';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const LOG_FILES = ['mender-auth', 'mender-update', 'mender-connect'].map(name => `/var/log/mender/${name}.log`);

const setStatus = (state: DeviceState, text: string) => {
  $('status').dataset.state = state;
  $('status').textContent = text;
};

const fail = (message: string) => {
  setStatus('error', 'not started');
  $('message').textContent = message;
  $('message').hidden = false;
};

const makeTerminal = (element: HTMLElement, options: ConstructorParameters<typeof Terminal>[0] = {}) => {
  const terminal = new Terminal({
    convertEol: true,
    fontSize: 12,
    theme: { background: '#ffffff', foreground: '#2a2a2a', cursor: '#1d8faf', selectionBackground: '#bfe3ee' },
    ...options
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(element);
  fit.fit();
  window.addEventListener('resize', () => fit.fit());
  return terminal;
};

const boot = async () => {
  const environment = getVirtualDeviceEnvironment();
  const device = getVirtualDevice(new URLSearchParams(window.location.search).get('device') ?? '');
  if (!environment) {
    return fail('Virtual devices are not configured on this server.');
  }
  if (!device) {
    return fail('Unknown virtual device - please start it from the "Get started" section of the Mender UI.');
  }
  const support = await checkSupport();
  if (!support.ok) {
    return fail(`This browser can't run virtual devices: ${support.problems.join('; ')}`);
  }
  // the device always connects as part of the tenant it was started for
  const { tenantToken } = device;
  document.title = `Virtual device ${device.id}`;
  $('meta').textContent = `id ${device.id} · mac ${device.mac}`;

  const logs = makeTerminal($('logs'), { disableStdin: true });
  const log = (message: string) => logs.writeln(`\x1b[90m${message}\x1b[0m`);
  setStatus('booting', 'booting…');

  // a server certificate the guest has to trust (private CA), if the deployment provides one
  const serverCertificate = await fetch(`${environment.assetsUrl}/server.crt`)
    .then(response => (response.ok ? response.text() : ''))
    .catch(() => '');
  const started = performance.now();
  const vm = await createKernel({
    kernel: `${environment.assetsUrl}/unkernel.wasm`,
    distro: `${environment.assetsUrl}/distros/debian.erofs`,
    disks: [await openHttpDisk(`${environment.assetsUrl}/${VIRTUAL_DEVICE_DISK}`, { name: getVirtualDeviceDiskName(device), log })],
    net: { kind: 'net', mac: device.mac, backend: { kind: 'wisp', servers: [environment.relayUrl] } },
    mounts: {
      '/mnt/vdev': {
        fs: {
          'mender.conf': JSON.stringify(buildMenderConf({ hasServerCertificate: !!serverCertificate, serverUrl: environment.serverUrl, tenantToken }), null, 2),
          ...(serverCertificate ? { 'server.crt': serverCertificate } : {}),
          'start.sh': buildStartScript(getVirtualDeviceHostname(device))
        },
        readOnly: true
      }
    },
    memoryMiB: 1024,
    log,
    onProgress: ({ stage }) => setStatus('booting', `booting: ${stage}`)
  });
  vm.exited.then(({ code, kind }) => {
    $<HTMLButtonElement>('poweroff').disabled = true;
    if (code === 2) {
      // the guest rebooted (e.g. an update asked for it): boot the same device again, as hardware would
      setStatus('booting', 'rebooting…');
      window.location.reload();
      return;
    }
    setStatus('error', `powered off (${kind})`);
  });
  $<HTMLButtonElement>('poweroff').disabled = false;
  $('poweroff').onclick = async () => {
    await vm.sync();
    await vm.exec('poweroff', [], { user: 'root' }).catch(() => {});
  };

  const start = await vm.exec('bash', ['/mnt/vdev/start.sh'], { user: 'root' });
  log(`[vdev] guest up after ${Math.round(performance.now() - started)} ms; ${start.stdout.trim()} ${start.stderr.trim()}`);
  setStatus('pending', 'waiting for authorization (accept the device in Mender)');

  // stream the daemons' logs; derive a coarse device status from them
  const tail = await vm.spawn('tail', ['-n', '+1', '-F', ...LOG_FILES], { pty: false, user: 'root' });
  tail.stderr.cancel();
  const decoder = new TextDecoder();
  let pending = '';
  tail.stdout.pipeTo(
    new WritableStream({
      write(chunk) {
        pending += decoder.decode(chunk, { stream: true });
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        lines.forEach(line => {
          const { isError, isFileHeader, message, status } = parseLogLine(line);
          const color = isError ? '35' : isFileHeader ? '36' : '0';
          logs.writeln(`\x1b[${color}m${message}\x1b[0m`);
          if (status) {
            setStatus(status.state, status.text);
          }
        });
      }
    })
  );

  // an interactive root shell next to the logs
  const shell = makeTerminal($('shell'));
  const pty = await vm.spawn('bash', ['--login'], { user: 'root', cols: shell.cols, rows: shell.rows });
  pty.output.pipeTo(new WritableStream({ write: bytes => shell.write(bytes) }));
  shell.onData(data => pty.write(data));
  shell.onResize(({ cols, rows }) => pty.resize(cols, rows));
  shell.focus();

  // flush the disk overlay to IndexedDB periodically and when the window goes away
  window.setInterval(() => vm.sync().catch(() => {}), 15000);
  window.addEventListener('pagehide', () => vm.sync());
};

boot().catch(error => {
  console.error(error);
  fail(`The virtual device failed to boot: ${error?.message ?? error}`);
});
