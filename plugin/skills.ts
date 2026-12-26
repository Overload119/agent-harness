import { STANDING_INSTRUCTIONS } from '../src/plugin/instructions';
import { PLUGIN_SKILLS } from '../src/plugin/skills';

type SkillKey = `skill-${string}`;
const toggle = (label: string) => ({ type: 'boolean', label, default: true }) as const;

export const skillSettings = {
  skills: toggle('Enable bundled skills'),
  ...(Object.fromEntries(PLUGIN_SKILLS.map((name) => [`skill-${name}`, toggle(`Skill: ${name}`)])) as Record<
    SkillKey,
    ReturnType<typeof toggle>
  >),
};

export function selectSkills(settings: Record<SkillKey | 'skills' | 'standingInstructions', boolean>) {
  const skills = PLUGIN_SKILLS.filter((name) => settings.skills && settings[`skill-${name}`]);
  if (!settings.standingInstructions) return { skills, instructions: '' };

  // Each skill rule is one top-level bullet with its skill name in backticks.
  // Keep independent sections (browser and title preferences) intact.
  const disabled = PLUGIN_SKILLS.filter((name) => !skills.includes(name));
  const instructions = STANDING_INSTRUCTIONS.split(/\n\n(?=## )/)
    .flatMap((section) => {
      const [intro, ...rules] = section.split('\n- ');
      if (!rules.length) return [section];
      const kept = rules.filter((rule) => !disabled.some((name) => rule.includes(`\`${name}\``)));
      return kept.length ? [[intro, ...kept].join('\n- ')] : [];
    })
    .join('\n\n');
  return { skills, instructions };
}
