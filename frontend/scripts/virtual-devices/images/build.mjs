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
// Builds the virtual devices' golden disk and demo artifact into $ASSETS_DIR (default ../assets):
//   disks/golden.img  Debian + stock Mender Client, device neutral
//   demo/*            the demo artifact the onboarding uploads for the user
// Each step boots the image in unkernel (Node, host networking) and runs a script from ./steps.
//
// Requirements: Node 24 (run with --experimental-wasm-jspi, see package.json), mender-artifact.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bundledBoot, createImageFromKwsparse, createKernel, directBackend, fetchDistro, nodeFs, openDisk } from 'unkernel/node';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ASSETS_DIR = path.resolve(process.env.ASSETS_DIR ?? path.join(HERE, '../assets'));
const DISKS = path.join(ASSETS_DIR, 'disks');
const DEMO = path.join(ASSETS_DIR, 'demo');

const sh = (command, args, options = {}) => execFileSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], ...options }).toString();
// work next to the output, so the final copies are (sparse preserving) clones, not 4 GiB copies
fs.mkdirSync(ASSETS_DIR, { recursive: true });
const work = fs.mkdtempSync(path.join(ASSETS_DIR, '.work-'));

// boots `disk`, runs steps/<step> as root with the given (writable) host directories mounted, powers off
const runStep = async (disk, step, mounts = {}) => {
  console.log(`\n=== ${path.basename(disk)}: ${step}`);
  const vm = await createKernel({
    distro: await fetchDistro('debian'),
    net: directBackend(),
    disks: [await openDisk(disk)],
    memoryMiB: 1024,
    mounts: Object.fromEntries(Object.entries(mounts).map(([guest, host]) => [guest, { fs: nodeFs(host), readOnly: false }]))
  });
  const { stdout, stderr, exitCode } = await vm.exec('bash', ['-c', fs.readFileSync(path.join(HERE, 'steps', step), 'utf8')], { user: 'root' });
  process.stdout.write(stdout + stderr);
  await vm.sync();
  await vm.exec('poweroff', [], { user: 'root' }).catch(() => {});
  await Promise.race([vm.exited, new Promise(resolve => setTimeout(resolve, 15000))]);
  if (exitCode !== 0) {
    throw new Error(`${step} failed with exit code ${exitCode}`);
  }
};

// replaces `disk` with a densely packed copy of its filesystem (see steps/90-repack.sh)
const repack = async disk => {
  const out = fs.mkdtempSync(path.join(work, 'repack-'));
  const scratch = path.join(work, `scratch-${path.basename(disk)}`);
  fs.copyFileSync(disk, scratch, fs.constants.COPYFILE_FICLONE);
  await runStep(scratch, '90-repack.sh', { '/mnt/out': out });
  // written through the host mount the image lost its holes; a sparse copy brings them back
  sh('dd', [`if=${path.join(out, 'repacked.img')}`, `of=${disk}`, 'bs=1m', 'conv=sparse', 'status=none']);
  fs.rmSync(scratch, { force: true });
};

const writeSingleFileArtifact = ({ name, deviceType, destination, filename, content, output }) => {
  const dir = fs.mkdtempSync(path.join(work, 'artifact-'));
  fs.writeFileSync(path.join(dir, filename), content);
  fs.writeFileSync(path.join(dir, 'dest_dir'), destination);
  fs.writeFileSync(path.join(dir, 'filename'), filename);
  sh(
    'mender-artifact',
    ['write', 'module-image', '-T', 'single-file', '-t', deviceType, '-n', name, '-o', output, '-f', filename, '-f', 'dest_dir', '-f', 'filename'],
    {
      cwd: dir
    }
  );
};

fs.mkdirSync(DISKS, { recursive: true });
fs.mkdirSync(DEMO, { recursive: true });

// --- golden image -----------------------------------------------------------------------------
const unkernelWasm = fs.readFileSync(path.join(HERE, '../node_modules/unkernel/dist/unkernel.wasm'));
const tmpGolden = path.join(work, 'golden.img');
await createImageFromKwsparse(tmpGolden, bundledBoot(await WebAssembly.compile(unkernelWasm)).datadisk);
await runStep(tmpGolden, '10-install-client.sh');
await runStep(tmpGolden, '15-systemctl-shim.sh');
await runStep(tmpGolden, '18-slim.sh');
await runStep(tmpGolden, '20-golden-cleanup.sh');
await repack(tmpGolden);
// a rename (same directory): a copy may lose the holes of the sparse image
fs.renameSync(tmpGolden, path.join(DISKS, 'golden.img'));

// --- demo artifact ------------------------------------------------------------------------------
// for tenants without the default demo artifact (mender-demo-artifact, compatible with docker-client)
writeSingleFileArtifact({
  name: 'vdev-hello-v2',
  deviceType: 'docker-client',
  destination: '/opt/vdev-demo',
  filename: 'hello.txt',
  content: 'Hello from your first Mender deployment!\n',
  output: path.join(DEMO, 'vdev-hello-v2.mender')
});

fs.rmSync(work, { recursive: true, force: true });
console.log(`\nDone: ${ASSETS_DIR}\n${sh('ls', ['-lsh', DISKS, DEMO])}`);
