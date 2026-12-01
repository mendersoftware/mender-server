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
import { useState } from 'react';
import { Link as RouterLink } from 'react-router';

import { Close as CloseIcon, ExpandLess as ExpandLessIcon, ExpandMore as ExpandMoreIcon } from '@mui/icons-material';
import { Box, CircularProgress, IconButton, LinearProgress, Link, Paper, Tooltip, Typography } from '@mui/material';
import { makeStyles } from 'tss-react/mui';

import { compactMilestoneIds, compactSteps } from './compactSteps';
import type { Progress } from './progress';
import { countDone } from './progress';
import { useGetStartedSetup } from './setup';
import { useStepActions } from './stepActions';
import { useGetStartedProgress } from './useGetStartedProgress';

const DISMISSED_KEY = 'vdev:get-started-dismissed';
const COLLAPSED_KEY = 'vdev:get-started-collapsed';

const useStyles = makeStyles()(theme => ({
  // anchored bottom right like the feedback dialog, but not modal: it sits below drawers and dialogs (e.g.
  // the device details a step leads to), which cover it while open, and the page stays usable
  root: { position: 'fixed', bottom: 0, right: 0, width: 360, zIndex: theme.zIndex.speedDial },
  ring: { display: 'inline-flex' },
  ringLabel: { inset: 0 },
  headerText: { flexGrow: 1, minWidth: 0 },
  segments: { display: 'grid', gap: theme.spacing(0.5) },
  segment: { height: 6, borderRadius: 3, backgroundColor: theme.palette.action.disabledBackground },
  segmentDone: { backgroundColor: theme.palette.primary.main },
  segmentActive: { backgroundColor: theme.palette.secondary.main }
}));

const ProgressRing = ({ done, total }: { done: number; total: number }) => {
  const { classes } = useStyles();
  return (
    <div className={`relative ${classes.ring}`}>
      <CircularProgress variant="determinate" value={100} size={40} thickness={4} sx={{ color: 'action.disabledBackground', position: 'absolute' }} />
      <CircularProgress variant="determinate" value={(done / total) * 100} size={40} thickness={4} aria-label={`${done} of ${total} steps done`} />
      <div className={`absolute flexbox centered ${classes.ringLabel}`}>
        <Typography variant="caption" sx={{ fontWeight: 'bold' }}>{`${done}/${total}`}</Typography>
      </div>
    </div>
  );
};

const StepSegments = ({ progress }: { progress: Progress }) => {
  const { classes } = useStyles();
  const activeIndex = progress.milestones.findIndex(({ done }) => !done);
  return (
    <div className={classes.segments} style={{ gridTemplateColumns: `repeat(${progress.milestones.length}, 1fr)` }}>
      {compactSteps.map(({ id, title }, index) => (
        <Tooltip key={id} title={title} placement="top" arrow>
          <div className={`${classes.segment} ${progress.milestones[index].done ? classes.segmentDone : index === activeIndex ? classes.segmentActive : ''}`} />
        </Tooltip>
      ))}
    </div>
  );
};

// A floating "Get started" panel shown on all pages: a progress ring with the next step when
// collapsed, the step bar and the next action when expanded.
export const GetStartedDialog = () => {
  const { classes } = useStyles();
  const { tenant, tenantReady } = useGetStartedSetup();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED_KEY) === 'true');
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === 'true');
  // polls until all steps are done (or the panel is dismissed)
  const { demoRelease, progress } = useGetStartedProgress(!dismissed, compactMilestoneIds);
  const { context, error } = useStepActions(progress, { demoRelease, tenant, tenantReady });
  const done = countDone(progress);
  const total = progress.milestones.length;
  const active = compactSteps.find((_, index) => !progress.milestones[index].done);

  if (dismissed) {
    return null;
  }
  const onToggleCollapsed = () => {
    localStorage.setItem(COLLAPSED_KEY, `${!collapsed}`);
    setCollapsed(!collapsed);
  };
  const onDismiss = () => {
    localStorage.setItem(DISMISSED_KEY, 'true');
    setDismissed(true);
  };
  return (
    <Paper className={`margin-medium ${classes.root}`} elevation={8} role="region" aria-labelledby="get-started-title">
      <div className="flexbox align-items-center gap-small padding-small">
        <ProgressRing done={done} total={total} />
        <div className={classes.headerText}>
          <Typography id="get-started-title" variant="subtitle2">
            Get started
          </Typography>
          <Typography variant="body2" color="text.secondary" noWrap>
            {active ? `Next: ${active.title}` : 'All done!'}
          </Typography>
        </div>
        <IconButton size="small" aria-label={collapsed ? 'expand' : 'collapse'} onClick={onToggleCollapsed}>
          {collapsed ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
        </IconButton>
        <IconButton size="small" aria-label="dismiss" onClick={onDismiss}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </div>
      {!collapsed && (
        <div className="flexbox column gap-small padding-small padding-top-none">
          <StepSegments progress={progress} />
          {active ? (
            <div className="flexbox column align-items-start gap-x-small">
              <Typography variant="subtitle2">{active.title}</Typography>
              {active.action(context)}
            </div>
          ) : (
            <Typography variant="body2">You&apos;ve seen the essentials - next, connect your own hardware.</Typography>
          )}
          {context.working && <LinearProgress />}
          {error && (
            <Typography variant="caption" color="error">
              {error}
            </Typography>
          )}
          <Box>
            <Link component={RouterLink} to="/get-started" variant="caption">
              All steps & details
            </Link>
          </Box>
        </div>
      )}
    </Paper>
  );
};

export default GetStartedDialog;
