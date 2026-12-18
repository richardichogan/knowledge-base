import React from 'react';
import { Close, Idea, Notebook, View } from '@carbon/icons-react';
import { ComposerControl } from './ComposerControl';
import { PERSONAS, getPersona } from './personas';
import { ProjectOptions, type ProjectPickerItem } from '../ProjectOptions';
import { COMPOSER_ACTIONS, COMPOSER_ACTION_LABELS, type ComposerAction } from '../../chat/composerIntent';
import type { AthenaPersona } from '../../types';
import type { Skill } from '../../types/skills';
import type { AthenaPageContext } from '../../context/AthenaContext';

interface ChatComposerChipsProps {
  persona: AthenaPersona;
  onPersonaChange: (next: AthenaPersona) => void;
  skills: readonly Skill[] | undefined;
  selectedSkillId: string | null;
  skillDisabled: boolean;
  onSkillChange: (id: string | null) => void;
  /** The page context shown as a chip, or undefined when none is in use. */
  context: AthenaPageContext | undefined;
  onDismissContext: () => void;
  effectiveAction: ComposerAction | undefined;
  actionInferred: boolean;
  onActionOverride: (next: ComposerAction | 'none') => void;
  showProject: boolean;
  projectId: string;
  projectName: string;
  projectInferred: boolean;
  projectOptions: readonly ProjectPickerItem[];
  onProjectChange: (projectId: string) => void;
}

export const ChatComposerChips: React.FC<ChatComposerChipsProps> = ({
  persona, onPersonaChange, skills, selectedSkillId, skillDisabled, onSkillChange, context, onDismissContext,
  effectiveAction, actionInferred, onActionOverride, showProject, projectId, projectName, projectInferred,
  projectOptions, onProjectChange,
}) => {
  const activePersona = getPersona(persona);
  const PersonaChipIcon = activePersona.Icon;
  const selectedSkill = skills?.find(skill => skill.id === selectedSkillId);
  return (
    <div className="kh-composer-chips">
      <ComposerControl label={`Persona: ${activePersona.label}`} icon={<PersonaChipIcon size={16} />} active={persona !== 'general'}>
      <div className="kh-composer-chip kh-composer-chip--persona" title={`Persona: ${activePersona.description}`}>
        <PersonaChipIcon size={14} className="kh-composer-chip__icon" />
        <span className="kh-composer-chip__value">{activePersona.label}</span>
        <select
          className="kh-composer-chip__select"
          aria-label="Athena persona"
          value={persona}
          onChange={(event) => { onPersonaChange(event.target.value as AthenaPersona); }}
        >
          {PERSONAS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </div>
      </ComposerControl>
      <ComposerControl label={`Skill: ${selectedSkill?.config.name ?? (selectedSkillId ? selectedSkillId : 'Automatic')}`} icon={<Idea size={16} />} active={selectedSkillId !== null}>
        <div className="kh-composer-chip kh-composer-chip--persona">
          <Idea size={14} className="kh-composer-chip__icon" />
          <span className="kh-composer-chip__value">{selectedSkill?.config.name ?? (selectedSkillId ? selectedSkillId : 'Automatic skill')}</span>
          <select className="kh-composer-chip__select" aria-label="Athena skill" value={selectedSkillId ?? ''} disabled={skillDisabled}
            onChange={event => { onSkillChange(event.target.value || null); }}>
            <option value="">Automatic</option>
            {skills?.filter(skill => skill.status === 'active').map(skill => <option key={skill.id} value={skill.id}>{skill.config.name}</option>)}
          </select>
        </div>
      </ComposerControl>
      {context !== undefined && (
        <ComposerControl label={`Context: ${context.title}`} icon={<View size={16} />} active>
        <div className="kh-composer-chip kh-composer-chip--context">
          <View size={14} className="kh-composer-chip__icon" />
          <span className="kh-composer-chip__value" title={context.title}>
            Viewing: {context.title}
          </span>
          {context.type !== 'daily reflection' && (
            <button
              type="button"
              className="kh-composer-chip__remove"
              aria-label="Stop using this page as context"
              onClick={onDismissContext}
            >
              <Close size={12} />
            </button>
          )}
        </div>
        </ComposerControl>
      )}

      <ComposerControl label={`Action: ${effectiveAction ? COMPOSER_ACTION_LABELS[effectiveAction] : 'Any action'}`}
        icon={<Idea size={16} />} active={effectiveAction !== undefined}>
      <div className={`kh-composer-chip kh-composer-chip--action${effectiveAction === undefined ? ' kh-composer-chip--empty' : ''}${actionInferred ? ' kh-composer-chip--inferred' : ''}`}
        title={`Action for this message. Shortcut: start your message with ${COMPOSER_ACTIONS.map((a) => `/${a}`).join(', ')}`}
      >
        <Idea size={14} className="kh-composer-chip__icon" />
        <span className="kh-composer-chip__value">
          {effectiveAction !== undefined
            ? COMPOSER_ACTION_LABELS[effectiveAction]
            : 'Any action'}
          {actionInferred && <span className="kh-composer-chip__hint">suggested</span>}
        </span>
        <select
          className="kh-composer-chip__select"
          aria-label="Action for this message"
          value={effectiveAction ?? ''}
          onChange={(event) => {
            const next = event.target.value;
            onActionOverride(next === '' ? 'none' : (next as ComposerAction));
          }}
        >
          <option value="">Any action</option>
          {COMPOSER_ACTIONS.map((action) => (
            <option key={action} value={action}>{COMPOSER_ACTION_LABELS[action]}</option>
          ))}
        </select>
        {effectiveAction !== undefined && (
          <button
            type="button"
            className="kh-composer-chip__remove"
            aria-label="Clear action"
            onClick={() => { onActionOverride('none'); }}
          >
            <Close size={12} />
          </button>
        )}
      </div>
      </ComposerControl>

      {showProject && (
      <ComposerControl label={`Workstream: ${projectName || 'No workstream'}`} icon={<Notebook size={16} />} active={projectId !== ''}>
      <div title="Workstream to ground this chat in. Shortcut: type @project anywhere in your message" className={`kh-composer-chip kh-composer-chip--project${projectId === '' ? ' kh-composer-chip--empty' : ''}${projectInferred ? ' kh-composer-chip--inferred' : ''}`}>
        <Notebook size={14} className="kh-composer-chip__icon" />
        <span className="kh-composer-chip__value">
          {projectId !== '' ? projectName : 'No workstream'}
          {projectInferred && <span className="kh-composer-chip__hint">suggested</span>}
        </span>
        <select
          className="kh-composer-chip__select"
          aria-label="Conversation workstream"
          value={projectId}
          onChange={(event) => { onProjectChange(event.target.value); }}
        >
          <option value="">No workstream</option>
          <ProjectOptions projects={projectOptions} selected={projectId} />
        </select>
        {projectId !== '' && (
          <button
            type="button"
            className="kh-composer-chip__remove"
            aria-label="Clear workstream grounding"
            onClick={() => { onProjectChange(''); }}
          >
            <Close size={12} />
          </button>
        )}
      </div>
      </ComposerControl>
      )}

    </div>
  );
};
