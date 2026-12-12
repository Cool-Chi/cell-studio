import type { en } from './en';
import { zhTWAnalysis } from './locales/zh-TW/analysis';
import { zhTWCommon } from './locales/zh-TW/common';
import { zhTWElectronic } from './locales/zh-TW/electronic';
import { zhTWModals } from './locales/zh-TW/modals';
import { zhTWProject } from './locales/zh-TW/project';
import { zhTWRuntime } from './locales/zh-TW/runtime';
import { zhTWViewer } from './locales/zh-TW/viewer';

export const zhTW = {
  ...zhTWCommon,
  ...zhTWViewer,
  ...zhTWAnalysis,
  ...zhTWElectronic,
  ...zhTWProject,
  ...zhTWModals,
  ...zhTWRuntime,
} as const satisfies Record<keyof typeof en, string>;
