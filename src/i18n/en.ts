import { enAnalysis } from './locales/en/analysis';
import { enCommon } from './locales/en/common';
import { enElectronic } from './locales/en/electronic';
import { enModals } from './locales/en/modals';
import { enProject } from './locales/en/project';
import { enRuntime } from './locales/en/runtime';
import { enViewer } from './locales/en/viewer';

export const en = {
  ...enCommon,
  ...enViewer,
  ...enAnalysis,
  ...enElectronic,
  ...enProject,
  ...enModals,
  ...enRuntime,
} as const;
