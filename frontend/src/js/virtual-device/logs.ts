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

export type DeviceState = 'idle' | 'booting' | 'pending' | 'authorized' | 'error';

export interface LogLine {
  isError: boolean;
  isFileHeader: boolean;
  message: string;
  // a status change this line implies, if any
  status?: { state: DeviceState; text: string };
}

// Parses a line of the Mender daemons' logs (mender-auth/-update log "msg=..." records,
// mender-connect logrus lines, or tail's "==> file <==" headers).
export const parseLogLine = (line: string): LogLine => {
  const message = /msg="((?:[^"\\]|\\.)*)"/.exec(line)?.[1] ?? line;
  const severity = /(?:severity|level)=(\w+)/.exec(line)?.[1] ?? '';
  const result: LogLine = { isError: /error|fatal/.test(severity), isFileHeader: line.startsWith('==>'), message };
  if (/Successfully received new authorization data/.test(line)) {
    result.status = { state: 'authorized', text: 'authorized' };
  } else if (/Deployment with ID \S+ started/.test(line)) {
    result.status = { state: 'authorized', text: 'installing update…' };
  } else {
    const finished = /Deployment with ID \S+ finished with status: (\w+)/.exec(line);
    if (finished) {
      result.status = { state: 'authorized', text: `last deployment: ${finished[1]}` };
    }
  }
  return result;
};
