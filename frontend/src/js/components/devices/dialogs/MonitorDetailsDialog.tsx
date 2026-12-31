// Copyright 2021 Northern.tech AS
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
import type { ComponentType, Ref } from 'react';
import { useEffect, useRef } from 'react';

import { Button, DialogActions, DialogContent, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { makeStyles } from 'tss-react/mui';

import { Code } from '@northern.tech/common-ui/CopyCode';
import { BaseDialog } from '@northern.tech/common-ui/dialogs/BaseDialog';
import type { Alert, AlertDetails, LineDescriptor } from '@northern.tech/types/MenderTypes';
import copy from 'copy-to-clipboard';

const useStyles = makeStyles()(theme => ({
  container: {
    position: 'relative',
    maxHeight: 400,
    overflowY: 'auto',
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: theme.shape.borderRadius,
    '& code': { padding: theme.spacing(0.5, 1.5) }
  },
  row: {
    display: 'flex',
    borderInlineStart: '3px solid transparent'
  },
  matchRow: {
    backgroundColor: alpha(theme.palette.error.main, 0.1),
    borderInlineStart: `3px solid ${theme.palette.error.main}`,
    '& code': { color: theme.palette.error.main, fontWeight: 500 }
  },
  gutter: {
    flexShrink: 0,
    minWidth: 52,
    textAlign: 'right',
    userSelect: 'none',
    color: theme.palette.text.disabled,
    borderInlineEnd: `1px solid ${theme.palette.divider}`
  },
  content: {
    color: theme.palette.text.secondary,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-all'
  }
}));

const getLogLines = ({ lines_before = [], lines_after = [], line_matching }: AlertDetails) =>
  [...lines_before, line_matching, ...lines_after].filter(line => !!line);

interface LogRowProps {
  isMatch: boolean;
  line: LineDescriptor;
  ref?: Ref<HTMLDivElement>;
}

const LogRow = ({ line, isMatch, ref }: LogRowProps) => {
  const { classes } = useStyles();
  const { line_number, data } = line;
  return (
    <div ref={ref} className={`${classes.row} ${isMatch ? classes.matchRow : ''}`}>
      {line_number !== undefined && (
        <Typography component="code" variant="code2" className={classes.gutter}>
          {line_number}
        </Typography>
      )}
      <Typography component="code" variant="code2" className={classes.content}>
        {data}
      </Typography>
    </div>
  );
};

const LogContent = (details: AlertDetails) => {
  const { classes } = useStyles();
  const containerRef = useRef<HTMLDivElement>(null);
  const matchRef = useRef<HTMLDivElement>(null);
  const rows = getLogLines(details);

  //scroll matching line into view
  useEffect(() => {
    const container = containerRef.current;
    const match = matchRef.current;
    if (container && match) {
      container.scrollTop = match.offsetTop - (container.clientHeight - match.clientHeight) / 2;
    }
  }, []);

  return (
    <div ref={containerRef} className={classes.container}>
      {rows.map(line => {
        const isMatch = line.line_number === details.line_matching?.line_number;
        return <LogRow key={line.line_number} ref={isMatch ? matchRef : undefined} line={line} isMatch={isMatch} />;
      })}
    </div>
  );
};

const DescriptionContent = ({ description }: AlertDetails) => <Code>{description}</Code>;

const detailTypes: Record<'description' | 'log', { component: ComponentType<AlertDetails>; title: string }> = {
  log: {
    component: LogContent,
    title: 'Log excerpt'
  },
  description: {
    component: DescriptionContent,
    title: 'Details'
  }
};

const exportLog = (name: string, lines: LineDescriptor[]) => {
  const max = lines.reduce((accu, item) => Math.max(accu, item.line_number), 0);
  const length = `${max}`.length;
  const logData = lines
    .reduce<string[]>((accu, item) => {
      const paddedLineNumber = `${item.line_number}`.padStart(length, '0');
      accu.push(`${paddedLineNumber}   ${item.data}`);
      return accu;
    }, [])
    .join('\n');
  const uriContent = `data:application/octet-stream,${encodeURIComponent(logData)}`;
  window.open(uriContent, `Mender-Monitor-${name.replace(/ /g, '_')}.log`);
};

interface MonitorDetailsDialogProps {
  alert: Alert | null;
  onClose: () => void;
}

export const MonitorDetailsDialog = ({ alert, onClose }: MonitorDetailsDialogProps) => {
  const name = alert?.name ?? '';
  const details = alert?.subject.details ?? {};
  const { description = '' } = details;

  const lines = getLogLines(details);

  const { component: Component, title } = lines.length ? detailTypes.log : detailTypes.description;
  return (
    <BaseDialog open={!!alert} title={`${title} for ${name}`} maxWidth="md" onClose={onClose}>
      <DialogContent style={{ minWidth: 600 }}>
        <Component {...details} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        {!lines.length && !!description && (
          <Button variant="contained" onClick={() => copy(description)}>
            Copy to clipboard
          </Button>
        )}
        {!!lines.length && (
          <Button variant="contained" onClick={() => exportLog(name, lines)}>
            Export log
          </Button>
        )}
      </DialogActions>
    </BaseDialog>
  );
};

export default MonitorDetailsDialog;
