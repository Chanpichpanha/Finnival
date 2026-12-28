export const FOLKLORE_AVATARS = [
  {
    id: 'hanuman',
    name: 'Hanuman',
    khmer: 'ហនុមាន',
    role: 'Sky Trickster',
    image: '/avatars/hanuman.jpg',
    accent: '#ED743F',
    tint: '#FFF0DC',
    powerId: 'scramble',
    powerName: 'Scramble',
    powerDesc: 'Scramble choices, typing, or cards for 10s.'
  },
  {
    id: 'naga',
    name: 'Neak',
    khmer: 'នាគ',
    role: 'River Guardian',
    image: '/avatars/naga.jpg',
    accent: '#2BA89A',
    tint: '#E0F7F4',
    powerId: 'freeze',
    powerName: 'Deep Freeze',
    powerDesc: 'Freeze one rival for 10s.'
  },
  {
    id: 'apsara',
    name: 'Apsara',
    khmer: 'អប្សរា',
    role: 'Star Seer',
    image: '/avatars/apsara.jpg',
    accent: '#824C97',
    tint: '#F3E8F7',
    powerId: 'hint',
    powerName: 'Oracle',
    powerDesc: 'Cut choices, reveal clues, or auto-match.'
  },
  {
    id: 'singha',
    name: 'Singha',
    khmer: 'សិង្ហ',
    role: 'Temple Lion',
    image: '/avatars/singha.jpg',
    accent: '#FFAF50',
    tint: '#FFF6E0',
    powerId: 'steal',
    powerName: 'Heist',
    powerDesc: 'Steal 50% of a rival’s round points.'
  },
  {
    id: 'yeak',
    name: 'Yeak',
    khmer: 'យក្ស',
    role: 'Shadow Keeper',
    image: '/avatars/yeak.jpg',
    accent: '#423465',
    tint: '#EAE6F3',
    powerId: 'blind',
    powerName: 'Blackout',
    powerDesc: 'Black out rival screens for 10s.'
  },
  {
    id: 'kouprey',
    name: 'Kouprey',
    khmer: 'គោព្រៃ',
    role: 'Forest Brave',
    image: '/avatars/kouprey.jpg',
    accent: '#D97B48',
    tint: '#FDEEE5',
    powerId: null
  },
  {
    id: 'garuda',
    name: 'Krud',
    khmer: 'គ្រុឌ',
    role: 'Sun Wing',
    image: '/avatars/garuda.jpg',
    accent: '#E5484D',
    tint: '#FDEAEA',
    powerId: null
  },
  {
    id: 'chhmar',
    name: 'Chhmar',
    khmer: 'ឆ្មា',
    role: 'Lantern Cat',
    image: '/avatars/chhmar.jpg',
    accent: '#F09D42',
    tint: '#FFF4E2',
    powerId: null
  }
];

export const DEFAULT_AVATAR_ID = 'hanuman';

const AVATAR_BY_ID = Object.fromEntries(FOLKLORE_AVATARS.map((a) => [a.id, a]));

const POWER_TO_MASCOT = {
  blind: AVATAR_BY_ID.yeak,
  steal: AVATAR_BY_ID.singha,
  hint: AVATAR_BY_ID.apsara,
  freeze: AVATAR_BY_ID.naga,
  scramble: AVATAR_BY_ID.hanuman
};

export function getAvatarMeta(avatarId) {
  if (!avatarId || typeof avatarId !== 'string') return null;
  return AVATAR_BY_ID[avatarId] || null;
}

export function getPowerMascot(powerId) {
  return POWER_TO_MASCOT[powerId] || FOLKLORE_AVATARS[0];
}
