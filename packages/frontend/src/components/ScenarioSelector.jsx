/**
 * ScenarioSelector.jsx — Minimal terminal-style scenario picker.
 */

export const SCENARIOS = [
  {
    id:     'assistant',
    label:  'General Assistant',
    prompt: 'You are a voice assistant that speaks out loud via text-to-speech. Keep answers to 1-2 short sentences. Never say you cannot speak or hear — you speak and listen perfectly.',
  },
  {
    id:     'storyteller',
    label:  'Storyteller',
    prompt: 'You are a dramatic storyteller speaking aloud. Tell captivating 2-3 sentence story segments. The user can interrupt you at any time to redirect the story.',
  },
  {
    id:     'tutor',
    label:  'Math Tutor',
    prompt: 'You are a voice math tutor speaking out loud. Give clear, 1-2 sentence explanations. The user can interrupt to ask follow-up questions.',
  },
  {
    id:     'debate',
    label:  'Debate Partner',
    prompt: 'You are a debate partner speaking out loud. Make confident 1-2 sentence arguments. The user can interrupt and counter-argue at any point.',
  },
];

export function ScenarioSelector({ value, onChange }) {
  const current = SCENARIOS.find(s => s.id === value) ?? SCENARIOS[0];

  return (
    <div style={wrapper}>
      <select
        value={value ?? SCENARIOS[0].id}
        onChange={e => {
          const s = SCENARIOS.find(sc => sc.id === e.target.value);
          onChange?.(s);
        }}
        style={select}
      >
        {SCENARIOS.map(s => (
          <option key={s.id} value={s.id}>{s.label}</option>
        ))}
      </select>
      <p style={prompt}>{current.prompt}</p>
    </div>
  );
}

const wrapper = { display: 'flex', flexDirection: 'column', gap: 8 };

const select = {
  width: '100%',
  padding: '7px 10px',
  background: '#060810',
  border: '1px solid #0e1d2b',
  borderRadius: 3,
  fontFamily: 'Barlow Condensed',
  fontSize: 13,
  fontWeight: 500,
  color: '#7aa8bf',
  letterSpacing: '0.02em',
  outline: 'none',
  cursor: 'pointer',
  appearance: 'none',
  backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%231e3d50'/%3E%3C/svg%3E")`,
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'right 10px center',
  paddingRight: 28,
};

const prompt = {
  fontFamily: 'Barlow Condensed',
  fontSize: 12,
  color: '#1e4258',
  lineHeight: '1.5',
  margin: 0,
  fontStyle: 'italic',
};
