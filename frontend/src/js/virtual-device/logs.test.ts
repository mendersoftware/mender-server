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
import { describe, expect, it } from 'vitest';

import { parseLogLine } from './logs';

describe('parseLogLine', () => {
  it('extracts messages and severity from mender-auth/-update records', () => {
    expect(
      parseLogLine(
        `record_id=9 severity=error time="2026-Nov-24 22:51:20.476401" name="Global" msg="Failed to fetch new token: Authentication error: No more servers to try for authentication" `
      )
    ).toEqual({ isError: true, isFileHeader: false, message: 'Failed to fetch new token: Authentication error: No more servers to try for authentication' });
  });

  it('extracts messages from mender-connect lines', () => {
    expect(parseLogLine('time="2026-11-24T22:51:18Z" level=info msg="Loaded configuration file: /etc/mender/mender-connect.conf"')).toEqual({
      isError: false,
      isFileHeader: false,
      message: 'Loaded configuration file: /etc/mender/mender-connect.conf'
    });
  });

  it('recognizes tail headers and plain lines', () => {
    expect(parseLogLine('==> /var/log/mender/mender-auth.log <==')).toMatchObject({ isFileHeader: true, message: '==> /var/log/mender/mender-auth.log <==' });
    expect(parseLogLine('using interface /sys/class/net/eth0')).toMatchObject({ isError: false, message: 'using interface /sys/class/net/eth0' });
  });

  it('derives the device status', () => {
    expect(parseLogLine(`severity=info msg="Successfully received new authorization data from server 'https://hosted.mender.io'"`).status).toEqual({
      state: 'authorized',
      text: 'authorized'
    });
    expect(parseLogLine('severity=info msg="Deployment with ID 3c6fd039-e198 started."').status?.text).toEqual('installing update…');
    expect(parseLogLine('severity=info msg="Deployment with ID 3c6fd039-e198 finished with status: Success"').status?.text).toEqual('last deployment: Success');
    expect(parseLogLine('severity=info msg="No update available"').status).toBeUndefined();
  });
});
