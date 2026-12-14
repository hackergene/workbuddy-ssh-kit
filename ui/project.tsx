import { useState } from 'preact/hooks';
import {
  Check,
  Copy,
  FolderSync,
  MessagesSquare,
  Pause,
  RefreshCw,
  Settings2,
  SquareTerminal,
} from 'lucide-preact';
import type { CopyStatus } from '../src/copy.js';
import type { Summary } from '../src/model.js';
import type { ProjectOptions } from '../src/project-settings.js';
import { ApiError, explain } from './bridge.js';
import { ErrorLine, Modal } from './common.js';
import { t } from './i18n.js';

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult(t('copiedShort'));
    } catch {
      setResult(t('copyManual'));
    }
    setTimeout(() => setResult(''), 2200);
  }
  return (
    <button type="button" onClick={copy}>
      {result ? <Check size={14} /> : <Copy size={14} />}
      {result || label}
    </button>
  );
}

const labels = {
  off: ['projectOff', 'projectOffHint'],
  tracked: ['projectTracked', 'projectTrackedHint'],
  project: ['projectDiscover', 'projectDiscoverHint'],
} as const;
const modes = ['off', 'tracked', 'project'] as const;
type SetupProps = {
  w: Summary;
  status: CopyStatus;
  busy: boolean;
  error: string;
  close: () => void;
  save: (options: ProjectOptions) => void;
};

export function ProjectSetup({ w, status, busy, error, close, save }: SetupProps) {
  // A home folder is a useful starting point for browsing. Avoid opting
  // a new project into bulk discovery there by default.
  const broad = /^\/(?:root|(?:home|Users|var\/home)(?:\/[^/]+)?)?\/?$/.test(w.root);
  const [options, change] = useState<ProjectOptions>(
    status.project?.options ?? {
      sync: broad ? 'tracked' : 'project',
      remoteTools: true,
      terminal: false,
      writeBack: false,
    },
  );
  const { sync, remoteTools, writeBack, terminal } = options;
  const canWrite = w.mode !== 'read' && remoteTools && sync !== 'off';
  const mac = status.ready ? !!status.project?.shellInit : navigator.platform.startsWith('Mac');
  const controls = [
    ['remoteTools', 'projectTasks', true, 'projectTasksHint'],
    ['writeBack', 'projectWrite', canWrite, canWrite ? 'projectWriteHint' : 'projectWriteDisabled'],
    [
      'terminal',
      'projectAuto',
      w.mode === 'shell' && mac,
      w.mode !== 'shell' ? 'projectAutoDisabled' : mac ? 'projectAutoHint' : 'projectPlatform',
    ],
  ] as const;
  const update = (patch: Partial<ProjectOptions>) => {
    const next = { ...options, ...patch };
    if (!next.remoteTools || next.sync === 'off') next.writeBack = false;
    change(next);
  };
  return (
    <Modal
      title={t(status.ready ? 'projectSettings' : 'projectNew')}
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        class="form project-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) save(options);
        }}
      >
        <div class="copy-target">
          <FolderSync size={16} />
          <strong>{w.host}</strong>
          <code>{w.root}</code>
        </div>
        <fieldset disabled={busy}>
          <legend>{t('projectScope')}</legend>
          <div class="project-modes">
            {modes.map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={mode === sync}
                onClick={() => update({ sync: mode })}
              >
                {t(labels[mode][0])}
              </button>
            ))}
          </div>
          <p>{t(labels[sync][1])}</p>
          {broad && sync !== 'off' && <small class="project-caution">{t('projectBroad')}</small>}
        </fieldset>
        <div class="project-controls">
          {controls.map(([key, label, enabled, hint]) => (
            <label key={key} class={'project-option' + (!enabled ? ' disabled' : '')}>
              <input
                type="checkbox"
                aria-label={t(label)}
                checked={options[key]}
                disabled={busy || !enabled}
                onChange={(e) => update({ [key]: e.currentTarget.checked })}
              />
              <span>
                <strong>{t(label)}</strong>
                <small class={key === 'writeBack' && writeBack ? 'project-caution' : ''}>
                  {t(hint)}
                </small>
              </span>
            </label>
          ))}
        </div>
        {terminal && <small class="project-caution">{t('projectAutoSteps')}</small>}
        {error && <ErrorLine message={error} />}
        <div class="copy-actions">
          <button type="button" disabled={busy} onClick={close}>
            {t('cancel')}
          </button>
          <button type="submit" class="primary" disabled={busy}>
            {busy && <RefreshCw class="spin" size={13} />}
            {t(status.ready ? 'projectSave' : 'projectConfirm')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

type Project = NonNullable<CopyStatus['project']>;
export function ProjectOverview({
  project,
  busy,
  setup,
  refresh,
  stop,
}: {
  project: Project;
  busy: boolean;
  setup: () => void;
  refresh: () => void;
  stop: () => void;
}) {
  const { options, report } = project;
  const active = options.sync !== 'off';
  return (
    <div class="copy-block project-overview">
      <div class="copy-line">
        <strong>
          <MessagesSquare size={16} />
          {t(options.remoteTools ? 'projectRouting' : 'projectNoRouting')}
        </strong>
        <div class="copy-actions">
          {active && (
            <button disabled={busy} onClick={refresh}>
              <RefreshCw size={14} class={busy ? 'spin' : ''} />
              {t('projectRefresh')}
            </button>
          )}
          <button disabled={busy} onClick={setup}>
            <Settings2 size={14} />
            {t('projectSettings')}
          </button>
        </div>
      </div>
      <div class="copy-line">
        <div class="project-flags">
          <span>
            <FolderSync size={14} />
            {t(labels[options.sync][0])}
          </span>
          {active && (
            <span class={options.writeBack ? 'project-caution' : ''}>
              {t(options.writeBack ? 'projectTwoWay' : 'projectDown')}
            </span>
          )}
          {options.terminal && (
            <span>
              <SquareTerminal size={14} />
              {t('projectAuto')}
            </span>
          )}
        </div>
        {active && (
          <button class="link" disabled={busy} onClick={stop}>
            <Pause size={13} />
            {t('projectStop')}
          </button>
        )}
      </div>
      {!project.rulesMatch && <ErrorLine message={t('projectRules')} />}
      {active && (
        <>
          {report && (
            <div class="project-stats">
              <span>{t('projectChecked', new Date(report.checkedAt).toLocaleTimeString())}</span>
              <span>{t('projectPulled', report.pulled)}</span>
              {options.writeBack && <span>{t('projectPushed', report.pushed)}</span>}
              {report.skipped > 0 && <span>{t('projectSkipped', report.skipped)}</span>}
              {report.missing > 0 && (
                <span class="project-caution">{t('projectMissing', report.missing)}</span>
              )}
              {report.blocked > 0 && (
                <span class="project-caution">{t('projectBlocked', report.blocked)}</span>
              )}
              {report.conflicts > 0 && (
                <span class="project-caution">
                  {t('copyConflict')} · {report.conflicts}
                </span>
              )}
            </div>
          )}
          {report?.error && project.rulesMatch && (
            <ErrorLine message={explain(new ApiError(report.error.code, report.error.message))} />
          )}
          {report?.truncated && <small class="project-caution">{t('projectPartial')}</small>}
          <small>{t('projectPoll')}</small>
        </>
      )}
    </div>
  );
}

export function ProjectLinks({ project, id }: { project: Project; id: string }) {
  return (
    <>
      <div class="copy-line">
        <small>{t('copyPin', id)}</small>
        <CopyButton label={t('projectVerify')} value={t('projectPrompt', id)} />
      </div>
      {project.options.terminal && project.shellInit && (
        <details class="project-guide" open>
          <summary>
            <SquareTerminal size={14} />
            {t('projectAutoGuide')}
          </summary>
          <p>{t('projectAutoSteps')}</p>
          <pre tabIndex={0}>{project.shellInit}</pre>
          <CopyButton label={t('projectCopySnippet')} value={project.shellInit} />
        </details>
      )}
      <details class="project-guide">
        <summary>{t('projectConnector')}</summary>
        <p>{t('projectConnectorHint')}</p>
        <pre tabIndex={0}>{project.connector}</pre>
        <CopyButton label={t('projectCopyConnector')} value={project.connector} />
      </details>
    </>
  );
}
