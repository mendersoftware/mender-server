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
import { useState } from 'react';

// material ui
import { Button, DialogActions, DialogContent, FormControlLabel, FormHelperText, Radio, RadioGroup } from '@mui/material';

import { Link } from '@northern.tech/common-ui/Link';
import { BaseDialog } from '@northern.tech/common-ui/dialogs/BaseDialog';
import FileUpload from '@northern.tech/common-ui/forms/FileUpload';
import type { ManagementApiConfiguration } from '@northern.tech/types/MenderTypes';

interface ConfigImportDialogProps {
  onCancel: () => void;
  onSubmit: (selection: { config: ManagementApiConfiguration | null; importType: string }) => void;
}

export const ConfigImportDialog = ({ onCancel, onSubmit }: ConfigImportDialogProps) => {
  const [config, setConfig] = useState<ManagementApiConfiguration | null>(null);
  const [errorText, setErrorText] = useState<string>();
  const [importType, setImportType] = useState('default');
  const [isSubmitDisabled, setIsSubmitDisabled] = useState(false);

  const onHandleSubmit = () => {
    onSubmit({ importType, config });
  };

  const onFileChange = (file?: string) => {
    let importedConfig: ManagementApiConfiguration | null = null;
    let error = '';
    if (file !== undefined) {
      try {
        importedConfig = JSON.parse(file);
      } catch {
        error = 'Could not parse the selected file, please ensure the validity of the JSON structure.';
      }
    }
    setErrorText(error);
    setConfig(importedConfig);
    setIsSubmitDisabled(importType === 'file' && !importedConfig);
  };

  return (
    <BaseDialog open title="Import configuration" onClose={onCancel}>
      <DialogContent className="margin-small" style={{ overflow: 'hidden' }}>
        <RadioGroup
          value={importType}
          onChange={e => {
            setErrorText('');
            setIsSubmitDisabled(e.target.value === 'file' && !config);
            setImportType(e.target.value);
          }}
        >
          <FormControlLabel
            control={<Radio size="small" value="default" />}
            name="default"
            label="Import the current default configuration"
            style={{ marginTop: 0 }}
          />
          <div className="margin margin-left-small">or</div>
          <FormControlLabel
            control={<Radio size="small" value="file" />}
            name="file"
            label={
              <FileUpload
                placeholder={
                  <>
                    Drag & drop or <Link>select a JSON file</Link> to import configuration data
                  </>
                }
                onFileChange={onFileChange}
              />
            }
            style={{ marginTop: 0 }}
          />
          {errorText && <FormHelperText>{errorText}</FormHelperText>}
        </RadioGroup>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" disabled={isSubmitDisabled} onClick={onHandleSubmit} style={{ marginLeft: 10 }}>
          Import
        </Button>
      </DialogActions>
    </BaseDialog>
  );
};

export default ConfigImportDialog;
